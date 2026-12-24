import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { istDayKey, nextIstMidnight } from '../ai-usage/ai-usage.limits';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The daily number of backtest runs one person may start.
 *
 * Counted in `UsageCounter` on the Indian business day, so it resets at
 * midnight IST and every API replica shares one count. The number comes from
 * the `backtest_runs` grant of the person's plan (`PlanGrant`), so an operator
 * changes it in the database.
 */
export const BACKTEST_RUNS_METRIC = 'backtest.runs';
export const BACKTEST_RUNS_CAPABILITY = 'backtest_runs';

/** Used only when even the `free` plan has no `backtest_runs` grant. */
export const FREE_BACKTEST_RUNS = 5;

/** The best limit any live plan gives; then the free plan's; then the default. */
export function dailyRunLimit(
  planGrants: Array<{ capability: string; quotaLimit: number | null }>,
  freeLimit: number | null | undefined,
): number {
  const mine = planGrants
    .filter((g) => g.capability === BACKTEST_RUNS_CAPABILITY && g.quotaLimit != null && g.quotaLimit >= 0)
    .map((g) => g.quotaLimit as number);
  return mine.length ? Math.max(...mine) : (freeLimit ?? FREE_BACKTEST_RUNS);
}

/** 429 with a `code`, so a screen can tell it from the per-minute throttle. */
export class BacktestRunsExhaustedException extends HttpException {
  constructor(limit: number, resetsAt: string) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: 'backtest_runs_exhausted',
        message: `You have used today's ${limit} backtest runs. They reset at midnight India time.`,
        limit,
        resetsAt,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

@Injectable()
export class BacktestAllowance {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async limitFor(userId: string): Promise<number> {
    const [mine, free] = await Promise.all([
      this.entitlements.liveGrants(userId),
      this.prisma.planGrant.findFirst({
        where: { plan: { code: 'free' }, capability: BACKTEST_RUNS_CAPABILITY },
        select: { quotaLimit: true },
      }),
    ]);
    return dailyRunLimit(mine, free?.quotaLimit);
  }

  /** What the screen shows before someone presses Run. */
  async usage(userId: string, now: Date = new Date()) {
    const [limit, row] = await Promise.all([
      this.limitFor(userId),
      this.prisma.usageCounter.findUnique({
        where: {
          userId_metric_periodKey: { userId, metric: BACKTEST_RUNS_METRIC, periodKey: istDayKey(now) },
        },
        select: { used: true },
      }),
    ]);
    const used = row?.used ?? 0;
    return { limit, used, remaining: Math.max(0, limit - used), resetsAt: nextIstMidnight(now).toISOString() };
  }

  /**
   * Count one run, or throw 429. One conditional statement, and inside the
   * caller's transaction: a run that is not saved is not counted.
   */
  async take(tx: Prisma.TransactionClient, userId: string, limit: number, now: Date): Promise<void> {
    const rows =
      limit <= 0
        ? []
        : await tx.$queryRaw<Array<{ used: number }>>`
            INSERT INTO "UsageCounter" ("id", "userId", "metric", "periodKey", "used", "updatedAt")
            VALUES (gen_random_uuid()::text, ${userId}, ${BACKTEST_RUNS_METRIC}, ${istDayKey(now)}, 1, NOW())
            ON CONFLICT ("userId", "metric", "periodKey")
            DO UPDATE SET "used" = "UsageCounter"."used" + 1, "updatedAt" = NOW()
            WHERE "UsageCounter"."used" < ${limit}
            RETURNING "used"`;
    if (!rows.length) throw new BacktestRunsExhaustedException(limit, nextIstMidnight(now).toISOString());
  }

  /** Give back a run that never did any work, on the day it was counted. */
  async giveBack(tx: Prisma.TransactionClient, userId: string, countedAt: Date): Promise<void> {
    await tx.$executeRaw`
      UPDATE "UsageCounter" SET "used" = GREATEST("used" - 1, 0), "updatedAt" = NOW()
      WHERE "userId" = ${userId} AND "metric" = ${BACKTEST_RUNS_METRIC} AND "periodKey" = ${istDayKey(countedAt)}`;
  }
}
