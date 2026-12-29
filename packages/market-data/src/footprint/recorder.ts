import { FootprintSplitter, addTrade, mergeBars, sessionStart, type FootprintBar, type FootprintCoverageState, type FootprintExchange, type FootprintInstrumentType, type FootprintOptionSide, type FootprintSegment, type FootprintTick, type FootprintTimeframe } from './footprint';

/** One stock or F&O contract on one exchange segment, as the picker and coverage catalog show it. */
export interface FootprintInstrument {
  key: string;
  exchange: FootprintExchange | FootprintSegment;
  symbol: string;
  name: string;
  /** The smallest price step, in rupees. */
  tickSize: number;
  instrumentType?: FootprintInstrumentType;
  underlying?: string;
  expiry?: string;
  strike?: number;
  optionType?: FootprintOptionSide;
  lotSize?: number;
  priorityTier?: number;
  coverageState?: FootprintCoverageState;
  coverageReason?: string;
}

export interface FootprintCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Shares traded in it, as the source counts them. */
  volume: number;
}

export type FootprintFeedState = 'connected' | 'connecting' | 'disconnected' | 'auth';

/**
 * Where the packets come from. This is the only seam a new data vendor has to
 * fill: name, stocks, clock, connection state, ordinary candles, and a call to
 * `FootprintRecorder.push` / `reconnected` from its own connection.
 */
export interface FootprintSource {
  /** Saved with every row, so the rows of two sources never mix. */
  readonly name: string;
  readonly testData: boolean;
  readonly instruments: readonly FootprintInstrument[];
  now(): number;
  marketOpen(): boolean;
  feed(): { state: FootprintFeedState; since: number | null; reason: string | null };
  /** Ordinary candles, for the time before the recording started. */
  candles(key: string, timeframe: FootprintTimeframe): Promise<FootprintCandle[]>;
}

/** What the recorder's host answers to services/api. */
export interface FootprintStatus {
  source: string;
  testData: boolean;
  now: number;
  marketOpen: boolean;
  feed: { state: FootprintFeedState; since: number | null; reason: string | null };
  storage: { ok: boolean; reason: string | null };
  instruments: Array<FootprintInstrument & { lastTradeAt: number | null; volume: FootprintVolume }>;
}

/** For checking the recording against the exchange. */
export interface FootprintVolume {
  /** Shares traded today as the exchange counts them, from the newest packet; null before the first. */
  exchange: number | null;
  /** Shares in today's rows. Less than the exchange's by the auctions and by what traded while nothing was recorded. */
  recorded: number;
}

export interface StoredFootprintBar {
  key: string;
  bar: FootprintBar;
}

export interface FootprintStore {
  /** Every saved minute from `from` on. */
  load(from: number): Promise<StoredFootprintBar[]>;
  /** Writes whole minutes; a row that exists is replaced. */
  save(rows: StoredFootprintBar[]): Promise<void>;
}

export interface FootprintRecorderOptions {
  keys: readonly string[];
  store: FootprintStore;
  now: () => number;
  log: (line: string) => void;
}

/**
 * Keeps today's minutes in memory and writes the changed ones.
 *
 * A row is written whole, so before the first write today's saved rows are read
 * and joined with what has arrived meanwhile. Until that read has worked nothing
 * is written: a half-known minute would replace a full one.
 */
export class FootprintRecorder {
  private readonly splitter = new FootprintSplitter();
  private readonly keys: Set<string>;
  private readonly bars = new Map<string, FootprintBar>();
  private readonly dirty = new Set<string>();
  private readonly lastTrade = new Map<string, number>();
  private readonly lastPacket = new Map<string, number>();
  private readonly dayVolume = new Map<string, number>();
  /** Shares or contracts in today's rows, kept as they come in: the status is asked for every second. */
  private readonly recorded = new Map<string, number>();
  private day: number;
  private loaded = false;
  private busy: Promise<void> | null = null;
  private fault: string | null = null;

  constructor(private readonly options: FootprintRecorderOptions) {
    this.keys = new Set(options.keys);
    this.day = sessionStart(options.now());
  }

  /** Dynamically add newly subscribed instruments (e.g. on-demand option legs). */
  register(keys: readonly string[]): void {
    for (const key of keys) this.keys.add(key);
  }

