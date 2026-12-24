import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { AiQuotaExceededException } from './ai-quota.exception';
import {
  AI_REQUESTS_CAPABILITY,
  AI_REQUESTS_METRIC,
  AI_TOKENS_CAPABILITY,
  AI_TOKENS_METRIC,
  istDayKey,
  maxTokensPerRequest,
  nextIstMidnight,
  quotaEnforced,
  resolveLimits,
} from './ai-usage.limits';

/** Which customer route spent the allowance (for logs; the allowance is shared). */
const AI_PLANS_METRIC = 'assistant_plans';
const AI_PLANS_PER_DAY = 100;

export type AiSurface = 'tara' | 'research_analysis' | 'sentinel_explain' | 'sentinel_brain_search';

/**
 * One reserved request. `settle()` it exactly once when the work ends: with the
 * tokens the model reported, and whether a model call actually completed.
 */
export interface AiReservation {
  readonly userId: string;
  readonly surface: AiSurface;
  /** The IST day the request was counted on; a release decrements this day. */
  readonly periodKey: string;
  /** Tokens this request may spend: the per-request cap, or less near the daily limit. */
  readonly tokenBudget: number;
  /** True for admins and when enforcement is off: counted, never refused. */
  readonly exempt: boolean;
  settled: boolean;
}

export interface AiUsageSnapshot {
  enforced: boolean;
  exempt: boolean;
  period: 'day';
  timeZone: 'Asia/Kolkata';
  resetsAt: string;
  requests: { used: number; limit: number; remaining: number };
  tokens: { used: number; limit: number; remaining: number };
  maxTokensPerRequest: number;
}

/**
 * The one per-user AI allowance (owner decisions D4 to D7, 2026-12-22).
 *
 * - **Reserve before the model runs.** `reserve()` counts the request with a
 *   single conditional upsert, so two concurrent requests cannot both take the
 *   last one. It refuses with 429 `ai_quota_exhausted` when the day's requests
 *   or tokens are spent.
 * - **Settle after.** `settle()` adds the tokens the provider reported. A
 *   request that never reached a model (a deterministic answer, no provider,
 *   a provider error before any completion) is released, so only real model
 *   calls count. One user turn is one request however many tool rounds it
 *   takes.
 * - **Admins are exempt but counted** (D7), and so is everyone while
 *   `AI_QUOTA_ENFORCED` is off.
 *
 * Tokens are checked before a request starts, so a request that begins under
 * the token limit may finish above it by at most its own budget
 * (`AI_MAX_TOKENS_PER_REQUEST`, capped further to what is left of the day).
 *
 * State lives in Postgres (`UsageCounter`), so every API replica shares it.
 */
