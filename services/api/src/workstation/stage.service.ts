import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { rankedUniverse, type MarketIntelDisabled, type MarketIntelUnavailable } from './market-intel';
import { MarketIntelService, marketDisplayEnabled } from './market-intel.service';
import { baselineOf } from './motion';
import { buildStage, readBars, sessionBars, type StageBar, type StageOk, type StageRecord, type StageRow } from './stage';
import { SectorMapService } from './sector-map.service';
import type { Candle } from './structure-engine';
import { structureScanEnabled, type SnapshotRow } from './structure-view';

/** How long one read of the store is shared between callers. Per process and safe to lose. */
const ROWS_TTL_MS = 3_000;

export type StageCandles =
  | { status: 'ok'; stocks: { symbol: string; session: string; lastClosedAt: string; bars: StageBar[] }[] }
  | MarketIntelDisabled;

export interface StoreRead {
  rows: StageRow[];
  snaps: SnapshotRow[];
  records: StageRecord[];
  /** The newest finished pass stopped on an expired market-data login. */
  paused: boolean;
}

/**
 * Store and read side of the market stage. Written only by the leader's
 * structure scan, from candles it has already fetched, so the stage costs no
 * extra Dhan call. Read by GET /workstation/stage; market-wide, no user data.
 */
@Injectable()
export class StageService {
  private readonly logger = new Logger(StageService.name);
  private cache: (StoreRead & { at: number }) | null = null;
  private inflight: Promise<StoreRead> | null = null;
  /** The session each stock's baseline was written for by this process, so that it is written once a day. */
  private readonly based = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly market: MarketIntelService,
    private readonly sectors: SectorMapService,
  ) {}

  /** Keep a symbol's newest session. A database without the migration still scans; the stage then has no history. */
  async store(symbol: string, candles: readonly Candle[], now: number): Promise<void> {
    const s = sessionBars(candles, now);
    if (!s) return;
    const data = { session: s.session, lastClosedAt: new Date(s.lastClosedAt), scannedAt: new Date(now), bars: s.bars as unknown as Prisma.InputJsonValue };
    try {
      await this.prisma.stageSession.upsert({ where: { symbol }, create: { symbol, ...data }, update: data });
    } catch (err) {
      this.logger.warn(`stage session not stored for ${symbol}: ${(err as Error).message.split('\n').pop()}`);
    }
    await this.storeBaseline(symbol, candles, s.session, now);
  }

  /** The day before and the usual volumes, once a session. Without the table the stage goes on; only the pictures that need them say so. */
  private async storeBaseline(symbol: string, candles: readonly Candle[], session: string, now: number): Promise<void> {
    if (this.based.get(symbol) === session) return;
    const b = baselineOf(candles, session, now);
    if (!b) return;
    const data = { session: b.session, day: b.day, high: b.high, low: b.low, close: b.close, usual: b.usual as unknown as Prisma.InputJsonValue, sessions: b.sessions };
    try {
      await this.prisma.stageBaseline.upsert({ where: { symbol }, create: { symbol, ...data }, update: data });
      this.based.set(symbol, session);
    } catch (err) {
      this.logger.warn(`stage baseline not stored for ${symbol}: ${(err as Error).message.split('\n').pop()}`);
    }
  }

  async stage(now: Date = new Date()): Promise<StageOk | MarketIntelUnavailable | MarketIntelDisabled> {
    const { intel, feed } = await this.market.compute(now);
    if (intel.status !== 'ok' || !feed) return intel as MarketIntelUnavailable | MarketIntelDisabled;
    const [{ rows, snaps, records, paused }, sectorOf] = await Promise.all([this.read(), this.sectors.sectorOf()]);
    return buildStage(intel, rankedUniverse(feed), rows, snaps, { scanOn: structureScanEnabled(), paused, now: now.getTime(), sectorOf, records });
  }

  /** Bars for a few symbols; one with nothing stored is simply absent. Same display gate as every market route. */
  async candles(symbols: readonly string[]): Promise<StageCandles> {
    if (!marketDisplayEnabled()) return (await this.market.intel()) as MarketIntelDisabled;
    const rows = await this.prisma.stageSession.findMany({ where: { symbol: { in: [...new Set(symbols)] } }, orderBy: { symbol: 'asc' } });
    return {
      status: 'ok',
      stocks: rows.flatMap((r) => {
        const bars = readBars(r.bars);
        return bars ? [{ symbol: r.symbol, session: r.session, lastClosedAt: r.lastClosedAt.toISOString(), bars }] : [];
      }),
    };
  }

  /**
   * Both tables hold one row per symbol. The run log adds its newest row, and
   * the evidence records the newest entry per stock and side: two index reads
   * for each stock, so the cost does not grow with the history.
   * One read however many screens ask at once.
   */
  async read(): Promise<StoreRead> {
    if (this.cache && Date.now() - this.cache.at < ROWS_TTL_MS) return this.cache;
    this.inflight ??= (async () => {
      try {
        // Without its history the stage still shows live positions, each stock saying why its path is missing.
        const none = (what: string) => (err: Error) => {
          this.logger.warn(`stage: ${what} unreadable (${err.message.split('\n').pop()})`);
          return [];
        };
        const [rows, snaps, records, runs] = await Promise.all([
          this.prisma.stageSession.findMany().catch(none('session store')),
          this.prisma.structureSnapshot
            .findMany({ select: { symbol: true, ruleVersion: true, lastClosedAt: true, scannedAt: true, evidence: true } })
            .catch(none('structure store')),
          this.prisma.$queryRaw<StageRecord[]>`
            SELECT s."symbol", d.side, r.state, r.checks, r."candleAt"
            FROM "StructureSnapshot" s
            CROSS JOIN (VALUES ('bull'), ('bear')) AS d(side)
            CROSS JOIN LATERAL (
              SELECT state, checks, "candleAt" FROM "DecisionRecord"
              WHERE symbol = s.symbol AND side = d.side
              ORDER BY "createdAt" DESC, seq DESC LIMIT 1
            ) r`.catch(none('evidence records')),
          this.prisma.intelligenceRun
            .findMany({ where: { status: { not: 'running' } }, orderBy: { startedAt: 'desc' }, take: 1, select: { status: true } })
            .catch(none('run log')),
        ]);
        this.cache = { at: Date.now(), rows, snaps, records, paused: runs[0]?.status === 'credential' };
        return this.cache;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }
}
