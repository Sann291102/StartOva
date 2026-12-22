import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { rankedUniverse, type MarketIntelDisabled, type MarketIntelUnavailable } from './market-intel';
import { MarketIntelService, marketDisplayEnabled } from './market-intel.service';
import { buildStage, readBars, sessionBars, type StageBar, type StageOk, type StageRow } from './stage';
import type { Candle } from './structure-engine';
import { structureScanEnabled, type SnapshotRow } from './structure-view';

/** How long one read of the store is shared between callers. Per process and safe to lose. */
const ROWS_TTL_MS = 3_000;

export type StageCandles =
  | { status: 'ok'; stocks: { symbol: string; session: string; lastClosedAt: string; bars: StageBar[] }[] }
  | MarketIntelDisabled;

/**
 * Store and read side of the market stage. Written only by the leader's
 * structure scan, from candles it has already fetched, so the stage costs no
 * extra Dhan call. Read by GET /workstation/stage; market-wide, no user data.
 */
@Injectable()
export class StageService {
  private readonly logger = new Logger(StageService.name);
  private cache: { at: number; rows: StageRow[]; snaps: SnapshotRow[] } | null = null;
  private inflight: Promise<{ rows: StageRow[]; snaps: SnapshotRow[] }> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly market: MarketIntelService,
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
    const { rows, snaps } = await this.read();
    return buildStage(intel, rankedUniverse(feed), rows, snaps, { scanOn: structureScanEnabled(), now: now.getTime() });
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

  /** Both tables hold one row per symbol. One read however many screens ask at once. */
  private async read(): Promise<{ rows: StageRow[]; snaps: SnapshotRow[] }> {
    if (this.cache && Date.now() - this.cache.at < ROWS_TTL_MS) return this.cache;
    this.inflight ??= (async () => {
      try {
        // Without its history the stage still shows live positions, each stock saying why its path is missing.
        const none = (what: string) => (err: Error) => {
          this.logger.warn(`stage: ${what} unreadable (${err.message.split('\n').pop()})`);
          return [];
        };
        const [rows, snaps] = await Promise.all([
          this.prisma.stageSession.findMany().catch(none('session store')),
          this.prisma.structureSnapshot
            .findMany({ select: { symbol: true, ruleVersion: true, lastClosedAt: true, scannedAt: true, evidence: true } })
            .catch(none('structure store')),
        ]);
        this.cache = { at: Date.now(), rows, snaps };
        return this.cache;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }
}