@Injectable()
export class AiUsageService {
  private readonly log = new Logger(AiUsageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async limitsFor(userId: string): Promise<{ requests: number; tokens: number }> {
    const [planGrants, freeGrants] = await Promise.all([
      this.entitlements.liveGrants(userId),
      this.prisma.planGrant.findMany({
        where: { plan: { code: 'free' }, capability: { in: [AI_REQUESTS_CAPABILITY, AI_TOKENS_CAPABILITY] } },
        select: { capability: true, quotaLimit: true },
      }),
    ]);
    return resolveLimits(planGrants, freeGrants);
  }

  async usage(userId: string, now: Date = new Date()): Promise<AiUsageSnapshot> {
    const periodKey = istDayKey(now);
    const [limits, exempt, requestsUsed, tokensUsed] = await Promise.all([
      this.limitsFor(userId),
      this.isAdmin(userId),
      this.read(userId, AI_REQUESTS_METRIC, periodKey),
      this.read(userId, AI_TOKENS_METRIC, periodKey),
    ]);
    return {
      enforced: quotaEnforced(),
      exempt,
      period: 'day',
      timeZone: 'Asia/Kolkata',
      resetsAt: nextIstMidnight(now).toISOString(),
      requests: { used: requestsUsed, limit: limits.requests, remaining: Math.max(0, limits.requests - requestsUsed) },
      tokens: { used: tokensUsed, limit: limits.tokens, remaining: Math.max(0, limits.tokens - tokensUsed) },
      maxTokensPerRequest: maxTokensPerRequest(),
    };
  }

  /** Count one request, or throw `AiQuotaExceededException` (429). */
  async reserve(userId: string, surface: AiSurface, now: Date = new Date()): Promise<AiReservation> {
    const periodKey = istDayKey(now);
    const resetsAt = nextIstMidnight(now).toISOString();
    const [limits, admin] = await Promise.all([this.limitsFor(userId), this.isAdmin(userId)]);
    const exempt = admin || !quotaEnforced();
    const perRequest = maxTokensPerRequest();

    if (exempt) {
      await this.increment(userId, AI_REQUESTS_METRIC, periodKey, 1);
      return { userId, surface, periodKey, tokenBudget: perRequest, exempt, settled: false };
    }

    const tokensUsed = await this.read(userId, AI_TOKENS_METRIC, periodKey);
    if (tokensUsed >= limits.tokens) {
      throw new AiQuotaExceededException({ metric: 'tokens', limit: limits.tokens, used: tokensUsed, resetsAt });
    }
    const counted = limits.requests > 0 && (await this.incrementBelow(userId, AI_REQUESTS_METRIC, periodKey, limits.requests));
    if (!counted) {
      const used = await this.read(userId, AI_REQUESTS_METRIC, periodKey);
      throw new AiQuotaExceededException({ metric: 'requests', limit: limits.requests, used, resetsAt });
    }
    const tokenBudget = Math.max(1, Math.min(perRequest, limits.tokens - tokensUsed));
    return { userId, surface, periodKey, tokenBudget, exempt, settled: false };
  }

  /**
   * Record what a reserved request spent. Never throws: a counting failure
   * must not take away an answer the customer already has.
   */
  async settle(reservation: AiReservation, outcome: { tokens: number; modelCalled: boolean }): Promise<void> {
    if (reservation.settled) return;
    reservation.settled = true;
    try {
      if (!outcome.modelCalled) {
        await this.prisma.$executeRaw`
          UPDATE "UsageCounter" SET "used" = GREATEST("used" - 1, 0), "updatedAt" = NOW()
          WHERE "userId" = ${reservation.userId} AND "metric" = ${AI_REQUESTS_METRIC} AND "periodKey" = ${reservation.periodKey}`;
      }
      const tokens = Math.max(0, Math.round(outcome.tokens));
      if (tokens > 0) await this.increment(reservation.userId, AI_TOKENS_METRIC, reservation.periodKey, tokens);
    } catch (err) {
      this.log.error(
        `could not settle AI usage for ${reservation.surface}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * One request to the planner that opens pages. It is no question to Tara, so it takes nothing from the daily
   * allowance; but it does ask a model, so it has a ceiling of its own.
   */
  async countPlan(userId: string, now: Date = new Date()): Promise<void> {
    if (!(await this.incrementBelow(userId, AI_PLANS_METRIC, istDayKey(now), AI_PLANS_PER_DAY))) {
      throw new HttpException('That was a lot for one day. Tara opens pages for you again tomorrow.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  // ------------------------------------------------------------- internals

  private async isAdmin(userId: string): Promise<boolean> {
    // Read from the user row, not the token: a revoked admin is not exempt.
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } });
    return Boolean(user?.isAdmin);
  }

  private async read(userId: string, metric: string, periodKey: string): Promise<number> {
    const row = await this.prisma.usageCounter.findUnique({
      where: { userId_metric_periodKey: { userId, metric, periodKey } },
      select: { used: true },
    });
    return row?.used ?? 0;
  }

  private async increment(userId: string, metric: string, periodKey: string, amount: number): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO "UsageCounter" ("id", "userId", "metric", "periodKey", "used", "updatedAt")
      VALUES (gen_random_uuid()::text, ${userId}, ${metric}, ${periodKey}, ${amount}, NOW())
      ON CONFLICT ("userId", "metric", "periodKey")
      DO UPDATE SET "used" = "UsageCounter"."used" + ${amount}, "updatedAt" = NOW()`;
  }

  /** Add one if, and only if, the counter is below `limit`. One statement, so it is race-free. */
  private async incrementBelow(userId: string, metric: string, periodKey: string, limit: number): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ used: number }>>`
      INSERT INTO "UsageCounter" ("id", "userId", "metric", "periodKey", "used", "updatedAt")
      VALUES (gen_random_uuid()::text, ${userId}, ${metric}, ${periodKey}, 1, NOW())
      ON CONFLICT ("userId", "metric", "periodKey")
      DO UPDATE SET "used" = "UsageCounter"."used" + 1, "updatedAt" = NOW()
      WHERE "UsageCounter"."used" < ${limit}
      RETURNING "used"`;
    return rows.length > 0;
  }
}
