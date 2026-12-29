import { PrismaClient } from '@prisma/client';
import {
  DEFAULT_DHAN_CONNECTION_LIMIT,
  DEFAULT_PINNED_OPTION_RADIUS,
  DEFAULT_PINNED_STOCK_OPTION_RADIUS,
  DEFAULT_SLOT_HEADROOM,
  FOOTPRINT_TIER,
  FootprintRecorder,
  MAJOR_FNO_INDICES,
  allocateFootprintBudget,
  checkDhanProfile,
  dhanFootprintTick,
  discoverFootprintUniverse,
  footprintDiscoverAll,
  footprintInstruments,
  footprintSetting,
  inSession,
  pinnedOptionSlotReservation,
  pinnedStockOptionSetting,
  sessionStart,
  shouldRecenterAtm,
  type DhanFootprintInstrument,
  type DhanProfileCheck,
  type FeedStatusEvent,
  type FootprintBudgetSummary,
  type FootprintCandle,
  type FootprintCoverageState,
  type FootprintExcludedEntry,
  type FootprintFeedState,
  type FootprintSource,
  type FootprintTimeframe,
  type MarketTick,
  type ScripMasterRow,
} from '@startova/market-data';
import { prismaFootprintStore, saveFootprintCoverage, type StoredCoverageRow } from './store';

const FLUSH_MS = 2_000;
const COVERAGE_SYNC_MS = 60_000;
/** Connected, but no packet for this long during market hours: something is wrong. */
const SILENT_MS = 60_000;
/** Dhan is asked about the token at most this often. */
const PROFILE_EVERY_MS = 60_000;

export const footprintRecorderOn = (env: NodeJS.ProcessEnv = process.env) => (env.FOOTPRINT_RECORDER ?? '').trim().toLowerCase() === 'on';

const envInt = (raw: string | undefined, fallback: number, min = 0): number => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

interface Options {
  rows: readonly ScripMasterRow[];
  /** Security IDs already subscribed by the core live-feed bridge (Tier 0). */
  protectedSecurityIds?: ReadonlySet<string>;
  /** Number of slots on the connection used by non-footprint subscriptions (indices, sectors, commodities). */
  reservedExternal?: number;
  /** Whether the exchange is open today, from the bridge's own calendar. */
  marketOpen: () => boolean;
  token: () => Promise<string | null>;
  candles: (instrument: DhanFootprintInstrument, timeframe: FootprintTimeframe) => Promise<Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }>>;
}

export interface FootprintCoverageRecord {
  key: string;
  exchange: string;
  symbol: string;
  name: string;
  instrumentType: string;
  underlying: string | null;
  expiry: string | null;
  strike: number | null;
  optionType: string | null;
  priorityTier: number | null;
  coverageState: FootprintCoverageState;
  coverageReason: string;
  lastTradeAt: number | null;
  lastPacketAt: number | null;
}

export interface FootprintCoverageFilter {
  type?: string;
  underlying?: string;
  state?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface FootprintCoverageSnapshot {
  source: string;
  now: number;
  marketOpen: boolean;
  budget: FootprintBudgetSummary;
  totals: {
    discovered: number;
    subscribed: number;
    excluded: number;
    unavailable: number;
    byState: Record<string, number>;
    byType: Record<string, number>;
  };
  matched: number;
  items: FootprintCoverageRecord[];
}

/**
 * The footprint inside the live-feed bridge. It opens no connection of its own:
 * Dhan allows five per account (5,000 instruments per connection), so its
 * instruments are allocated within that single connection budget in `full` mode.
 */
export class DhanFootprintHost implements FootprintSource {
  readonly name = 'dhan';
  readonly testData = false;
  readonly recorder: FootprintRecorder;
  readonly budgetSummary: FootprintBudgetSummary;
  private readonly instrumentMap = new Map<string, DhanFootprintInstrument>();
  private readonly keys = new Map<string, string>();
  private readonly keyToRef = new Map<string, string>();
  private readonly excluded: FootprintExcludedEntry<DhanFootprintInstrument>[];
  private unavailable: Array<{ key: string; exchange: string; symbol: string; instrumentType: string; reason: string }>;
  private readonly prisma = new PrismaClient();
  private readonly timer: NodeJS.Timeout;
  private readonly coverageTimer: NodeJS.Timeout;
  private readonly atmCentre = new Map<string, number>();
  private readonly pinnedKeysByUnderlying = new Map<string, string[]>();
  private readonly pinnedRadius: number;
  private readonly pinnedStockRadius: number;
  readonly pinnedStockUnderlyings: readonly string[];
  private syncBusy = false;
  private state: FootprintFeedState = 'connecting';
  private since: number | null = null;
  private lastPacketAt = 0;
  private profile: DhanProfileCheck = { ok: true };
  private profileAt = 0;

