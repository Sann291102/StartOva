import { FOOTPRINT_TIER, type FootprintPriorityTier } from './budget';
import { kindOfFootprint, type FootprintAsk, type FootprintCatalogue, type FootprintFound, type FootprintKind, type FootprintSearch, type FootprintSearchAnswer } from './catalogue';
import type { FootprintCoverageState } from './footprint';
import { FIRST_FOOTPRINT_SETTINGS, REQUEST_PLACES, collects, footprintDay, moveCentres, planFootprints, shareKey, type FootprintPlan, type FootprintSettings } from './plan';
import type { FootprintInstrument, FootprintRecorder } from './recorder';

/** Places for contracts that are only looked at in an option chain. */
export const VIEW_PLACES = 200;
/** In an open market a contract that is asked for and silent this long is named. Far strikes may rest for hours. */
const SILENT_MS = 15 * 60_000;
/** The plan of a day ends this long after the close: the last trades of a contract that ends today are still on their way. */
const AFTER_CLOSE_MS = 5 * 60_000;

/** What an operator and the people want, from the database. */
export interface FootprintWishes {
  settings: FootprintSettings;
  /** Keys people opened that still hold, the newest first. */
  requested: string[];
}

/** The connection. `add` rejects when it could not ask; the collector then tries again. */
export interface FootprintLink<T> {
  add(items: readonly T[]): Promise<void>;
  release(items: readonly T[]): Promise<void>;
}

export interface FootprintCollectorOptions<T extends FootprintInstrument> {
  catalogue: FootprintCatalogue<T>;
  recorder: Pick<FootprintRecorder, 'register' | 'unregister' | 'hasTrades' | 'lastTradeAt' | 'lastPacketAt' | 'volume' | 'missed'>;
  now: () => number;
  marketOpen: () => boolean;
  /** Prices by underlying. */
  prices: () => ReadonlyMap<string, number>;
  /** How many places the prices of the app take. */
  external: number;
  /** On the connection already for its price. */
  free: (item: T) => boolean;
  limit: number;
  headroom: number;
  /** The stocks of the Intelligence stage, collected beside the list of the operator. */
  stage?: readonly string[];
  /** What holds until the wishes were read for the first time. */
  first?: FootprintSettings;
  wishes: () => Promise<FootprintWishes>;
  log: (line: string) => void;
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

/** One instrument and how it stands with its footprint. */
export interface FootprintStand extends FootprintCoverageRecord {
  tickSize: number;
  /** True when it is collected at this moment. */
  collected: boolean;
  /** It is not collected, and opening it would start it. */
  canStart: boolean;
  volume: { exchange: number | null; recorded: number; missed: number };
}
export type FootprintOpened = { ok: true; item: FootprintStand; insteadOfIndex: boolean; future: { key: string; name: string } | null } | { ok: false; reason: 'unknown' | 'no-contract' | 'expired' };

export interface FootprintKindCount {
  /** Wanted by the settings and by people. */
  wanted: number;
  /** Asked for on the connection. */
  active: number;
  /** With at least one trade recorded today. */
  recording: number;
  /** Asked for, the market is open, and no packet for a quarter of an hour. */
  silent: number;
  noRoom: number;
  /** No contract, no price, or not on the provider's list. */
  missing: number;
}
export interface FootprintHealth {
  settings: FootprintSettings;
  kinds: Record<FootprintKind, FootprintKindCount>;
  connection: { limit: number; prices: number; footprints: number; keptFree: number; keptForRequests: number };
  requested: number;
  viewed: number;
  /** Summed over what is collected: how much of the exchange's volume is in the rows. */
  volume: { exchange: number; recorded: number; missed: number };
  lastPacketAt: number | null;
  lastTradeAt: number | null;
  /** The stocks of the Intelligence stage: collected with the shares, and not part of the list of the operator. */
  stage: readonly string[];
  /** The list of shares: whether the provider has it, whether it has futures and options, whether trades of it are recorded. */
  shares: Array<{ name: string; listed: boolean; fno: boolean; recording: boolean }>;
  /** The last time the connection refused or the wishes could not be read. */
  fault: { at: number; what: string; count: number } | null;
}

export interface FootprintCoverageFilter { type?: string; underlying?: string; state?: string; q?: string; limit?: number; offset?: number }
export interface FootprintCoverageSnapshot {
  source: string;
  now: number;
  marketOpen: boolean;
  budget: { limit: number; headroom: number; usable: number; reservedExternal: number; subscribedCount: number; excludedCount: number };
  totals: { discovered: number; subscribed: number; excluded: number; unavailable: number; byState: Record<string, number>; byType: Record<string, number> };
  matched: number;
  items: FootprintCoverageRecord[];
}

const KIND_NAME: Record<FootprintKind, string> = { SHARE: 'shares', FUTURE: 'futures', OPTION: 'options' };

/**
 * Keeps the connection in step with the plan: it reads what is wanted, plans, and asks
 * for or gives back only the difference. Nothing here knows a provider.
 */
export class FootprintCollector<T extends FootprintInstrument> {
  private settings: FootprintSettings;
  private requested: string[] = [];
  private readonly centres = new Map<string, number>();
  private readonly planned = new Map<string, T>();
  private readonly viewed = new Map<string, T>();
  private readonly held = new Map<string, FootprintPriorityTier>();
  private day = '';
  private plan: FootprintPlan<T> | null = null;
  private link: FootprintLink<T> | null = null;
  private busy: Promise<void> | null = null;
  private after: Promise<void> | null = null;
  private stale = true;
  private fault: FootprintHealth['fault'] = null;
  /** Another number after every change of what is collected, so that a reader knows whether its list is old. It begins with the time: a run after this one does not repeat it. */
  version = Date.now();

