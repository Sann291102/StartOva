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

/**
 * Read-only observational order-flow summary for Tara, Intelligence, and market analysis.
 * Never emits trade signals or entry/stop/target recommendations.
 * Aggressor side is ALWAYS labelled explicitly (`ESTIMATED_TICK_RULE` for Dhan).
 */
export type FootprintSummary =
  | {
      available: false;
      key: string;
      timeframe: FootprintTimeframe;
      reason: string;
    }
  | {
      available: true;
      key: string;
      exchange: string;
      symbol: string;
      timeframe: FootprintTimeframe;
      sideMethod: 'ESTIMATED_TICK_RULE' | 'EXCHANGE_REPORTED';
      dataKind: 'REALTIME_RECORDED' | 'HISTORICAL_BACKFILL' | 'UNKNOWN';
      testData: boolean;
      marketOpen: boolean;
      feedState: FootprintScreenStatus['feed']['state'];
      barsAnalyzed: number;
      latestBarTime: number;
      dataAgeMs: number;
      totalVolume: number;
      estimatedBuyVolume: number;
      estimatedSellVolume: number;
      estimatedDelta: number;
      pocPrice: number | null;
      openInterest: number | null;
      oiDelta: number | null;
      note: string;
    };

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

  /**
   * Read-only observational footprint evidence for one equity or F&O contract.
   * Safe for Tara and Intelligence consumers: reports missing data plainly and
   * always distinguishes estimated tick-rule side splits from exchange-reported flow.
   */
  async summary(key: string, timeframe: FootprintTimeframe = 5, now = Date.now()): Promise<FootprintSummary> {
    const status = await this.status(now);
    const source = this.known?.source || 'dhan';
    const sep = key.indexOf(':');
    const exchange = key.slice(0, sep);
    const symbol = key.slice(sep + 1);
    const rows = await this.prisma.footprintMinute.findMany({
      where: { source, exchange, symbol },
      orderBy: { minute: 'desc' },
      take: FIRST_MINUTES[timeframe],
    });
    const visible = rows.reverse().filter((r) => this.shown(r.minute.getTime() + MINUTE, status.now));
    if (!visible.length) {
      const reason = this.off
        ? 'The footprint recorder is turned off on this server.'
        : status.feed.state === 'unreachable'
          ? 'The footprint recorder is unreachable right now.'
          : `No recorded footprint data is available for ${key}.`;
      return { available: false, key, timeframe, reason };
    }

    const levelTotals = new Map<number, number>();
    let estimatedBuyVolume = 0;
    let estimatedSellVolume = 0;
    let oiDeltaTotal = 0;
    let hasOiDelta = false;
    let latestOi: number | null = null;
    // Conservative provenance across the whole aggregated window: never mask UNKNOWN or HISTORICAL_BACKFILL rows.
    let hasUnknownKind = false;
    let hasBackfillKind = false;
    let allExchangeReported = true;

    for (const r of visible) {
      const rawLevels = Array.isArray(r.levels) ? r.levels : [];
      for (const entry of rawLevels) {
        if (!entry || typeof entry !== 'object') continue;
        const l = entry as Partial<FootprintLevel>;
        if (!Number.isFinite(l.price) || !Number.isFinite(l.buyVolume) || !Number.isFinite(l.sellVolume)) continue;
        estimatedSellVolume += l.sellVolume!;
        estimatedBuyVolume += l.buyVolume!;
        levelTotals.set(l.price!, (levelTotals.get(l.price!) ?? 0) + l.sellVolume! + l.buyVolume!);
      }
      if (r.openInterest !== null) latestOi = r.openInterest;
      if (r.oiDelta !== null) {
        oiDeltaTotal += r.oiDelta;
        hasOiDelta = true;
      }
      if (r.dataKind === 'HISTORICAL_BACKFILL') hasBackfillKind = true;
      else if (r.dataKind !== 'REALTIME_RECORDED') hasUnknownKind = true;
      if (r.sideMethod !== 'EXCHANGE_REPORTED') allExchangeReported = false;
    }

    const dataKind: 'REALTIME_RECORDED' | 'HISTORICAL_BACKFILL' | 'UNKNOWN' = hasUnknownKind
      ? 'UNKNOWN'
      : hasBackfillKind
        ? 'HISTORICAL_BACKFILL'
        : 'REALTIME_RECORDED';
    const sideMethod: 'ESTIMATED_TICK_RULE' | 'EXCHANGE_REPORTED' = allExchangeReported ? 'EXCHANGE_REPORTED' : 'ESTIMATED_TICK_RULE';

    let pocPrice: number | null = null;
    let pocVol = -1;
    for (const [price, vol] of levelTotals) {
      if (vol > pocVol) {
        pocVol = vol;
        pocPrice = price;
      }
    }

    const latest = visible[visible.length - 1]!;
    const latestBarTime = latest.minute.getTime();
    const totalVolume = estimatedBuyVolume + estimatedSellVolume;
    const barsAnalyzed = mergeTimeframe(
      visible.map((r) => ({
        time: r.minute.getTime(),
        open: Number(r.open),
        high: Number(r.high),
        low: Number(r.low),
        close: Number(r.close),
        levels: Array.isArray(r.levels) ? (r.levels as unknown as FootprintLevel[]) : [],
      })),
      timeframe,
    ).length;

    const provenanceNote =
      sideMethod === 'EXCHANGE_REPORTED'
        ? 'Aggressor side reported by the exchange. Observational context only.'
        : 'Buy/sell side split and delta are estimated via the tick rule from quote data; the exchange does not report aggressor side. Observational context only.';
    const note = status.testData ? `TEST DATA: ${provenanceNote}` : provenanceNote;

    return {
      available: true,
      key,
      exchange,
      symbol,
      timeframe,
      sideMethod,
      dataKind,
      testData: status.testData,
      marketOpen: status.marketOpen,
      feedState: status.feed.state,
      barsAnalyzed,
      latestBarTime,
      dataAgeMs: Math.max(0, status.now - (latestBarTime + MINUTE)),
      totalVolume,
      estimatedBuyVolume,
      estimatedSellVolume,
      estimatedDelta: estimatedBuyVolume - estimatedSellVolume,
      pocPrice,
      openInterest: latestOi,
      oiDelta: hasOiDelta ? oiDeltaTotal : null,
      note,
    };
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