  constructor(private readonly options: Options) {
    const rawSymbols = process.env.FOOTPRINT_SYMBOLS;
    const useDiscoverAll = !rawSymbols?.trim() || footprintDiscoverAll(rawSymbols);
    const headroom = envInt(process.env.FOOTPRINT_SLOT_HEADROOM, DEFAULT_SLOT_HEADROOM, 0);
    const pinnedRadius = envInt(process.env.FOOTPRINT_PINNED_OPTION_RADIUS, DEFAULT_PINNED_OPTION_RADIUS, 0);
    const pinnedStockRadius = envInt(process.env.FOOTPRINT_PINNED_STOCK_OPTION_RADIUS, DEFAULT_PINNED_STOCK_OPTION_RADIUS, 0);
    const pinnedStockUnderlyings = pinnedStockOptionSetting(process.env.FOOTPRINT_PINNED_OPTION_STOCKS);
    this.pinnedRadius = pinnedRadius;
    this.pinnedStockRadius = pinnedStockRadius;
    this.pinnedStockUnderlyings = pinnedStockUnderlyings;
    const limit = envInt(process.env.FOOTPRINT_CONNECTION_LIMIT, DEFAULT_DHAN_CONNECTION_LIMIT, 1);

    let candidates: DhanFootprintInstrument[];
    let deferredOptionReserve = 0;
    if (useDiscoverAll) {
      const discovered = discoverFootprintUniverse(options.rows, {
        protectedSecurityIds: options.protectedSecurityIds,
        pinnedOptionRadius: pinnedRadius,
        pinnedStockOptionRadius: pinnedStockRadius,
        pinnedStockUnderlyings,
      });
      candidates = discovered.candidates;
      this.unavailable = discovered.unavailable;
      // Reserve capacity for pinned index & stock options so lower-priority Tier 4 equities
      // do not consume their slots before spot prices arrive.
      const totalOptionSlots = pinnedOptionSlotReservation(
        MAJOR_FNO_INDICES.length,
        pinnedRadius,
        pinnedStockUnderlyings.length,
        pinnedStockRadius,
      );
      const alreadyPinned = discovered.pinnedIndexOptions.length + discovered.pinnedStockOptions.length;
      deferredOptionReserve = Math.max(0, totalOptionSlots - alreadyPinned);
    } else {
      const { instruments: explicit, missing } = footprintInstruments(options.rows, footprintSetting(rawSymbols));
      candidates = explicit;
      this.unavailable = missing.map((key) => {
        const [exchange, symbol] = key.split(':') as [string, string];
        return { key, exchange, symbol, instrumentType: 'EQUITY', reason: 'Not found in Dhan scrip master.' };
      });
      if (missing.length) console.warn(`[footprint] not in Dhan's stock list, left out: ${missing.join(', ')}`);
    }

    const allocation = allocateFootprintBudget(candidates, {
      limit,
      headroom,
      reservedExternal: (options.reservedExternal ?? 0) + deferredOptionReserve,
    });
    this.excluded = allocation.excluded;
    this.budgetSummary = allocation.summary;

    for (const inst of allocation.subscribed) {
      this.instrumentMap.set(inst.key, inst);
      const ref = `${inst.exchangeSegment}:${inst.securityId}`;
      this.keys.set(ref, inst.key);
      this.keyToRef.set(inst.key, ref);
    }

    console.log(
      `[footprint] allocated ${allocation.subscribed.length}/${allocation.summary.usable} slots ` +
        `(excluded by budget: ${allocation.excluded.length}, unavailable: ${this.unavailable.length}, mode: ${useDiscoverAll ? 'discover-all' : 'explicit'})`,
    );

    this.recorder = new FootprintRecorder({
      keys: [...this.instrumentMap.keys()],
      store: prismaFootprintStore(this.prisma, this.name),
      now: () => this.now(),
      log: (line) => console.log(line),
    });
    void this.recorder.load();
    void this.checkToken();
    this.timer = setInterval(() => void this.recorder.flush(), FLUSH_MS);
    this.coverageTimer = setInterval(() => void this.syncCoverage(), COVERAGE_SYNC_MS);
    this.coverageTimer.unref();
    void this.syncCoverage();
  }