  constructor(private readonly options: FootprintCollectorOptions<T>) {
    this.settings = options.first ?? FIRST_FOOTPRINT_SETTINGS;
  }

  /** What is recorded, in the order of the plan. */
  get items(): T[] {
    const out = [...this.planned.values()];
    for (const [key, i] of this.viewed) if (!this.planned.has(key)) out.push(i);
    return out;
  }

  has(key: string): boolean {
    return this.planned.has(key) || this.viewed.has(key);
  }

  get catalogue(): FootprintCatalogue<T> {
    return this.options.catalogue;
  }

  get(key: string): T | undefined {
    return this.options.catalogue.get(key);
  }

  private today(): string {
    return footprintDay(this.options.now() - AFTER_CLOSE_MS);
  }

  /** From now on changes go to this connection. Before it, the first plan is only kept: the connection asks for all of `items` when it opens. */
  connect(link: FootprintLink<T>): void {
    this.link = link;
  }

  /**
   * Reads what is wanted and brings the connection in step. A call during a run is answered
   * after one more run: what it was about may have been written after the first one had read.
   */
  refresh(): Promise<void> {
    if (this.busy) return (this.after ??= this.busy.then(() => { this.after = null; return this.refresh(); }));
    this.busy = this.run().finally(() => { this.busy = null; });
    return this.busy;
  }

  private async run(): Promise<void> {
    try {
      const { settings, requested } = await this.options.wishes();
      if (JSON.stringify(settings) !== JSON.stringify(this.settings)) {
        // Another breadth is another plan, so the day does not hold on to the old strikes. A switch
        // or a share changes only its own kind: the strikes the price has left behind go on.
        if ((['indexStrikes', 'indexExpiries', 'stockStrikes'] as const).some((k) => settings[k] !== this.settings[k])) this.held.clear();
        this.settings = settings;
        this.stale = true;
      }
      if (requested.join() !== this.requested.join()) {
        this.requested = requested;
        this.stale = true;
      }
    } catch (err) {
      this.failed('What is to be collected cannot be read; it goes on as before', err);
    }
    await this.step();
  }

