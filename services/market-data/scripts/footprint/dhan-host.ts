import { PrismaClient } from '@prisma/client';
import {
  FootprintRecorder,
  checkDhanProfile,
  dhanFootprintTick,
  footprintInstruments,
  footprintSetting,
  inSession,
  sessionStart,
  type DhanFootprintInstrument,
  type DhanProfileCheck,
  type FeedStatusEvent,
  type FootprintCandle,
  type FootprintFeedState,
  type FootprintSource,
  type FootprintTimeframe,
  type MarketTick,
  type ScripMasterRow,
} from '@startova/market-data';
import { prismaFootprintStore } from './store';

const FLUSH_MS = 2_000;
/** Connected, but no packet for this long during market hours: something is wrong. */
const SILENT_MS = 60_000;
/** Dhan is asked about the token at most this often. */
const PROFILE_EVERY_MS = 60_000;

export const footprintRecorderOn = (env: NodeJS.ProcessEnv = process.env) => (env.FOOTPRINT_RECORDER ?? '').trim().toLowerCase() === 'on';

interface Options {
  rows: readonly ScripMasterRow[];
  /** Whether the exchange is open today, from the bridge's own calendar. */
  marketOpen: () => boolean;
  token: () => Promise<string | null>;
  candles: (instrument: DhanFootprintInstrument, timeframe: FootprintTimeframe) => Promise<Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }>>;
}

/**
 * The footprint inside the live-feed bridge. It opens no connection of its own:
 * Dhan allows five per account, so its stocks are asked for in `full` mode on the
 * one the bridge already holds.
 */
export class DhanFootprintHost implements FootprintSource {
  readonly name = 'dhan';
  readonly testData = false;
  readonly instruments: readonly DhanFootprintInstrument[];
  readonly recorder: FootprintRecorder;
  private readonly keys: ReadonlyMap<string, string>;
  private readonly prisma = new PrismaClient();
  private readonly timer: NodeJS.Timeout;
  private state: FootprintFeedState = 'connecting';
  private since: number | null = null;
  private lastPacketAt = 0;
  private profile: DhanProfileCheck = { ok: true };
  private profileAt = 0;

  constructor(private readonly options: Options) {
    const { instruments, missing } = footprintInstruments(options.rows, footprintSetting(process.env.FOOTPRINT_SYMBOLS));
    this.instruments = instruments;
    this.keys = new Map(instruments.map((i) => [`${i.exchangeSegment}:${i.securityId}`, i.key]));
    if (missing.length) console.warn(`[footprint] not in Dhan's stock list, left out: ${missing.join(', ')}`);
    console.log(`[footprint] recording ${instruments.length} stocks`);
    this.recorder = new FootprintRecorder({ keys: instruments.map((i) => i.key), store: prismaFootprintStore(this.prisma, this.name), now: () => this.now(), log: (line) => console.log(line) });
    void this.recorder.load();
    void this.checkToken();
    this.timer = setInterval(() => void this.recorder.flush(), FLUSH_MS);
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
    const instrument = this.instruments.find((i) => i.key === key);
    if (!instrument) return [];
    const rows = await this.options.candles(instrument, timeframe);
    return rows.filter((c) => inSession(c.timestamp)).map(({ timestamp, open, high, low, close, volume }) => ({ time: timestamp, open, high, low, close, volume }));
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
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