  get instruments(): readonly DhanFootprintInstrument[] {
    return [...this.instrumentMap.values()];
  }

  /** Remaining free slots inside the single connection budget (limit - headroom - current total). */
  availableSlots(currentTotalSubscribed: number): number {
    return Math.max(0, this.budgetSummary.limit - this.budgetSummary.headroom - currentTotalSubscribed);
  }

  /** Maximum number of instruments allowed on this connection (limit - headroom). */
  get maxUsableSlots(): number {
    return Math.max(0, this.budgetSummary.limit - this.budgetSummary.headroom);
  }

  /** Dynamically register newly subscribed instruments (e.g. on-demand option legs or pinned ATM strikes). */
  register(instruments: readonly DhanFootprintInstrument[]): void {
    const addedKeys: string[] = [];
    for (const inst of instruments) {
      if (this.instrumentMap.has(inst.key)) continue;
      this.instrumentMap.set(inst.key, inst);
      const ref = `${inst.exchangeSegment}:${inst.securityId}`;
      this.keys.set(ref, inst.key);
      this.keyToRef.set(inst.key, ref);
      addedKeys.push(inst.key);
    }
    if (addedKeys.length) this.recorder.register(addedKeys);
  }

  /** Dynamically unregister evicted instruments (e.g. idle option legs). */
  unregister(keys: readonly string[]): void {
    const removed: string[] = [];
    for (const key of keys) {
      if (!this.instrumentMap.delete(key)) continue;
      const ref = this.keyToRef.get(key);
      if (ref) {
        this.keys.delete(ref);
        this.keyToRef.delete(key);
      }
      removed.push(key);
    }
    if (removed.length) this.recorder.unregister(removed);
  }

  /** Unregister by Dhan securityId + exchangeSegment (used by optionLegs.sweep()). */
  unregisterByRef(refs: ReadonlyArray<{ exchangeSegment: string; securityId: string }>): void {
    const keys: string[] = [];
    for (const r of refs) {
      const key = this.keys.get(`${r.exchangeSegment}:${r.securityId}`);
      if (key) keys.push(key);
    }
    if (keys.length) this.unregister(keys);
  }

  owns(ref: { exchangeSegment?: string; securityId?: string }): boolean {
    return this.keys.has(`${ref.exchangeSegment}:${ref.securityId}`);
  }

  /** What the rest of the bridge sees of a Full packet: the fields of a Quote packet, as before. */
  asQuote(tick: MarketTick): MarketTick {
    if (!tick.depth || !this.owns(tick.ref)) return tick;
    const { depth: _depth, bid: _bid, ask: _ask, openInterest: _oi, dayHighOpenInterest: _hi, dayLowOpenInterest: _lo, ...quote } = tick;
    return quote;
  }

  onTick(tick: MarketTick): void {
    const own = dhanFootprintTick(tick, this.keys);
    if (!own) return;
    this.lastPacketAt = Date.now();
    this.recorder.push(own);
  }

  onStatus(event: FeedStatusEvent): void {
    if (event.status === 'connected') {
      // The first packet of every stock on a new line is only a starting point.
      this.recorder.reconnected();
      this.state = 'connected';
      this.since = Date.now();
      // Dhan accepts a bad token and then drops the line, so being connected proves nothing yet.
      return;
    }
    if (this.state === 'connected') this.since = Date.now();
    if (event.status !== 'connecting') this.state = 'disconnected';
    void this.checkToken();
  }

  now(): number {
    return Date.now();
  }

  marketOpen(): boolean {
    return this.options.marketOpen() && inSession(this.now());
  }

