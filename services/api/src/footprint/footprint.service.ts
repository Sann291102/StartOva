import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { candleStart, loadDisplayPolicy, mergeTimeframe, type FootprintBar, type FootprintCandle, type FootprintLevel, type FootprintStatus, type FootprintTimeframe } from '@startova/market-data';
import { PrismaService } from '../prisma/prisma.service';

const MINUTE = 60_000;
/** One question to the recorder's host serves every screen that asks within this time. */
const STATUS_TTL_MS = 1_000;
const TIMEOUT_MS = 4_000;
/** Saved minutes of a first load: one session of 1-minute candles, three of 5, eight of 15. */
const FIRST_MINUTES: Record<FootprintTimeframe, number> = { 1: 375, 5: 1_125, 15: 3_000 };

export interface ChartRequest {
  key: string;
  timeframe: FootprintTimeframe;
  /** Only the candles from this one on; absent on the first load. */
  from?: number;
}

/** What the screen says about the source. `unreachable`: the recorder's host does not answer. */
export type FootprintScreenStatus = Omit<FootprintStatus, 'feed'> & { feed: Omit<FootprintStatus['feed'], 'state'> & { state: FootprintStatus['feed']['state'] | 'unreachable' } };

/** A candle on the wire. A row is [price, sold, bought]. */
export interface WireBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  rows: [number, number, number][];
}

/** The one 503 of the recorder's routes: services/market-data/scripts/footprint/routes.ts. */
class RecorderOff extends Error {}

/** Reads what the recorder saved. It writes nothing and asks no vendor. */
@Injectable()
export class FootprintService {
  private readonly logger = new Logger(FootprintService.name);
  private readonly delayMs = loadDisplayPolicy().delayMinutes * MINUTE;
  private known: FootprintStatus | null = null;
  /** The host answers that it records nothing (FOOTPRINT_RECORDER is not on). */
  private off = false;
  private cache: { at: number; value: Promise<FootprintScreenStatus> } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  status(now = Date.now()): Promise<FootprintScreenStatus> {
    if (!this.cache || now - this.cache.at >= STATUS_TTL_MS) this.cache = { at: now, value: this.readStatus() };
    return this.cache.value;
  }

  async isOff(): Promise<boolean> {
    await this.status();
    return this.off;
  }

  async bars(requests: readonly ChartRequest[]) {
    const status = await this.status();
    const charts = await Promise.all(requests.map(async (r) => ({ key: r.key, timeframe: r.timeframe, bars: this.known ? await this.read(this.known.source, r, status.now) : [] })));
    return { status, charts };
  }

  /** Transparent coverage report from the bridge, showing why any instrument is excluded. */
  async coverage(params: { type?: string; underlying?: string; state?: string; q?: string; limit?: number; offset?: number }) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    try {
      return await this.ask(`coverage${qs.size ? `?${qs.toString()}` : ''}`);
    } catch (err) {
      this.logger.warn(`footprint coverage: ${(err as Error).message}`);
      throw new BadGatewayException('The footprint coverage cannot be loaded right now.');
    }
  }

  /** Ordinary candles, for the time before the recording and while zoomed out. */
  async candles(key: string, timeframe: FootprintTimeframe): Promise<{ candles: FootprintCandle[] }> {
    const status = await this.status();
    let body: { candles: FootprintCandle[] };
    try {
      body = await this.ask(`candles?key=${encodeURIComponent(key)}&tf=${timeframe}`);
    } catch (err) {
      this.logger.warn(`footprint candles: ${(err as Error).message}`);
      throw new BadGatewayException('The candles cannot be loaded right now.');
    }
    return { candles: body.candles.filter((c) => this.shown(c.time + timeframe * MINUTE, status.now)) };
  }

  private async read(source: string, { key, timeframe, from }: ChartRequest, now: number): Promise<WireBar[]> {
    const [exchange, symbol] = key.split(':') as [string, string];
    const since = from === undefined ? undefined : new Date(candleStart(from, timeframe));
    const rows = await this.prisma.footprintMinute.findMany({
      where: { source, exchange, symbol, ...(since ? { minute: { gte: since } } : {}) },
      orderBy: { minute: 'desc' },
      take: FIRST_MINUTES[timeframe],
    });
    const minutes: FootprintBar[] = rows.reverse().filter((r) => this.shown(r.minute.getTime() + MINUTE, now)).map((r) => ({
      time: r.minute.getTime(), open: Number(r.open), high: Number(r.high), low: Number(r.low), close: Number(r.close), levels: r.levels as unknown as FootprintLevel[],
    }));
    // The oldest candle of a first load may lack its first minutes; it is left out rather than shown half.
    const whole = since || rows.length < FIRST_MINUTES[timeframe] ? minutes : minutes.filter((m) => candleStart(m.time, timeframe) !== candleStart(minutes[0]!.time, timeframe));
    return mergeTimeframe(whole, timeframe).map(({ levels, ...bar }) => ({ ...bar, rows: levels.map((l) => [l.price, l.sellVolume, l.buyVolume] as [number, number, number]) }));
  }

  /** With a delayed display nothing that ends inside the delay is shown, as on every other screen. */
  private shown(end: number, now: number): boolean {
    return this.delayMs === 0 || end <= now - this.delayMs;
  }

  private async readStatus(): Promise<FootprintScreenStatus> {
    try {
      this.known = await this.ask<FootprintStatus>('status');
      this.off = false;
      return this.known;
    } catch (err) {
      this.off = err instanceof RecorderOff;
      if (!this.off) this.logger.warn(`footprint recorder: ${(err as Error).message}`);
      const k = this.known;
      return { source: k?.source ?? '', testData: k?.testData ?? false, now: k?.now ?? Date.now(), marketOpen: k?.marketOpen ?? false, storage: k?.storage ?? { ok: true, reason: null }, instruments: k?.instruments ?? [], feed: { state: 'unreachable', since: null, reason: null } };
    }
  }

  private async ask<T>(path: string): Promise<T> {
    const base = (process.env.FOOTPRINT_FEED_URL || process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
    const res = await fetch(`${base}/footprint/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'x-startova-caller': 'api-footprint' } });
    if (res.status === 503) throw new RecorderOff('the recorder is off');
    if (!res.ok) throw new Error(`answered ${res.status}`);
    return (await res.json()) as T;
  }
}
