import { PrismaClient } from '@prisma/client';
import {
  DEFAULT_DHAN_CONNECTION_LIMIT,
  DEFAULT_SLOT_HEADROOM,
  FIRST_FOOTPRINT_SETTINGS,
  FootprintCollector,
  FootprintRecorder,
  checkDhanProfile,
  dhanFootprintCatalogue,
  dhanFootprintTick,
  inSession,
  readFootprintSettings,
  sessionStart,
  type DhanFootprintInstrument,
  type DhanProfileCheck,
  type FeedStatusEvent,
  type FootprintCandle,
  type FootprintFeedState,
  type FootprintLink,
  type FootprintSettings,
  type FootprintSource,
  type FootprintTimeframe,
  type MarketTick,
  type ScripMasterRow,
} from '@startova/market-data';
import { prismaFootprintStore, readFootprintWishes, retireFootprintCoverage, saveFootprintCoverage, type StoredCoverageRow } from './store';

const FLUSH_MS = 2_000;
/** How often the settings, the requests and the prices are looked at. */
const REFRESH_MS = 15_000;
const COVERAGE_SYNC_MS = 60_000;
/** Connected, but no packet for this long during market hours: something is wrong. */
const SILENT_MS = 60_000;
/** Dhan is asked about the token at most this often. */
const PROFILE_EVERY_MS = 60_000;

export const footprintRecorderOn = (env: NodeJS.ProcessEnv = process.env) => (env.FOOTPRINT_RECORDER ?? '').trim().toLowerCase() === 'on';