  /**
   * Dynamically recenters pinned current-expiry ATM ± N index options (Tier 2) and
   * major liquid stock options (Tier 3) when live or last-known spot prices arrive
   * or drift by at least one strike step. Evicts lowest-priority Tier 4 equities if
   * needed so options are never starved by unwanted/lower-priority stocks.
   */
  recenterAtm(
    rows: readonly ScripMasterRow[],
    indexSpots: ReadonlyMap<string, number>,
    currentTotalSubscribed: number,
    onAdd: (instruments: DhanFootprintInstrument[]) => void,
    onRemove: (refs: Array<{ exchangeSegment: string; securityId: string }>) => void,
    stockSpots?: ReadonlyMap<string, number>,
  ): void {
    const indexToCheck = new Map<string, number>();
    for (const [underlying, spot] of indexSpots) {
      if (!Number.isFinite(spot) || spot <= 0) continue;
      // Estimate strike step conservatively (50 for NIFTY/FINNIFTY, 100 for BANKNIFTY/SENSEX/BANKEX, 25 for MIDCPNIFTY).
      const step = underlying === 'MIDCPNIFTY' ? 25 : underlying === 'NIFTY' || underlying === 'FINNIFTY' ? 50 : 100;
      if (shouldRecenterAtm(this.atmCentre.get(underlying) ?? null, spot, step)) {
        indexToCheck.set(underlying, spot);
      }
    }
    const stocksToCheck = new Map<string, number>();
    if (stockSpots) {
      for (const [symbol, spot] of stockSpots) {
        if (!Number.isFinite(spot) || spot <= 0) continue;
        // Use ~1% move threshold so stock options recenter without churn.
        const step = Math.max(1, spot * 0.01);
        if (shouldRecenterAtm(this.atmCentre.get(symbol) ?? null, spot, step)) {
          stocksToCheck.set(symbol, spot);
        }
      }
    }
    if (!indexToCheck.size && !stocksToCheck.size) return;

    const discovered = discoverFootprintUniverse(rows, {
      indexSpots: indexToCheck,
      stockSpots: stocksToCheck,
      pinnedOptionRadius: this.pinnedRadius,
      pinnedStockOptionRadius: this.pinnedStockRadius,
      pinnedStockUnderlyings: [...stocksToCheck.keys()],
    });
    const toAdd: DhanFootprintInstrument[] = [];
    const toRemoveRefs: Array<{ exchangeSegment: string; securityId: string }> = [];
    let runningTotal = currentTotalSubscribed;

    const evictTier4 = (needed: number): number => {
      if (needed <= 0) return 0;
      const tier4 = [...this.instrumentMap.values()]
        .filter((i) => i.priorityTier === FOOTPRINT_TIER.REMAINING_EQUITIES)
        .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0) || b.key.localeCompare(a.key));
      const victims = tier4.slice(0, needed);
      if (!victims.length) return 0;
      const victimKeys = victims.map((v) => v.key);
      for (const v of victims) {
        toRemoveRefs.push({ exchangeSegment: v.exchangeSegment, securityId: v.securityId });
        this.excluded.push({
          item: v,
          coverageState: 'UNSUBSCRIBED_BUDGET',
          coverageReason: 'Released to make room for higher-priority pinned index/stock option strikes.',
        });
      }
      this.unregister(victimKeys);
      runningTotal = Math.max(0, runningTotal - victims.length);
      return victims.length;
    };

    const applyGroup = (
      underlying: string,
      spot: number,
      desired: DhanFootprintInstrument[],
      tier: number,
    ) => {
      if (!desired.length) return;
      const desiredKeys = new Set(desired.map((o) => o.key));
      const previousKeys = this.pinnedKeysByUnderlying.get(underlying) ?? [];

      const removedKeys = previousKeys.filter((k) => !desiredKeys.has(k));
      for (const k of removedKeys) {
        const inst = this.instrumentMap.get(k);
        if (inst && inst.priorityTier === tier) {
          toRemoveRefs.push({ exchangeSegment: inst.exchangeSegment, securityId: inst.securityId });
          runningTotal = Math.max(0, runningTotal - 1);
        }
      }
      if (removedKeys.length) this.unregister(removedKeys);

      const fresh = desired.filter((o) => !this.instrumentMap.has(o.key));
      let room = this.availableSlots(runningTotal);
      if (room < fresh.length) {
        evictTier4(fresh.length - room);
        room = this.availableSlots(runningTotal);
      }
      const allowed = fresh.slice(0, room);
      if (allowed.length) {
        this.register(allowed);
        toAdd.push(...allowed);
        runningTotal += allowed.length;
      }
      const activeKeys = desired.filter((o) => this.instrumentMap.has(o.key)).map((o) => o.key);
      this.pinnedKeysByUnderlying.set(underlying, activeKeys);
      this.atmCentre.set(underlying, spot);
      if (activeKeys.length) {
        this.unavailable = this.unavailable.filter((u) => !u.symbol.startsWith(`${underlying}-`) || !u.symbol.endsWith('-ATM'));
      }
    };

