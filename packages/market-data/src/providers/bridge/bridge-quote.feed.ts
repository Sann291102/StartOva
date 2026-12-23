import { MarketFeed, StatusHandler, TickHandler, TypedEmitter, Unsubscribe } from '../../contracts/feed';
import { InstrumentRef } from '../../contracts/instrument-ref';
import { FeedMode, FeedStatus, FeedStatusEvent, MarketTick } from '../../contracts/tick';
import { displayDelayMs } from '../../display/display-policy';

/**
 * A market feed that reads the live-feed bridge instead of opening a Dhan
 * WebSocket of its own.
 *
 * ── WHY ───────────────────────────────────────────────────────────────────
 *
 * Dhan allows five feed connections per account. The bridge already holds one
 * and serves every consumer (paper fills, gates, Intelligence, Sentinel, the
 * web app). The ingestor's direct mode (`MARKET_DATA_FEED=dhan`) opened a
 * second socket with a token read once at boot and never renewed, so a day
 * later it reconnected forever with a dead token on the same account. In this
 * mode the bridge stays the single owner of the Dhan connection and the
 * ingestor only persists what the bridge already has.
 *
 * ── WHAT IT EMITS ─────────────────────────────────────────────────────────
 *
 * Only real, current prices. A quote is emitted when the bridge marks it
 * `priceSource: 'live'`, its venue is not closed, its LTP is a positive
 * number, its `updatedAt` is at most `maxQuoteAgeMs` old, and that time is
 * newer than the last one emitted for the instrument.
 *
 * The age check matters: on the bridge, `live` means "a trade printed in this
 * quote's session", not "current". A price keeps that label after its venue
 * closes and when the bridge's socket goes quiet, and the ingestor's
 * last-emitted map starts empty on every restart. Without the age check the
 * first poll after a restart wrote every old price as a fresh quote. A
 * previous-close stand-in is never written, and a bridge that stops updating
 * produces no ticks, so the stored quote's timestamp shows its age.
 *
 * `fetch` and the clock are injected, so the policy is tested offline.
 */

export interface BridgeQuoteFeedOptions {
  /** Bridge base URL, e.g. http://127.0.0.1:4600. */
  baseUrl: string;
  /** How often /quotes is read. Default 2000 ms. */
  pollMs?: number;
  /** Per-request timeout. Default 5000 ms. */
  timeoutMs?: number;
  /** Ceiling for the wait between failed reads. Default 30000 ms. */
  maxBackoffMs?: number;
  /** A quote older than this is not current and is not written. Default 60000 ms. */
  maxQuoteAgeMs?: number;
  fetch?: (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }>;
  now?: () => Date;
}

/** The bridge's quote groups and the Dhan segment each one comes from. */
export const BRIDGE_GROUP_SEGMENT: Record<string, string> = {
  indices: 'IDX_I',
  sectors: 'IDX_I',
  stocks: 'NSE_EQ',
  etfs: 'NSE_EQ',
  commodities: 'MCX_COMM',
};

interface BridgeQuote {
  instrumentId?: string | number;
  symbol?: string;
  ltp?: number | null;
  previousClose?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  close?: number | null;
  bid?: number | null;
  ask?: number | null;
  volume?: number | null;
  priceSource?: string;
  marketStatus?: string;
  updatedAt?: string | null;
}

export const DEFAULT_MAX_QUOTE_AGE_MS = 60_000;

