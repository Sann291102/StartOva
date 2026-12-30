import { Injectable, Logger } from '@nestjs/common';
import { finishedDay } from '../daily-history/daily-history.service';
import { PrismaService } from '../prisma/prisma.service';
import { rankedUniverse, type MarketIntelDisabled, type MarketIntelUnavailable } from './market-intel';
import { MarketIntelService, marketDisplayEnabled } from './market-intel.service';
import { CALM_DAYS, buildMotion, type CalmAnswer, type CalmStock, type MotionOk } from './motion';
import { SectorMapService } from './sector-map.service';
import { StageService, type StoreRead } from './stage.service';
import { structureScanEnabled } from './structure-view';

/** The daily candles change once an evening. Per process and safe to lose. */
const CALM_TTL_MS = 10 * 60_000;
/** The headline indices are stored with the stocks; this list is about stocks. */
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];

/** Its own copy of the name of the switch: this folder reads what the daily job stored and starts nothing. */
const dailyOn = (env: NodeJS.ProcessEnv = process.env) => (env.DAILY_HISTORY ?? '').trim().toLowerCase() === 'on';

/**
 * Read side of the moving pictures. It asks the bridge for nothing of its own:
 * the candles, the day before and the usual volumes were stored by the
 * structure scan, the daily candles by the daily history. One answer for all
 * callers, no user data.
 */
@Injectable()
export class MotionService {
  private readonly logger = new Logger(MotionService.name);
  /** The answer that belongs to one read of the store. */
  private ready: { of: StoreRead; key: string; answer: MotionOk } | null = null;
  private baselines: { of: StoreRead; rows: Promise<Map<string, unknown>> } | null = null;
  private calmRead: { at: number; answer: Promise<CalmAnswer> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly market: MarketIntelService,
    private readonly sectors: SectorMapService,
    private readonly stage: StageService,
  ) {}

  async motion(now: Date = new Date()): Promise<MotionOk | MarketIntelUnavailable | MarketIntelDisabled> {
    const { intel, feed } = await this.market.compute(now);
    if (intel.status !== 'ok' || !feed) return intel as MarketIntelUnavailable | MarketIntelDisabled;
    const [read, sectorOf] = await Promise.all([this.stage.read(), this.sectors.sectorOf()]);
    // The candles decide the pictures; prices between two candles reach the screen through the price feed.
    const key = [intel.session, intel.marketOpen, intel.sessionLive, intel.stale].join('|');
    if (this.ready?.of === read && this.ready.key === key) return this.ready.answer;
    const baselines = await this.baselinesOf(read);
    const index = (Array.isArray(feed.indices) ? (feed.indices as { symbol?: unknown; previousClose?: unknown; session?: unknown }[]) : []).find((q) => q?.symbol === 'NIFTY');
    // The previous close of an index quote belongs to its own session, which may be a day behind that of the stocks.
    const nifty = index?.session === intel.session && typeof index.previousClose === 'number' && index.previousClose > 0 ? { previousClose: index.previousClose } : null;
    const answer = buildMotion(intel, rankedUniverse(feed), read.rows, read.snaps, baselines, { scanOn: structureScanEnabled(), paused: read.paused, now: now.getTime(), sectorOf, nifty });
    this.ready = { of: read, key, answer };
    return answer;
  }

  /** The day before and the usual volumes. A database without the table still has the other pictures. */
  private baselinesOf(read: StoreRead): Promise<Map<string, unknown>> {
    if (this.baselines?.of !== read) {
      const rows = this.prisma.stageBaseline
        .findMany()
        .then((all) => new Map<string, unknown>(all.map((b) => [b.symbol, b])))
        .catch((err: Error) => {
          this.logger.warn(`motion: the day before is unreadable (${err.message.split('\n').pop()})`);
          return new Map<string, unknown>();
        });
      this.baselines = { of: read, rows };
    }
    return this.baselines!.rows;
  }

  async calm(now: Date = new Date()): Promise<CalmAnswer> {
    if (!marketDisplayEnabled()) return { status: 'disabled', reason: 'display_not_permitted' };
    if (this.calmRead && now.getTime() - this.calmRead.at < CALM_TTL_MS) return this.calmRead.answer;
    const answer = this.readCalm(now);
    const kept = { at: now.getTime(), answer };
    this.calmRead = kept;
    // Nothing stored yet, or a failed read: the next person asks again.
    answer.then((a) => a.status === 'ok' && a.stocks.length > 0, () => false).then((good) => { if (!good && this.calmRead === kept) this.calmRead = null; });
    return answer;
  }

  /** The database adds up; one row a stock comes back. A day needs the close before it, so 61 days give 60. Each stock is read by the index, whatever else the table holds. */
  private async readCalm(now: Date): Promise<CalmAnswer> {
    // A day that is still running is no whole day, whichever job stored its candle.
    const last = new Date(`${finishedDay(now)}T00:00:00Z`);
    const first = new Date(last.getTime() - 200 * 86_400_000);
    const [rows, sectorOf, names] = await Promise.all([
      this.prisma.$queryRaw<Array<{ symbol: string; days: number; dayPct: number; close: number; last: Date }>>`
        SELECT "symbol", count(*)::int AS days, avg((high - low) / before) * 100 AS "dayPct",
               (array_agg(close ORDER BY at DESC))[1] AS close, max(at) AS last
        FROM (
          SELECT i."symbol", c.at, c.high, c.low, c.close, lag(c.close) OVER (PARTITION BY i."symbol" ORDER BY c.at) AS before
          FROM "DailyHistoryState" s
          JOIN "Instrument" i ON i."symbol" = s."symbol"
          CROSS JOIN LATERAL (
            SELECT d."bucketStart" AS at, d."high"::float8 AS high, d."low"::float8 AS low, d."close"::float8 AS close
            FROM "Candle" d
            WHERE d."instrumentId" = i."id" AND d."timeframe" = '1d' AND d."source" = 'dhan' AND d."bucketStart" BETWEEN ${first} AND ${last}
            ORDER BY d."bucketStart" DESC LIMIT ${CALM_DAYS + 1}
          ) c
          WHERE s."bars" > 0 AND NOT (s."symbol" = ANY(${INDICES}))
        ) bars
        WHERE before > 0
        GROUP BY "symbol" ORDER BY 3, 1`,
      this.sectors.sectorOf(),
      this.market.feed().then((f) => new Map(rankedUniverse(f).quotes.map((q) => [q.symbol, q.name])), () => new Map<string, string>()),
    ]);
    const whole = rows.filter((r) => r.days >= CALM_DAYS);
    const newest = whole.reduce<Date | null>((d, r) => (!d || r.last > d ? r.last : d), null);
    return {
      status: 'ok',
      enabled: dailyOn(),
      days: CALM_DAYS,
      day: newest?.toISOString().slice(0, 10) ?? null,
      stocks: whole.map((r): CalmStock => ({ symbol: r.symbol, name: names.get(r.symbol) ?? r.symbol, sector: sectorOf.get(r.symbol) ?? null, dayPct: Math.round(r.dayPct * 100) / 100, close: r.close })),
      short: rows.filter((r) => r.days < CALM_DAYS).map(({ symbol, days }) => ({ symbol, days })),
    };
  }
}
