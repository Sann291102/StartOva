import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { sentinelCustomerRetired } from '../sentinel/sentinel-retired';
import {
  OPS_CARRY_OVER_READ_LIMIT,
  OPS_RECENT_RUNS,
  summariseCarryOver,
  summariseRuns,
  type CarryOverPreview,
  type RunSummary,
} from './intelligence-ops';
import { LiveEventsService } from './live-events.service';
import { marketDisplayEnabled } from './market-intel.service';
import { planCarryOver } from './sentinel-carry-over';
import { structureScanEnabled } from './structure-view';

export interface IntelligenceOps {
  generatedAt: string;
  switches: { structureScan: boolean; marketDisplay: boolean; customerSentinel: 'retired' | 'on' };
  scan: { symbols: number; newestScanAt: string | null; oldestScanAt: string | null };
  runs: RunSummary;
  livePush: { subscribersThisReplica: number; note: string };
  pins: { total: number; customers: number };
  sentinelRetirement: {
    note: string;
    legacyRows: { watchSessions: number; journalEntries: number; userStrategies: number; watchObservationsApprox: number };
    lastWatchObservationAt: string | null;
    carryOver: CarryOverPreview;
  };
}

const RUN_SELECT = {
  runId: true,
  trigger: true,
  status: true,
  marketOpen: true,
  candleAt: true,
  stage: true,
  outcome: true,
  decisions: true,
  startedAt: true,
  finishedAt: true,
} satisfies Prisma.IntelligenceRunSelect;

/**
 * PR E: one read-only view for the owner and admins of how StartOva
 * Intelligence is running, and what is left of the retired customer Sentinel
 * workspace. Admin only (the controller's AdminAccessGuard). It writes
 * nothing, returns counts and run timings, and never a customer's id, email,
 * symbols or levels.
 */
@Injectable()
export class IntelligenceOpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: LiveEventsService,
  ) {}

  async overview(now: Date = new Date()): Promise<IntelligenceOps> {
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const [scanAgg, day, recent, lastOk, pinTotal, pinCustomers, watchSessions, journalEntries, userStrategies, obsApprox, lastObs, carryOver] =
      await Promise.all([
        this.prisma.structureSnapshot.aggregate({ _count: { _all: true }, _max: { scannedAt: true }, _min: { scannedAt: true } }),
        // Bounded by the scan's own cadence (one pass per 5-minute candle, plus closed-market passes) and pruned by its retention.
        this.prisma.intelligenceRun.findMany({ where: { startedAt: { gte: since } }, select: RUN_SELECT, take: 2_000 }),
        this.prisma.intelligenceRun.findMany({ orderBy: { startedAt: 'desc' }, take: OPS_RECENT_RUNS, select: RUN_SELECT }),
        this.prisma.intelligenceRun.findFirst({ where: { status: 'ok' }, orderBy: { startedAt: 'desc' }, select: RUN_SELECT }),
        this.prisma.intelligencePin.count(),
        this.prisma
          .$queryRaw<{ n: number }[]>(Prisma.sql`SELECT COUNT(DISTINCT "userId")::int AS n FROM "IntelligencePin"`)
          .then((rows) => Number(rows[0]?.n ?? 0)),
        this.prisma.watchSession.count(),
        this.prisma.journalEntry.count(),
        this.prisma.userStrategy.count(),
        // WatchObservation is the one large legacy table: the planner's estimate, not a full count.
        this.prisma
          .$queryRaw<{ n: number }[]>(Prisma.sql`SELECT GREATEST(reltuples, 0)::float8 AS n FROM pg_class WHERE relname = 'WatchObservation'`)
          .then((rows) => Math.round(rows[0]?.n ?? 0)),
        this.prisma.watchObservation.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
        this.carryOverPreview(),
      ]);

    return {
      generatedAt: now.toISOString(),
      switches: {
        structureScan: structureScanEnabled(),
        marketDisplay: marketDisplayEnabled(),
        customerSentinel: sentinelCustomerRetired() ? 'retired' : 'on',
      },
      scan: {
        symbols: scanAgg._count._all,
        newestScanAt: scanAgg._max.scannedAt?.toISOString() ?? null,
        oldestScanAt: scanAgg._min.scannedAt?.toISOString() ?? null,
      },
      runs: summariseRuns(day, recent, lastOk, now),
      livePush: {
        subscribersThisReplica: this.live.size,
        note: 'Open live-push streams on the API copy that answered this request. Each API copy serves its own streams.',
      },
      pins: { total: pinTotal, customers: pinCustomers },
      sentinelRetirement: {
        note: 'Read only. The retired workspace rows are counted, never changed.',
        legacyRows: { watchSessions, journalEntries, userStrategies, watchObservationsApprox: obsApprox },
        lastWatchObservationAt: lastObs?.createdAt.toISOString() ?? null,
        carryOver,
      },
    };
  }

  /** The same plan `scripts/sentinel-carry-over.ts` prints, as counts. Reads only. */
  private async carryOverPreview(): Promise<CarryOverPreview> {
    const watches = await this.prisma.watchSession.findMany({
      orderBy: { createdAt: 'desc' },
      take: OPS_CARRY_OVER_READ_LIMIT + 1,
      select: { userId: true, symbol: true, createdAt: true },
    });
    const truncated = watches.length > OPS_CARRY_OVER_READ_LIMIT;
    const rows = truncated ? watches.slice(0, OPS_CARRY_OVER_READ_LIMIT) : watches;
    const users = Array.from(new Set(rows.map((w) => w.userId)));
    const symbols = Array.from(new Set(rows.map((w) => w.symbol.trim().toUpperCase())));
    const [snapshots, pins] = await Promise.all([
      symbols.length
        ? this.prisma.structureSnapshot.findMany({ where: { symbol: { in: symbols } }, select: { symbol: true } })
        : Promise.resolve([]),
      users.length
        ? this.prisma.intelligencePin.findMany({ where: { userId: { in: users } }, select: { userId: true, symbol: true } })
        : Promise.resolve([]),
    ]);
    const existing = new Map<string, Set<string>>();
    for (const p of pins) {
      const set = existing.get(p.userId) ?? new Set<string>();
      set.add(p.symbol);
      existing.set(p.userId, set);
    }
    const plan = planCarryOver(rows, new Set(snapshots.map((s) => s.symbol)), existing);
    return summariseCarryOver(plan, rows.length, truncated);
  }
}