  /** Plans again when the day, a price, a wish or a viewed contract changed. */
  private async step(): Promise<void> {
    const { catalogue, limit, headroom, external, free, log } = this.options;
    const day = this.today();
    if (day !== this.day) {
      this.day = day;
      this.held.clear();
      this.stale = true;
    }
    if (moveCentres(this.centres, this.options.prices(), catalogue, day)) this.stale = true;
    if (!this.stale) return;
    this.stale = false;

    const onlyViewed = [...this.viewed.keys()].filter((k) => !this.planned.has(k)).length;
    const plan = planFootprints({ catalogue, settings: this.settings, day, centres: this.centres, stage: this.options.stage, requested: this.requested, held: this.held, limit, headroom, external, viewed: onlyViewed, free });
    this.plan = plan;
    const next = new Map(plan.collect.map((i) => [i.key, i]));
    const gone = [...this.planned].filter(([key]) => !next.has(key));
    const fresh = plan.collect.filter((i) => !this.planned.has(i.key));
    for (const [key] of gone) { this.planned.delete(key); this.held.delete(key); }
    // In the order of the plan, and with its steps.
    const take = [...next.keys()].filter((key) => !this.has(key)), taken = new Set(take);
    this.planned.clear();
    for (const [key, item] of next) { this.planned.set(key, item); this.held.set(key, item.priorityTier); }
    const release = gone.filter(([key]) => !this.viewed.has(key)).map(([, i]) => i);
    this.options.recorder.unregister(release.map((i) => i.key));
    this.options.recorder.register(take);
    if (fresh.length || gone.length) {
      this.version += 1;
      log(`[footprint] ${fresh.length} added, ${gone.length} released; ${this.planned.size} collected on ${day}, ${plan.noRoom.length} without room`);
    }
    if (!this.link) return;
    // First the places are given back, then the new ones are asked for: the connection has a limit.
    if (release.length) await this.link.release(release).catch((err) => this.failed('Contracts could not be given back', err));
    const asked = fresh.filter((i) => taken.has(i.key));
    if (asked.length) {
      await this.link.add(asked).catch((err) => {
        for (const i of asked) { this.planned.delete(i.key); this.held.delete(i.key); }
        this.options.recorder.unregister(asked.filter((i) => !this.viewed.has(i.key)).map((i) => i.key));
        this.version += 1;
        this.stale = true;
        this.failed(`${asked.length} contracts could not be asked for; they are tried again`, err);
      });
    }
  }

  /** Contracts of an option chain somebody looks at. Answers those that must be asked for now; the others are there, or there is no room. */
  view(items: readonly T[]): { ask: T[]; refused: T[] } {
    const ask: T[] = [], refused: T[] = [];
    const { limit, headroom, external, free } = this.options;
    const onlyViewed = () => [...this.viewed.keys()].filter((k) => !this.planned.has(k)).length;
    let extra = onlyViewed(), used = external + extra + [...this.planned.values()].filter((i) => !free(i)).length;
    for (const i of items) {
      if (!this.has(i.key)) {
        if (extra >= VIEW_PLACES || used >= limit - headroom) { refused.push(i); continue; }
        extra += 1;
        used += 1;
        ask.push(i);
      }
      this.viewed.set(i.key, i);
    }
    if (ask.length) {
      this.options.recorder.register(ask.map((i) => i.key));
      this.version += 1;
      this.stale = true;
    }
    return { ask, refused };
  }

  /** Nobody looks at them any more. Answers those that can really be given back. */
  unview(keys: readonly string[]): T[] {
    const out: T[] = [];
    for (const key of keys) {
      const item = this.viewed.get(key);
      if (!item) continue;
      this.viewed.delete(key);
      if (!this.planned.has(key)) out.push(item);
    }
    if (out.length) {
      this.options.recorder.unregister(out.map((i) => i.key));
      this.version += 1;
      this.stale = true;
    }
    return out;
  }

  find(ask: FootprintAsk): FootprintOpened {
    const found: FootprintFound<T> = this.options.catalogue.find(ask, this.today());
    if (!found.ok) return found;
    return { ok: true, item: this.stand(found.item), insteadOfIndex: found.insteadOfIndex, future: found.future && { key: found.future.key, name: found.future.name } };
  }

  search(ask: Omit<FootprintSearch, 'day'>): Omit<FootprintSearchAnswer<T>, 'items'> & { items: FootprintStand[] } {
    const { items, ...rest } = this.options.catalogue.search({ ...ask, day: this.today() }, (k) => this.has(k));
    return { ...rest, items: items.map((i) => this.stand(i)) };
  }

