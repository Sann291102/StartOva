import { FootprintSplitter, addTrade, inSession, mergeBars, sessionStart, type FootprintBar, type FootprintCoverageState, type FootprintExchange, type FootprintInstrumentType, type FootprintOptionSide, type FootprintSegment, type FootprintTick, type FootprintTimeframe } from './footprint';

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
  /** Changes with the list of instruments, so that a reader asks for the list only when it is another one. */
  version?: number;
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
  /** Some saved minutes by name. With it the recorder keeps the newest minutes only; without it the whole day. */
  read?(rows: ReadonlyArray<{ key: string; time: number }>): Promise<StoredFootprintBar[]>;
  /** Per stock what is saved from `from` on: in the rows, and written down as missed. */
  totals?(from: number): Promise<Array<{ key: string; recorded: number; missed: number }>>;
}

/** How long a saved minute stays in memory. Trades that come later than this are rare, and are joined with the saved row. */
const KEEP_MS = 10 * 60_000;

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
 *
 * A day of all contracts is far too much for the memory, so a minute leaves it ten
 * minutes after it was saved. A trade that comes for it later is joined with its
 * saved row before that row is written again.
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
  /** Of today, per stock: what was missed, and the holes that have no candle yet. */
  private readonly missedToday = new Map<string, number>();
  private readonly hole = new Map<string, number>();
  /** The first packet of a stock in this run, until it is known what an earlier run had. */
  private readonly begun = new Map<string, number>();
  private readonly savedBefore = new Map<string, number>();
  /** Minutes that left the memory and got another trade. */
  private readonly late = new Set<string>();
  private keptFrom = 0;
  private saved: number | null = null;
  private delay: number | null = null;
  private tidiedAt = 0;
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
    for (const key of keys) {
      this.keys.delete(key);
      this.splitter.forget(key);
    }
  }

  hasKey(key: string): boolean {
    return this.keys.has(key);
  }

  push(tick: FootprintTick): void {
    if (!this.keys.has(tick.key)) return;
    this.lastPacket.set(tick.key, tick.tradedAt);
    this.dayVolume.set(tick.key, tick.dayVolume);
    const day = sessionStart(tick.tradedAt);
    if (day > this.day && inSession(tick.tradedAt)) this.newDay(day);
    // The last trade of an earlier day says nothing about a hole in this one.
    if (day === this.day) this.noteBreak(tick);
    const trade = this.splitter.push(tick);
    if (!trade) return;
    const id = `${trade.key}|${trade.time}`;
    const existing = this.bars.get(id) ?? null;
    if (!existing && trade.time < this.keptFrom) this.late.add(id);
    const next = addTrade(existing, trade);
    this.bars.set(id, {
      ...next,
      sideMethod: 'ESTIMATED_TICK_RULE',
      dataKind: 'REALTIME_RECORDED',
      tradeCount: (existing?.tradeCount ?? 0) + 1,
      missedVolume: (existing?.missedVolume ?? 0) + this.takeHole(trade.key),
    });
    this.dirty.add(id);
    this.count(trade.key, trade.sellVolume + trade.buyVolume);
    this.lastTrade.set(trade.key, tick.tradedAt);
    this.delay = Math.max(0, this.options.now() - tick.tradedAt);
  }

  /** The line was down: the next packet of every stock is a new starting point. */
  reconnected(): void {
    this.splitter.reset();
  }

  /** A stock that is heard for the first time, or again: how much went by unheard. */
  private noteBreak(tick: FootprintTick): void {
    const gap = this.splitter.breakBefore(tick);
    if (!gap) return;
    if (gap.known !== null) this.hole.set(tick.key, (this.hole.get(tick.key) ?? 0) + Math.max(0, gap.counted - gap.known));
    else this.begun.set(tick.key, gap.counted);
  }

  /** The hole before this trade, once. What an earlier run saved is not missed, so its rows must be known first. */
  private takeHole(key: string): number {
    const first = this.loaded ? this.begun.get(key) : undefined;
    if (first !== undefined) {
      this.begun.delete(key);
      this.hole.set(key, (this.hole.get(key) ?? 0) + Math.max(0, first - (this.savedBefore.get(key) ?? 0)));
    }
    const missed = this.hole.get(key) ?? 0;
    if (missed === 0) return 0;
    this.hole.delete(key);
    this.missedToday.set(key, (this.missedToday.get(key) ?? 0) + missed);
    return missed;
  }

  /** Traded today and not in the rows, as far as it is known: before the start, and while the line was down. */
  missed(key: string): number {
    return this.missedToday.get(key) ?? 0;
  }

  /** The last time minutes were written. */
  savedAt(): number | null {
    return this.saved;
  }

  /** From the last trade to the moment it was read, in milliseconds. The exchange names its time in whole seconds. */
  delayMs(): number | null {
    return this.delay;
  }

  /** Minutes that wait to be saved. It grows while the database does not answer. */
  waiting(): number {
    return this.dirty.size;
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
      const { store } = this.options;
      const from = store.read && store.totals ? Math.max(this.day, this.options.now() - KEEP_MS) : this.day;
      const [rows, totals] = await Promise.all([store.load(from), store.read && store.totals ? store.totals(this.day) : null]);
      if (this.loaded) return;
      for (const { key, bar } of rows) {
        const id = `${key}|${bar.time}`;
        const now = this.bars.get(id);
        this.bars.set(id, now ? mergeBars(bar, now) : bar);
        this.late.delete(id);
      }
      if (from > this.day) {
        // Trades that came before this answer, for minutes that are older than it.
        for (const id of this.bars.keys()) if (Number(id.slice(id.lastIndexOf('|') + 1)) < from) this.late.add(id);
        this.keptFrom = from;
      }
      const sums = totals ?? rows.filter(({ bar }) => bar.time >= this.day).map(({ key, bar }) => ({ key, recorded: bar.levels.reduce((n, l) => n + l.sellVolume + l.buyVolume, 0), missed: bar.missedVolume ?? 0 }));
      for (const { key, recorded, missed } of sums) {
        this.count(key, recorded);
        this.savedBefore.set(key, (this.savedBefore.get(key) ?? 0) + recorded + missed);
        if (missed) this.missedToday.set(key, (this.missedToday.get(key) ?? 0) + missed);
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
    if (!this.loaded || !(await this.joinLate())) return;
    this.tidy();
    // A late trade may have come during the read: its minute waits for the next turn.
    const ids = [...this.dirty].filter((id) => !this.late.has(id));
    if (ids.length === 0) return;
    const rows = ids.map((id) => ({ key: id.slice(0, id.lastIndexOf('|')), bar: this.bars.get(id)! }));
    // Cleared first: a trade that arrives during the write marks its minute again.
    for (const id of ids) this.dirty.delete(id);
    try {
      await this.options.store.save(rows);
      this.saved = this.options.now();
      this.ok();
    } catch (err) {
      for (const id of ids) this.dirty.add(id);
      this.failed('write', err);
    }
  }

  /** False while the saved rows cannot be read: then nothing is written, so that no full row is replaced by a part. */
  private async joinLate(): Promise<boolean> {
    if (this.late.size === 0) return true;
    const ids = [...this.late];
    try {
      const saved = await this.options.store.read!(ids.map((id) => ({ key: id.slice(0, id.lastIndexOf('|')), time: Number(id.slice(id.lastIndexOf('|') + 1)) })));
      for (const { key, bar } of saved) {
        const id = `${key}|${bar.time}`, now = this.bars.get(id);
        if (now && this.late.has(id)) this.bars.set(id, mergeBars(bar, now));
      }
      for (const id of ids) this.late.delete(id);
      return true;
    } catch (err) {
      this.failed('read', err);
      return false;
    }
  }

  /** Once a minute: what is saved and older than ten minutes leaves the memory. */
  private tidy(): void {
    const now = this.options.now();
    if (!this.options.store.read || !this.options.store.totals || now - this.tidiedAt < 60_000) return;
    this.tidiedAt = now;
    this.keptFrom = Math.max(this.keptFrom, now - KEEP_MS);
    for (const [id, bar] of this.bars) if (bar.time < this.keptFrom && !this.dirty.has(id)) this.bars.delete(id);
  }

  /** Yesterday's minutes leave the memory once they are saved. */
  private newDay(day: number): void {
    this.day = day;
    this.recorded.clear();
    this.missedToday.clear();
    this.savedBefore.clear();
    this.hole.clear();
    this.begun.clear();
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