    for (const [underlying, spot] of indexToCheck) {
      applyGroup(
        underlying,
        spot,
        discovered.pinnedIndexOptions.filter((o) => o.underlying === underlying),
        FOOTPRINT_TIER.PINNED_INDEX_OPTIONS,
      );
    }
    for (const [symbol, spot] of stocksToCheck) {
      applyGroup(
        symbol,
        spot,
        discovered.pinnedStockOptions.filter((o) => o.underlying === symbol),
        FOOTPRINT_TIER.ON_DEMAND_OPTIONS,
      );
    }

    if (toRemoveRefs.length) onRemove(toRemoveRefs);
    if (toAdd.length) onAdd(toAdd);
  }

  /**
   * Honest per-instrument coverage snapshot: marks an instrument `RECORDING` ONLY
   * when actual trade-volume deltas have been received and recorded.
   */
  coverage(): FootprintCoverageRecord[] {
    const open = this.marketOpen();
    const out: FootprintCoverageRecord[] = [];
    for (const inst of this.instrumentMap.values()) {
      const hasTrades = this.recorder.hasTrades(inst.key);
      const lastTradeAt = this.recorder.lastTradeAt(inst.key);
      const lastPacketAt = this.recorder.lastPacketAt(inst.key);
      let coverageState: FootprintCoverageState;
      let coverageReason: string;
      if (hasTrades) {
        coverageState = 'RECORDING';
        coverageReason = 'Receiving and recording trade-volume deltas (side estimated via tick rule).';
      } else if (!open) {
        coverageState = 'MARKET_CLOSED';
        coverageReason = 'Subscribed in full mode; waiting for market session to open.';
      } else {
        coverageState = 'SUBSCRIBED_NO_TICKS';
        coverageReason = lastPacketAt ? 'Subscribed and receiving packets, but no trade-volume delta recorded yet.' : 'Subscribed in full mode; awaiting first trade packet.';
      }
      out.push({
        key: inst.key,
        exchange: inst.exchange,
        symbol: inst.symbol,
        name: inst.name,
        instrumentType: inst.instrumentType,
        underlying: inst.underlying ?? null,
        expiry: inst.expiry ?? null,
        strike: inst.strike ?? null,
        optionType: inst.optionType ?? null,
        priorityTier: inst.priorityTier,
        coverageState,
        coverageReason,
        lastTradeAt,
        lastPacketAt,
      });
    }
    for (const ex of this.excluded) {
      out.push({
        key: ex.item.key,
        exchange: ex.item.exchange,
        symbol: ex.item.symbol,
        name: ex.item.name,
        instrumentType: ex.item.instrumentType,
        underlying: ex.item.underlying ?? null,
        expiry: ex.item.expiry ?? null,
        strike: ex.item.strike ?? null,
        optionType: ex.item.optionType ?? null,
        priorityTier: ex.item.priorityTier,
        coverageState: ex.coverageState,
        coverageReason: ex.coverageReason,
        lastTradeAt: null,
        lastPacketAt: null,
      });
    }
    for (const un of this.unavailable) {
      out.push({
        key: un.key,
        exchange: un.exchange,
        symbol: un.symbol,
        name: un.symbol,
        instrumentType: un.instrumentType,
        underlying: null,
        expiry: null,
        strike: null,
        optionType: null,
        priorityTier: null,
        coverageState: 'UNAVAILABLE_PROVIDER',
        coverageReason: un.reason,
        lastTradeAt: null,
        lastPacketAt: null,
      });
    }
    return out;
  }

  /** Summary + filtered/paginated coverage view for `/footprint/coverage`. */
  coverageSnapshot(filter: FootprintCoverageFilter = {}): FootprintCoverageSnapshot {
    const all = this.coverage();
    const byState: Record<string, number> = {};
    const byType: Record<string, number> = {};
    for (const r of all) {
      byState[r.coverageState] = (byState[r.coverageState] ?? 0) + 1;
      byType[r.instrumentType] = (byType[r.instrumentType] ?? 0) + 1;
    }
    const typeF = filter.type?.trim().toUpperCase();
    const underlyingF = filter.underlying?.trim().toUpperCase();
    const stateF = filter.state?.trim().toUpperCase();
    const qF = filter.q?.trim().toUpperCase();
    const filtered = all.filter((r) => {
      if (typeF && r.instrumentType !== typeF) return false;
      if (underlyingF && (r.underlying ?? '').toUpperCase() !== underlyingF) return false;
      if (stateF && r.coverageState !== stateF) return false;
      if (qF && !r.symbol.includes(qF) && !r.name.toUpperCase().includes(qF) && !r.key.includes(qF)) return false;
      return true;
    });
    const limit = Math.min(200, Math.max(1, filter.limit ?? 50));
    const offset = Math.max(0, filter.offset ?? 0);
    return {
      source: this.name,
      now: this.now(),
      marketOpen: this.marketOpen(),
      budget: this.budgetSummary,
      totals: {
        discovered: all.length,
        subscribed: this.instrumentMap.size,
        excluded: this.excluded.length,
        unavailable: this.unavailable.length,
        byState,
        byType,
      },
      matched: filtered.length,
      items: filtered.slice(offset, offset + limit),
    };
  }

  private async syncCoverage(): Promise<void> {
    if (this.syncBusy) return;
    this.syncBusy = true;
    try {
      const records = this.coverage();
      const rows: StoredCoverageRow[] = records.map((r) => {
        const inst = this.instrumentMap.get(r.key);
        const vol = this.recorder.volume(r.key);
        return {
          exchange: r.exchange,
          symbol: r.symbol,
          instrumentType: r.instrumentType,
          underlying: r.underlying,
          expiry: r.expiry,
          strike: r.strike,
          optionType: r.optionType,
          securityId: inst?.securityId ?? null,
          displayName: r.name,
          lotSize: inst?.lotSize ?? null,
          tickSize: inst?.tickSize ?? 0.05,
          priorityTier: r.priorityTier ?? 4,
          coverageState: r.coverageState,
          coverageReason: r.coverageReason,
          lastTradeAt: r.lastTradeAt,
          lastPacketAt: r.lastPacketAt,
          dayVolumeExchange: vol.exchange,
          dayVolumeRecorded: vol.recorded,
        };
      });
      await saveFootprintCoverage(this.prisma, this.name, rows);
    } catch (err) {
      console.warn(`[footprint] coverage sync failed: ${err instanceof Error ? err.message.split('\n').pop() : String(err)}`);
    } finally {
      this.syncBusy = false;
    }
  }

  feed() {
    const now = this.now();
    // While packets arrive the token works, whatever the last check said.
    const hearing = this.state === 'connected' && now - this.lastPacketAt < SILENT_MS;
    if (!hearing && !this.profile.ok && this.profile.kind !== 'unreachable') return { state: 'auth' as const, since: this.since, reason: this.profile.reason };
    if (this.state === 'connected' && this.marketOpen()) {
      const heard = Math.max(this.lastPacketAt, this.since ?? 0, sessionStart(now));
      if (now - heard > SILENT_MS) return { state: 'disconnected' as const, since: heard, reason: 'The line is open but no trade arrives.' };
    }
    return { state: this.state, since: this.since, reason: !this.profile.ok ? this.profile.reason : null };
  }

  async candles(key: string, timeframe: FootprintTimeframe): Promise<FootprintCandle[]> {
    const instrument = this.instrumentMap.get(key);
    if (!instrument) return [];
    const rows = await this.options.candles(instrument, timeframe);
    return rows.filter((c) => inSession(c.timestamp)).map(({ timestamp, open, high, low, close, volume }) => ({ time: timestamp, open, high, low, close, volume }));
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    clearInterval(this.coverageTimer);
    await this.recorder.flush();
    await this.prisma.$disconnect();
  }

  private async checkToken(): Promise<void> {
    if (Date.now() - this.profileAt < PROFILE_EVERY_MS) return;
    this.profileAt = Date.now();
    const token = await this.options.token().catch(() => null);
    const was = this.profile;
    this.profile = await checkDhanProfile(token ?? '', process.env.DHAN_CLIENT_ID ?? '');
    if (!this.profile.ok) console.error(`[footprint] ${this.profile.reason}`);
    else if (!was.ok) console.log('[footprint] Dhan accepts the token again');
    // A refused token is asked about again, so the message goes when a new one is set.
    if (!this.profile.ok) setTimeout(() => void this.checkToken(), PROFILE_EVERY_MS + 1_000).unref();
  }
}