  private stand(item: T): FootprintStand {
    const { recorder } = this.options, collected = this.has(item.key);
    const noRoom = collected ? undefined : this.plan?.noRoom.find((n) => n.item.key === item.key);
    const canStart = !collected && collects(this.settings, item, this.options.stage) && !this.requested.includes(item.key);
    const { exchange, recorded } = recorder.volume(item.key);
    return {
      ...record(item, this.held.get(item.key) ?? noRoom?.item.priorityTier ?? null),
      tickSize: item.tickSize,
      collected,
      canStart,
      volume: { exchange, recorded, missed: recorder.missed(item.key) },
      lastTradeAt: recorder.lastTradeAt(item.key),
      lastPacketAt: recorder.lastPacketAt(item.key),
      ...(collected ? this.live(item) : { coverageState: noRoom && !canStart ? ('UNSUBSCRIBED_BUDGET' as const) : ('NOT_COLLECTED' as const), coverageReason: this.why(item, canStart, noRoom?.reason) }),
    };
  }

  /** RECORDING only with a trade of today in the rows, never because it was asked for. */
  private live(item: T): Pick<FootprintCoverageRecord, 'coverageState' | 'coverageReason'> {
    const { recorder } = this.options;
    if (recorder.hasTrades(item.key)) return { coverageState: 'RECORDING', coverageReason: 'Trades of today are recorded. The side of each trade is estimated.' };
    if (!this.options.marketOpen()) return { coverageState: 'MARKET_CLOSED', coverageReason: 'It is asked for. The recording begins when the market opens.' };
    return { coverageState: 'SUBSCRIBED_NO_TICKS', coverageReason: recorder.lastPacketAt(item.key) ? 'Quotes arrive, and nothing has traded yet.' : 'It is asked for. The first trade has not come yet.' };
  }

  private why(item: T, canStart: boolean, noRoom?: string): string {
    const kind = kindOfFootprint(item.instrumentType);
    if (canStart) return 'It is not collected now. Opening it here starts it.';
    const wanted = collects(this.settings, item, this.options.stage);
    if (kind === 'SHARE' && this.settings.shares && !wanted) return 'Footprints of shares are collected for the stocks of the Intelligence stage and for a chosen list, and this one is in neither.';
    if (!wanted) return `The collection of ${KIND_NAME[kind]} is switched off at the moment.`;
    return noRoom ?? 'There is no room for it on the data connection at the moment.';
  }

  /** Everything that is wanted, and how it stands. What is left out is named with its reason. */
  coverage(): FootprintCoverageRecord[] {
    const { recorder } = this.options;
    return [
      ...this.items.map((i) => ({ ...record(i, this.held.get(i.key) ?? FOOTPRINT_TIER.REQUESTED), lastTradeAt: recorder.lastTradeAt(i.key), lastPacketAt: recorder.lastPacketAt(i.key), ...this.live(i) })),
      ...(this.plan?.noRoom ?? []).filter((n) => !this.has(n.item.key)).map(({ item, reason }) => ({ ...record(item, item.priorityTier), coverageState: 'UNSUBSCRIBED_BUDGET' as const, coverageReason: reason })),
      ...(this.plan?.missing ?? []).map((m) => ({ ...record({ key: m.key, exchange: 'NSE', symbol: m.key, name: m.key, tickSize: 0, instrumentType: m.type }, null), coverageState: 'UNAVAILABLE_PROVIDER' as const, coverageReason: m.reason })),
    ];
  }

