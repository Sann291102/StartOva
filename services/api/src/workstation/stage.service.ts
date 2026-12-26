import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { rankedUniverse, type MarketIntelDisabled, type MarketIntelUnavailable } from './market-intel';
import { MarketIntelService, marketDisplayEnabled } from './market-intel.service';
import { buildStage, readBars, sessionBars, type StageBar, type StageOk, type StageRecord, type StageRow } from './stage';
import { SectorMapService } from './sector-map.service';
import { stageBlocks, type StageStockBlocks } from './stage-blocks';
import type { Candle } from './structure-engine';
import { structureScanEnabled, type SnapshotRow } from './structure-view';

/** How long one read of the store is shared between callers. Per process and safe to lose. */
const ROWS_TTL_MS = 3_000;
/** Order blocks change with a closed candle, not with a price. */
const BLOCKS_TTL_MS = 10_000;

export type StageCandles =
  | { status: 'ok'; stocks: { symbol: string; session: string; lastClosedAt: string; bars: StageBar[] }[] }
  | MarketIntelDisabled;

export type StageBlocks = { status: 'ok'; stocks: StageStockBlocks[] } | MarketIntelDisabled;

interface StoreRead {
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
  private blocksCache: { at: number; answer: Promise<StageStockBlocks[]> } | null = null;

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

  /** The order block of every stock on both sides, once for everybody. Same display gate as every market route. */
  async blocks(): Promise<StageBlocks> {
    if (!marketDisplayEnabled()) return (await this.market.intel()) as MarketIntelDisabled;
    if (!this.blocksCache || Date.now() - this.blocksCache.at >= BLOCKS_TTL_MS) {
      const answer = this.readBlocks();
      this.blocksCache = { at: Date.now(), answer };
      // A failed read is not kept: the next caller asks again.
      answer.catch(() => { if (this.blocksCache?.answer === answer) this.blocksCache = null; });
    }
    return { status: 'ok', stocks: await this.blocksCache.answer };
  }

  private async readBlocks(): Promise<StageStockBlocks[]> {
    const snaps = await this.prisma.structureSnapshot.findMany({ select: { symbol: true, ruleVersion: true, lastClosedAt: true, scannedAt: true, evidence: true } });
    return stageBlocks(snaps);
  }

  /**
   * Both tables hold one row per symbol. The run log adds its newest row, and
   * the evidence records the newest entry per stock and side: two index reads
   * for each stock, so the cost does not grow with the history.
   * One read however many screens ask at once.
   */
  private async read(): Promise<StoreRead> {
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