const envInt = (raw: string | undefined, fallback: number, min = 0): number => {
  const n = Number(raw);
  return raw?.trim() && Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

/**
 * What is collected until an operator has set it. `FOOTPRINT_SYMBOLS` names the shares;
 * the word for all of them is not taken any more, because shares come from a list.
 */
export function firstFootprintSettings(raw = process.env.FOOTPRINT_SYMBOLS): FootprintSettings {
  const names = (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (names.length === 0) return FIRST_FOOTPRINT_SETTINGS;
  if (names.some((n) => n === '*' || n.toUpperCase() === 'ALL')) {
    console.warn('[footprint] FOOTPRINT_SYMBOLS asks for all shares; the list of leading F&O stocks is taken. An operator can change it on the Footprints page.');
    return FIRST_FOOTPRINT_SETTINGS;
  }
  return readFootprintSettings({ shareList: names });
}

interface Options {
  rows: readonly ScripMasterRow[];
  /** `NSE_EQ:2885` for everything the prices of the app need. It stays on the connection whatever the footprint does. */
  bridge: ReadonlySet<string>;
  /** The stocks of the Intelligence stage. Each has its footprint; they are on the connection for their price already, so that takes no place. */
  stage: readonly string[];
  /** The last price by underlying. */
  prices: () => ReadonlyMap<string, number>;
  /** Whether the exchange is open today, from the bridge's own calendar. */
  marketOpen: () => boolean;
  token: () => Promise<string | null>;
  candles: (instrument: DhanFootprintInstrument, timeframe: FootprintTimeframe) => Promise<Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }>>;
}

const refOf = (i: { exchangeSegment?: string; securityId?: string }) => `${i.exchangeSegment}:${i.securityId}`;

/**
 * The footprint inside the live-feed bridge. It opens no connection of its own: Dhan
 * allows five for each account and drops the oldest at the sixth, so its contracts take
 * the room that the prices of the app leave on the one connection there is.
 */
export class DhanFootprintHost implements FootprintSource {
  readonly name = 'dhan';
  readonly testData = false;
  readonly recorder: FootprintRecorder;
  readonly collector: FootprintCollector<DhanFootprintInstrument>;
  private readonly keys = new Map<string, string>();
  private readonly keysVersion = { of: -1 };
  private readonly prisma = new PrismaClient();
  private readonly timers: NodeJS.Timeout[];
  private syncBusy = false;
  private state: FootprintFeedState = 'connecting';
  private since: number | null = null;
  private lastPacketAt = 0;
  private profile: DhanProfileCheck = { ok: true };
  private profileAt = 0;

  constructor(private readonly options: Options) {
    const first = firstFootprintSettings();
    this.recorder = new FootprintRecorder({ keys: [], store: prismaFootprintStore(this.prisma, this.name), now: () => this.now(), log: (line) => console.log(line) });
    this.collector = new FootprintCollector({
      catalogue: dhanFootprintCatalogue(options.rows),
      recorder: this.recorder,
      now: () => this.now(),
      marketOpen: () => this.marketOpen(),
      prices: options.prices,
      external: options.bridge.size,
      stage: options.stage,
      free: (i) => options.bridge.has(refOf(i)),
      limit: envInt(process.env.FOOTPRINT_CONNECTION_LIMIT, DEFAULT_DHAN_CONNECTION_LIMIT, 1),
      headroom: envInt(process.env.FOOTPRINT_SLOT_HEADROOM, DEFAULT_SLOT_HEADROOM, 0),
      first,
      wishes: () => readFootprintWishes(this.prisma, first, this.now()),
      log: (line) => console.log(line),
    });
    void this.recorder.load();
    void this.checkToken();
    this.timers = [
      setInterval(() => void this.recorder.flush(), FLUSH_MS),
      setInterval(() => void this.collector.refresh(), REFRESH_MS),
      setInterval(() => void this.syncCoverage(), COVERAGE_SYNC_MS),
    ];
  }

  get instruments(): readonly DhanFootprintInstrument[] {
    return this.collector.items;
  }

  /** From now on contracts are asked for and given back on this connection. A share of the app only changes back to its price. */
  connect(feed: { subscribe(refs: readonly unknown[], mode: 'quote' | 'full'): unknown; unsubscribe(refs: readonly unknown[]): unknown }): void {
    const link: FootprintLink<DhanFootprintInstrument> = {
      add: async (items) => { await feed.subscribe(items, 'full'); },
      release: async (items) => {
        const shares = items.filter((i) => this.options.bridge.has(refOf(i))), others = items.filter((i) => !this.options.bridge.has(refOf(i)));
        if (shares.length) await feed.subscribe(shares, 'quote');
        if (others.length) await feed.unsubscribe(others);
      },
    };
    this.collector.connect(link);
    void this.collector.refresh();
  }

  /** Rebuilt only when the set has changed: it is read for every packet. */
  private refs(): ReadonlyMap<string, string> {
    if (this.keysVersion.of !== this.collector.version) {
      this.keys.clear();
      for (const i of this.collector.items) this.keys.set(refOf(i), i.key);
      this.keysVersion.of = this.collector.version;
    }
    return this.keys;
  }

  owns(ref: { exchangeSegment?: string; securityId?: string }): boolean {
    return this.refs().has(refOf(ref));
  }

  /** What the rest of the bridge sees of a Full packet: the fields of a Quote packet, as before. */
  asQuote(tick: MarketTick): MarketTick {
    if (!tick.depth || !this.owns(tick.ref)) return tick;
    const { depth: _depth, bid: _bid, ask: _ask, openInterest: _oi, dayHighOpenInterest: _hi, dayLowOpenInterest: _lo, ...quote } = tick;
    return quote;
  }

  onTick(tick: MarketTick): void {
    const own = dhanFootprintTick(tick, this.refs());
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

  private async syncCoverage(): Promise<void> {
    if (this.syncBusy) return;
    this.syncBusy = true;
    try {
      const rows = this.collector.coverage().map((r): StoredCoverageRow => {
        const inst = this.collector.get(r.key), vol = this.recorder.volume(r.key);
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
          priorityTier: r.priorityTier ?? 7,
          coverageState: r.coverageState,
          coverageReason: r.coverageReason,
          lastTradeAt: r.lastTradeAt,
          lastPacketAt: r.lastPacketAt,
          dayVolumeExchange: vol.exchange,
          dayVolumeRecorded: vol.recorded,
        };
      });
      await saveFootprintCoverage(this.prisma, this.name, rows);
      await retireFootprintCoverage(this.prisma, this.name, rows);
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

  /** Ordinary candles of any instrument on the list, whether its footprint is collected or not. */
  async candles(key: string, timeframe: FootprintTimeframe): Promise<FootprintCandle[]> {
    const instrument = this.collector.get(key);
    if (!instrument) return [];
    const rows = await this.options.candles(instrument, timeframe);
    return rows.filter((c) => inSession(c.timestamp)).map(({ timestamp, open, high, low, close, volume }) => ({ time: timestamp, open, high, low, close, volume }));
  }

  async stop(): Promise<void> {
    for (const t of this.timers) clearInterval(t);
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