  snapshot(source: string, filter: FootprintCoverageFilter = {}): FootprintCoverageSnapshot {
    const all = this.coverage(), byState: Record<string, number> = {}, byType: Record<string, number> = {};
    for (const r of all) {
      byState[r.coverageState] = (byState[r.coverageState] ?? 0) + 1;
      byType[r.instrumentType] = (byType[r.instrumentType] ?? 0) + 1;
    }
    const q = filter.q?.trim().toUpperCase().replace(/(\d),(?=\d)/g, '$1').split(/\s+/) ?? [];
    const fits = all.filter((r) => (!filter.type || r.instrumentType === filter.type) && (!filter.underlying || r.underlying === filter.underlying) && (!filter.state || r.coverageState === filter.state) && q.every((w) => `${r.key} ${r.name} ${r.expiry ?? ''}`.toUpperCase().includes(w)));
    const offset = Math.max(0, filter.offset ?? 0), { limit, headroom, external } = this.options;
    return {
      source,
      now: this.options.now(),
      marketOpen: this.options.marketOpen(),
      budget: { limit, headroom, usable: Math.max(0, limit - headroom - external), reservedExternal: external, subscribedCount: this.items.length, excludedCount: this.plan?.noRoom.length ?? 0 },
      totals: { discovered: all.length, subscribed: this.items.length, excluded: this.plan?.noRoom.length ?? 0, unavailable: this.plan?.missing.length ?? 0, byState, byType },
      matched: fits.length,
      items: fits.slice(offset, offset + Math.min(200, Math.max(1, filter.limit ?? 50))),
    };
  }

  /** The numbers an operator needs. */
  health(): FootprintHealth {
    const { recorder, limit, headroom, external, free } = this.options, now = this.options.now(), open = this.options.marketOpen();
    const none = (): FootprintKindCount => ({ wanted: 0, active: 0, recording: 0, silent: 0, noRoom: 0, missing: 0 });
    const kinds: FootprintHealth['kinds'] = { FUTURE: none(), OPTION: none(), SHARE: none() };
    const volume = { exchange: 0, recorded: 0, missed: 0 };
    let lastPacketAt: number | null = null, lastTradeAt: number | null = null, footprints = 0;
    const later = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));
    for (const i of this.items) {
      const k = kinds[kindOfFootprint(i.instrumentType)], heard = recorder.lastPacketAt(i.key), v = recorder.volume(i.key);
      k.wanted += 1;
      k.active += 1;
      if (recorder.hasTrades(i.key)) k.recording += 1;
      if (open && now - (heard ?? 0) > SILENT_MS) k.silent += 1;
      if (!free(i)) footprints += 1;
      volume.exchange += v.exchange ?? 0;
      volume.recorded += v.recorded;
      volume.missed += recorder.missed(i.key);
      lastPacketAt = later(lastPacketAt, heard);
      lastTradeAt = later(lastTradeAt, recorder.lastTradeAt(i.key));
    }
    for (const n of this.plan?.noRoom ?? []) {
      if (this.has(n.item.key)) continue;
      const k = kinds[kindOfFootprint(n.item.instrumentType)];
      k.wanted += 1;
      k.noRoom += 1;
    }
    for (const m of this.plan?.missing ?? []) kinds[kindOfFootprint(m.type)].missing += 1;
    return {
      settings: this.settings,
      kinds,
      connection: { limit, prices: external, footprints, keptFree: headroom, keptForRequests: Math.max(0, REQUEST_PLACES - this.requested.length) },
      requested: this.requested.length,
      viewed: this.viewed.size,
      volume,
      lastPacketAt,
      lastTradeAt,
      stage: this.options.stage ?? [],
      shares: this.settings.shareList.map((name) => {
        const item = this.get(shareKey(name));
        return { name, listed: !!item, fno: !!item && this.catalogue.futuresOf(item.symbol, this.today()).length > 0, recording: !!item && this.has(item.key) && recorder.hasTrades(item.key) };
      }),
      fault: this.fault,
    };
  }

  private failed(what: string, err: unknown): void {
    const why = err instanceof Error ? (err.message.split('\n').pop() ?? '') : String(err);
    if (this.fault?.what !== what) this.options.log(`[footprint] ${what}: ${why}`);
    // The reason of a fault may hold an address, so an operator page gets the plain words only.
    this.fault = { at: this.options.now(), what, count: this.fault?.what === what ? this.fault.count + 1 : 1 };
  }
}

function record(i: FootprintInstrument, priorityTier: number | null): Omit<FootprintCoverageRecord, 'coverageState' | 'coverageReason'> {
  return { key: i.key, exchange: i.exchange, symbol: i.symbol, name: i.name, instrumentType: i.instrumentType ?? 'EQUITY', underlying: i.underlying ?? null, expiry: i.expiry ?? null, strike: i.strike ?? null, optionType: i.optionType ?? null, priorityTier, lastTradeAt: null, lastPacketAt: null };
}
