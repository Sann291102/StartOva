import { BadGatewayException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  candleStart,
  footprintEvidence,
  isTradingDay,
  loadDisplayPolicy,
  mergeTimeframe,
  requestHoldsUntil,
  type FootprintAsk,
  type FootprintBar,
  type FootprintCandle,
  type FootprintEvidence,
  type FootprintHealth,
  type FootprintLevel,
  type FootprintOpened,
  type FootprintStand,
  type FootprintStatus,
  type FootprintTimeframe,
} from '@startova/market-data';
import { PrismaService } from '../prisma/prisma.service';

const MINUTE = 60_000;
/** One question to the recorder's host serves every screen that asks within this time. */
const STATUS_TTL_MS = 1_000;
const TIMEOUT_MS = 4_000;
/** Saved minutes of a first load: one session of 1-minute candles, three of 5, eight of 15 and of an hour. */
const FIRST_MINUTES: Record<FootprintTimeframe, number> = { 1: 375, 5: 1_125, 15: 3_000, 60: 3_000 };
/** Contracts one person can have opened at the same time. The bridge has a limit for all people together. */
export const OPEN_MOST = 20;
const REQUEST_DAYS = 14;

/** The times of the app's charts, and the candle a footprint of it has. A day in one candle has no room for its prices. */
export const CHART_TIMES = { '1m': 1, '5m': 5, '15m': 15, '1H': 60, '1D': 60, '1W': 60 } as const satisfies Record<string, FootprintTimeframe>;
export type ChartTime = keyof typeof CHART_TIMES;

/** With a delayed display nothing of this moment is said. */
const NOTHING_NEW = { volume: { exchange: null, recorded: 0, missed: 0 }, lastTradeAt: null, lastPacketAt: null };

/** An instrument on its way into Footprints, and how it stands there. */
export interface FootprintOpening extends Omit<FootprintStand, 'priorityTier'> {
  /** The candle length to show, and whether the chart had a longer one. */
  minutes: FootprintTimeframe;
  shorterThanChart: boolean;
  /** The chart showed an index, which has no trades of its own: this is its nearest future. */
  insteadOfIndex: boolean;
  future: { key: string; name: string } | null;
  /** This call asked for it. */
  started: boolean;
  /** What is saved of it, whatever happens now. */
  saved: { minutes: number; from: number; to: number } | null;
}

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
      /** The future of the same underlying, to read beside an option. */
      underlyingKey: string | null;
      /** Sessions, zones, imbalances and absorption, counted from the rows. Times in India. */
      evidence: EvidenceOut | null;
      note: string;
    };

type InIndia<T> = Omit<T, 'time'> & { time: string };
type EvidenceOut = Omit<FootprintEvidence, 'imbalances' | 'absorption'> & { imbalances: InIndia<FootprintEvidence['imbalances'][number]>[]; absorption: InIndia<FootprintEvidence['absorption'][number]>[] };
const inIndia = (ms: number) => `${new Date(ms + 330 * MINUTE).toISOString().slice(0, 16).replace('T', ' ')} IST`;

interface MinuteRow { minute: Date; open: unknown; high: unknown; low: unknown; close: unknown; levels: unknown; openInterest?: number | null; oiDelta?: number | null; missedVolume?: number | null }
/** A saved minute. A row that is not whole is left out, and what is not known stays unknown. */
const barOf = (r: MinuteRow): FootprintBar => ({
  time: r.minute.getTime(),
  open: Number(r.open),
  high: Number(r.high),
  low: Number(r.low),
  close: Number(r.close),
  levels: (Array.isArray(r.levels) ? (r.levels as Array<Partial<FootprintLevel> | null>) : []).filter((l): l is FootprintLevel => !!l && [l.price, l.buyVolume, l.sellVolume].every((n) => Number.isFinite(n))),
  ...(r.openInterest != null ? { openInterest: r.openInterest } : {}),
  ...(r.oiDelta != null ? { oiDelta: r.oiDelta } : {}),
  ...(r.missedVolume != null ? { missedVolume: r.missedVolume } : {}),
});

/** The one 503 of the recorder's routes: services/market-data/scripts/footprint/routes.ts. */
class RecorderOff extends Error {}