  /** Dynamically stop recording instruments that were unsubscribed or evicted. */
  unregister(keys: readonly string[]): void {
    for (const key of keys) this.keys.delete(key);
  }

  hasKey(key: string): boolean {
    return this.keys.has(key);
  }

  push(tick: FootprintTick): void {
    if (!this.keys.has(tick.key)) return;
    this.lastPacket.set(tick.key, tick.tradedAt);
    this.dayVolume.set(tick.key, tick.dayVolume);
    const trade = this.splitter.push(tick);
    if (!trade) return;
    const day = sessionStart(trade.time);
    if (day > this.day) this.newDay(day);
    const id = `${trade.key}|${trade.time}`;
    const existing = this.bars.get(id) ?? null;
    const next = addTrade(existing, trade);
    this.bars.set(id, {
      ...next,
      sideMethod: 'ESTIMATED_TICK_RULE',
      dataKind: 'REALTIME_RECORDED',
      tradeCount: (existing?.tradeCount ?? 0) + 1,
    });
    this.dirty.add(id);
    this.count(trade.key, trade.sellVolume + trade.buyVolume);
    this.lastTrade.set(trade.key, tick.tradedAt);
  }

  /** The line was down: the next packet of every stock is a new starting point. */
  reconnected(): void {
    this.splitter.reset();
  }

  lastTradeAt(key: string): number | null {
    return this.lastTrade.get(key) ?? null;
  }

  lastPacketAt(key: string): number | null {
    return this.lastPacket.get(key) ?? null;
  }

  hasTrades(key: string): boolean {
    return (this.recorded.get(key) ?? 0) > 0;
  }

  volume(key: string): FootprintVolume {
    return { exchange: this.dayVolume.get(key) ?? null, recorded: this.recorded.get(key) ?? 0 };
  }

  private count(key: string, shares: number): void {
    this.recorded.set(key, (this.recorded.get(key) ?? 0) + shares);
  }

  storage(): { ok: boolean; reason: string | null } {
    return { ok: this.fault === null, reason: this.fault };
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const rows = await this.options.store.load(this.day);
      if (this.loaded) return;
      for (const { key, bar } of rows) {
        const id = `${key}|${bar.time}`;
        const now = this.bars.get(id);
        this.bars.set(id, now ? mergeBars(bar, now) : bar);
        if (bar.time >= this.day) this.count(key, bar.levels.reduce((n, l) => n + l.sellVolume + l.buyVolume, 0));
      }
      this.loaded = true;
      this.ok();
    } catch (err) {
      this.failed('read', err);
    }
  }

  /** Writes what changed. One write at a time; a failed one is tried again with the next. */
  flush(): Promise<void> {
    this.busy ??= this.write().finally(() => { this.busy = null; });
    return this.busy;
  }

  private async write(): Promise<void> {
    await this.load();
    if (!this.loaded || this.dirty.size === 0) return;
    const ids = [...this.dirty];
    const rows = ids.map((id) => ({ key: id.slice(0, id.lastIndexOf('|')), bar: this.bars.get(id)! }));
    // Cleared first: a trade that arrives during the write marks its minute again.
    this.dirty.clear();
    try {
      await this.options.store.save(rows);
      this.ok();
    } catch (err) {
      for (const id of ids) this.dirty.add(id);
      this.failed('write', err);
    }
  }

  /** Yesterday's minutes leave the memory once they are saved. */
  private newDay(day: number): void {
    this.day = day;
    this.recorded.clear();
    for (const [id, bar] of this.bars) if (bar.time < day && !this.dirty.has(id)) this.bars.delete(id);
  }

  private ok(): void {
    if (this.fault) this.options.log('[footprint] the database answers again; what was waiting is saved');
    this.fault = null;
  }

  private failed(what: 'read' | 'write', err: unknown): void {
    if (!this.fault) this.options.log(`[footprint] cannot ${what} the database, trying again: ${err instanceof Error ? err.message.split('\n').pop() : String(err)}`);
    this.fault = what === 'read' ? 'The saved footprint cannot be read right now.' : 'The footprint cannot be saved right now.';
  }
}