/** Turn one /quotes body into ticks for live quotes. Pure; exported for tests. */
export function ticksFromBridgeSnapshot(
  body: unknown,
  source: string,
  opts: { now?: Date; maxQuoteAgeMs?: number } = {},
): MarketTick[] {
  const nowMs = (opts.now ?? new Date()).getTime();
  if (!body || typeof body !== 'object') return [];
  // In delayed display mode every quote the bridge serves is at least the
  // delay old by design, so the age allowance grows by exactly that much.
  // Without this the ingestor would write nothing while prices are delayed.
  const maxAge =
    (opts.maxQuoteAgeMs ?? DEFAULT_MAX_QUOTE_AGE_MS) +
    displayDelayMs((body as { display?: { mode?: unknown; delayMinutes?: unknown } }).display);
  const out: MarketTick[] = [];
  for (const [group, segment] of Object.entries(BRIDGE_GROUP_SEGMENT)) {
    const list = (body as Record<string, unknown>)[group];
    if (!Array.isArray(list)) continue;
    for (const raw of list as BridgeQuote[]) {
      if (!raw || typeof raw !== 'object') continue;
      if (raw.priceSource !== 'live') continue;
      if (raw.marketStatus === 'closed') continue;
      const ltp = num(raw.ltp);
      if (ltp === undefined || ltp <= 0) continue;
      const at = raw.updatedAt ? new Date(raw.updatedAt) : null;
      if (!at || Number.isNaN(at.getTime())) continue;
      if (nowMs - at.getTime() > maxAge) continue;
      const symbol = typeof raw.symbol === 'string' ? raw.symbol : undefined;
      const securityId = raw.instrumentId === undefined || raw.instrumentId === null ? undefined : String(raw.instrumentId);
      if (!symbol && !securityId) continue;
      out.push({
        ref: { symbol: symbol ?? '', securityId, exchangeSegment: segment } as InstrumentRef,
        at,
        source,
        ltp,
        previousClose: num(raw.previousClose),
        open: num(raw.open),
        high: num(raw.high),
        low: num(raw.low),
        close: num(raw.close),
        bid: num(raw.bid),
        ask: num(raw.ask),
        volume: num(raw.volume),
      });
    }
  }
  return out;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

export class BridgeQuoteFeed implements MarketFeed {
  /** Written to Quote.source. The prices are Dhan's; the bridge only relays them. */
  readonly name = 'dhan';

  private _status: FeedStatus = 'idle';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopping = false;
  private failures = 0;
  private readonly wanted = new Set<string>();
  private readonly lastEmitted = new Map<string, number>();
  private readonly ticks = new TypedEmitter<MarketTick>();
  private readonly statuses = new TypedEmitter<FeedStatusEvent>();
  private readonly now: () => Date;
  private readonly fetchImpl: NonNullable<BridgeQuoteFeedOptions['fetch']>;

  constructor(private readonly options: BridgeQuoteFeedOptions) {
    if (!options.baseUrl) throw new Error('BridgeQuoteFeed requires the bridge URL (MARKET_DATA_BRIDGE_URL or DHAN_LIVE_URL).');
    this.now = options.now ?? (() => new Date());
    this.fetchImpl =
      options.fetch ?? ((url, init) => fetch(url, init) as unknown as ReturnType<NonNullable<BridgeQuoteFeedOptions['fetch']>>);
  }

  get status(): FeedStatus {
    return this._status;
  }

  get subscriptionCount(): number {
    return this.wanted.size;
  }

  async start(): Promise<void> {
    this.stopping = false;
    this.setStatus('connecting');
    await this.poll();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.setStatus('stopped');
  }

  async subscribe(refs: InstrumentRef[], _mode: FeedMode): Promise<void> {
    for (const ref of refs) for (const key of keysOf(ref)) this.wanted.add(key);
  }

  async unsubscribe(refs: InstrumentRef[]): Promise<void> {
    for (const ref of refs) for (const key of keysOf(ref)) this.wanted.delete(key);
  }

  onTick(handler: TickHandler): Unsubscribe {
    return this.ticks.on(handler);
  }

  onStatus(handler: StatusHandler): Unsubscribe {
    return this.statuses.on(handler);
  }

  /** One read of /quotes. Public for tests; the loop calls it. */
  async poll(): Promise<number> {
    if (this.stopping) return 0;
    let emitted = 0;
    try {
      const res = await this.fetchImpl(`${this.options.baseUrl.replace(/\/$/, '')}/quotes`, {
        headers: { 'x-startova-caller': 'market-data' },
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 5_000),
      });
      if (!res.ok) throw new Error(`bridge answered HTTP ${res.status}`);
      const body = await res.json();
      for (const tick of ticksFromBridgeSnapshot(body, this.name, {
        now: this.now(),
        maxQuoteAgeMs: this.options.maxQuoteAgeMs,
      })) {
        const key = keysOf(tick.ref).find((k) => this.wanted.has(k));
        if (!key) continue;
        const at = tick.at.getTime();
        if ((this.lastEmitted.get(key) ?? 0) >= at) continue;
        this.lastEmitted.set(key, at);
        this.ticks.emit(tick);
        emitted++;
      }
      this.failures = 0;
      if (this._status !== 'connected') this.setStatus('connected');
      this.schedule(this.options.pollMs ?? 2_000);
    } catch (err) {
      this.failures++;
      const reason = err instanceof Error && err.name === 'TimeoutError' ? 'bridge did not answer in time' : message(err);
      const ceiling = this.options.maxBackoffMs ?? 30_000;
      const delay = Math.min(ceiling, (this.options.pollMs ?? 2_000) * 2 ** Math.min(this.failures, 10));
      this.setStatus('reconnecting', { reason: `live-feed bridge unreachable: ${reason}`, attempt: this.failures });
      this.schedule(delay);
    }
    return emitted;
  }

  private schedule(ms: number): void {
    if (this.stopping) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.poll(), ms);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private setStatus(status: FeedStatus, extra: Partial<FeedStatusEvent> = {}): void {
    this._status = status;
    this.statuses.emit({ status, feed: `${this.name} (via bridge)`, at: this.now(), ...extra });
  }
}

/** A ref matches by broker key when it has one, else by symbol. */
function keysOf(ref: InstrumentRef): string[] {
  const keys: string[] = [];
  if (ref.securityId && ref.exchangeSegment) keys.push(`${ref.exchangeSegment}:${ref.securityId}`);
  if (ref.symbol) keys.push(`sym:${ref.symbol.toUpperCase()}`);
  return keys;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