/** Reads what the recorder saved, and writes down what people open. It asks no vendor. */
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

  /** The list of instruments stays out of it: it is long, every screen has it, and this is asked for every two seconds. */
  async bars(requests: readonly ChartRequest[]) {
    const { instruments: _list, ...status } = await this.status();
    const charts = await Promise.all(requests.map(async (r) => ({ key: r.key, timeframe: r.timeframe, bars: this.known ? await this.read(this.known.source, r, status.now) : [] })));
    return { status, charts };
  }

  /**
   * The instrument of a chart in Footprints. When it is not collected and may be, it is
   * asked for in the name of this person, once: the same call again changes nothing.
   */
  async open(userId: string, ask: FootprintAsk, time: ChartTime, now = Date.now()): Promise<FootprintOpening> {
    let found = await this.find(ask);
    let started = false, limited = false;
    if (found.item.canStart) {
      const { exchange, symbol } = found.item;
      const own = await this.prisma.footprintRequest.findMany({ where: { userId, requestedAt: { gte: new Date(now - REQUEST_DAYS * 86_400_000) } }, select: { exchange: true, symbol: true, requestedAt: true } });
      const holding = own.filter((r) => requestHoldsUntil(r.requestedAt.getTime(), isTradingDay) > now && !(r.exchange === exchange && r.symbol === symbol));
      limited = holding.length >= OPEN_MOST;
      if (!limited) {
        await this.prisma.footprintRequest.upsert({ where: { userId_exchange_symbol: { userId, exchange, symbol } }, create: { userId, exchange, symbol, requestedAt: new Date(now) }, update: { requestedAt: new Date(now) } });
        await this.refresh();
        found = await this.find({ key: found.item.key }, found);
        started = found.item.collected;
      }
    }
    const opening = await this.opening(found, time, started);
    return limited ? { ...opening, canStart: false, coverageReason: `You have opened ${OPEN_MOST} contracts that are not in the plan, and that is the most at one time. They end with the session.` } : opening;
  }

  /** The same without asking for anything. */
  async stand(key: string, time: ChartTime): Promise<FootprintOpening> {
    return this.opening(await this.find({ key }), time, false);
  }

  private async opening({ item, insteadOfIndex, future }: Extract<FootprintOpened, { ok: true }>, time: ChartTime, started: boolean): Promise<FootprintOpening> {
    const source = this.known?.source ?? (await this.status()).source;
    const { priorityTier: _step, ...own } = item;
    const { _count, _min, _max } = await this.prisma.footprintMinute.aggregate({
      where: { source, exchange: item.exchange, symbol: item.symbol, ...(this.delayMs ? { minute: { lte: new Date(Date.now() - this.delayMs - MINUTE) } } : {}) },
      _count: { _all: true },
      _min: { minute: true },
      _max: { minute: true },
    });
    return {
      ...own,
      ...(this.delayMs ? NOTHING_NEW : {}),
      minutes: CHART_TIMES[time],
      shorterThanChart: time === '1D' || time === '1W',
      insteadOfIndex,
      future,
      started,
      saved: _min.minute && _max.minute ? { minutes: _count._all, from: _min.minute.getTime(), to: _max.minute.getTime() } : null,
    };
  }

  /** Every instrument there is, collected or not, by words and choices. */
  async search(params: Record<string, string | number | undefined>) {
    const found = (await this.read502('search', params, 'The instruments cannot be searched right now.')) as { items: FootprintStand[] };
    return this.delayMs ? { ...found, items: found.items.map((i) => ({ ...i, ...NOTHING_NEW })) } : found;
  }

  /** The numbers for an operator. Null when the bridge does not record or does not answer. */
  async health(): Promise<{ health: (FootprintHealth & Record<string, unknown>) | null; why: 'off' | 'unreachable' | null }> {
    try {
      return { health: await this.ask('health'), why: null };
    } catch (err) {
      return { health: null, why: err instanceof RecorderOff ? 'off' : 'unreachable' };
    }
  }

  /** The database has something new for the bridge. When it does not answer it finds it by itself a few seconds later. */
  async refresh(): Promise<boolean> {
    try {
      await this.ask('refresh', 'POST');
      // The list kept from a moment ago does not have what was just asked for.
      this.cache = null;
      return true;
    } catch (err) {
      this.logger.warn(`footprint refresh: ${(err as Error).message}`);
      return false;
    }
  }

  /** What an operator's name for a share leads to; null when the bridge cannot say. */
  async knows(key: string): Promise<boolean | null> {
    try {
      await this.find({ key });
      return true;
    } catch (err) {
      return err instanceof NotFoundException ? false : null;
    }
  }

  /** `kept`: what is known of it already, for a second look at the same instrument. */
  private async find(ask: FootprintAsk, kept?: { insteadOfIndex: boolean }): Promise<Extract<FootprintOpened, { ok: true }>> {
    const qs = new URLSearchParams(Object.entries(ask).flatMap(([k, v]) => (v === undefined || v === '' ? [] : [[k, String(v)]])));
    let found: FootprintOpened;
    try {
      found = await this.ask<FootprintOpened>(`find?${qs.toString()}`, 'GET', [404]);
    } catch (err) {
      if (err instanceof RecorderOff) throw new ServiceUnavailableException('This server records no footprints.');
      this.logger.warn(`footprint find: ${(err as Error).message}`);
      throw new BadGatewayException('The footprint recorder does not answer right now. Try again in a moment.');
    }
    if (found.ok) return kept ? { ...found, insteadOfIndex: kept.insteadOfIndex } : found;
    throw new NotFoundException({
      message:
        found.reason === 'expired' ? 'This contract has ended, so it has no footprint any more.'
        : found.reason === 'no-contract' ? 'The exchange lists no such contract.'
        : `There is no footprint of ${ask.symbol ?? 'this instrument'}. Footprints exist for shares, for futures of indices and F&O stocks, and for their options.`,
      reason: found.reason,
    });
  }

  private async read502(path: string, params: Record<string, string | number | undefined>, message: string): Promise<unknown> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    try {
      return await this.ask(`${path}${qs.size ? `?${qs.toString()}` : ''}`);
    } catch (err) {
      this.logger.warn(`footprint ${path}: ${(err as Error).message}`);
      throw new BadGatewayException(message);
    }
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

    const known = this.known?.instruments ?? [], own = known.find((i) => i.key === key);
    const future = own?.optionType ? known.find((i) => i.underlying === own.underlying && (i.instrumentType === 'INDEX_FUT' || i.instrumentType === 'STOCK_FUT')) : undefined;
    const evidence = footprintEvidence(visible.map(barOf), own?.tickSize ?? 0.05);

    const latest = visible[visible.length - 1]!;
    const latestBarTime = latest.minute.getTime();
    const totalVolume = estimatedBuyVolume + estimatedSellVolume;
    const barsAnalyzed = mergeTimeframe(visible.map(barOf), timeframe).length;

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
      underlyingKey: future?.key ?? null,
      evidence: evidence && { ...evidence, imbalances: evidence.imbalances.map((r) => ({ ...r, time: inIndia(r.time) })), absorption: evidence.absorption.map((a) => ({ ...a, time: inIndia(a.time) })) },
      note,
    };
  }

  /** Transparent coverage report from the bridge, showing why any instrument is excluded. */
  async coverage(params: { type?: string; underlying?: string; state?: string; q?: string; limit?: number; offset?: number }) {
    return this.read502('coverage', params, 'The footprint coverage cannot be loaded right now.');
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
      const now = await this.ask<Omit<FootprintStatus, 'instruments'> & Partial<Pick<FootprintStatus, 'instruments'>>>('status?list=0');
      // The long list is asked for only when it is another one. A bridge before this version sends it every time.
      const same = this.known !== null && now.version !== undefined && this.known.version === now.version;
      const instruments = now.instruments ?? (same ? this.known!.instruments : (await this.ask<FootprintStatus>('status')).instruments);
      this.known = { ...now, instruments };
      this.off = false;
      return this.known;
    } catch (err) {
      this.off = err instanceof RecorderOff;
      if (!this.off) this.logger.warn(`footprint recorder: ${(err as Error).message}`);
      const k = this.known;
      return { source: k?.source ?? '', testData: k?.testData ?? false, now: k?.now ?? Date.now(), marketOpen: k?.marketOpen ?? false, storage: k?.storage ?? { ok: true, reason: null }, instruments: k?.instruments ?? [], feed: { state: 'unreachable', since: null, reason: null } };
    }
  }

  /** `fine`: answers beside 200 that carry a body to read. */
  private async ask<T>(path: string, method: 'GET' | 'POST' = 'GET', fine: readonly number[] = []): Promise<T> {
    const base = (process.env.FOOTPRINT_FEED_URL || process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
    const res = await fetch(`${base}/footprint/${path}`, { method, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'x-startova-caller': 'api-footprint' } });
    if (res.status === 503) throw new RecorderOff('the recorder is off');
    if (!res.ok && !fine.includes(res.status)) throw new Error(`answered ${res.status}`);
    return (await res.json()) as T;
  }
}
