/**
 * AI usage limits: the pure parts (owner decisions 2026-12-22, D4 to D7).
 *
 * One user-level allowance covers every route that makes a real language-model
 * call for a customer: Tara (`/ai/ask`, `/ai/chat`), Research AI analysis and
 * the old Sentinel AI routes. It is counted per Indian business day
 * (Asia/Kolkata, UTC+05:30, no daylight saving), so it resets at midnight IST
 * whatever the server's own time zone.
 *
 * Limits come from `PlanGrant` rows, so an operator changes them in the
 * database, not in code:
 *   - capability `ai_assistant`, metric `ai.requests`: questions per day
 *   - capability `ai_tokens`,    metric `ai.tokens`:   tokens per day
 * A customer with no plan granting them gets the `free` plan's grants. The
 * numbers below are used only when even the `free` plan has none.
 */

export const AI_REQUESTS_METRIC = 'ai.requests';
export const AI_TOKENS_METRIC = 'ai.tokens';
export const AI_REQUESTS_CAPABILITY = 'ai_assistant';
export const AI_TOKENS_CAPABILITY = 'ai_tokens';

/** Owner decision D4: Free is 5 requests and 40,000 tokens a day. */
export const FREE_DEFAULT_LIMITS = { requests: 5, tokens: 40_000 } as const;

/** Default cap on the tokens one request may spend (owner: 40,000). */
export const DEFAULT_MAX_TOKENS_PER_REQUEST = 40_000;

const IST_OFFSET_MS = 330 * 60_000;

/** `YYYY-MM-DD` of the Indian business day that `now` falls in. */
export function istDayKey(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant the next IST day starts (midnight Asia/Kolkata), as a UTC Date. */
export function nextIstMidnight(now: Date): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const startOfNextIstDay = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1);
  return new Date(startOfNextIstDay - IST_OFFSET_MS);
}

/** Metrics counted on the IST day rather than the UTC day. */
export function isIstMetric(metric: string): boolean {
  return metric === AI_REQUESTS_METRIC || metric === AI_TOKENS_METRIC;
}

/**
 * `AI_QUOTA_ENFORCED`: on unless explicitly switched off. Off still counts
 * every request and token (so cost stays visible); it only stops refusing.
 */
export function quotaEnforced(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.AI_QUOTA_ENFORCED ?? '').trim().toLowerCase();
  return !(v === 'false' || v === 'off' || v === '0' || v === 'no');
}

/** `AI_MAX_TOKENS_PER_REQUEST`, a positive integer; anything else is the default. */
export function maxTokensPerRequest(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.AI_MAX_TOKENS_PER_REQUEST);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_TOKENS_PER_REQUEST;
}

export interface GrantLike {
  capability: string;
  quotaLimit: number | null;
}

/**
 * Resolve a customer's daily limits from the grants of their live plans.
 *
 * The highest limit any live plan grants wins, because a customer holding two
 * plans should never get less than the better one gives. With no plan granting
 * a limit, the `free` plan's grants apply, then the built-in Free defaults.
 */
export function resolveLimits(
  planGrants: GrantLike[],
  freeGrants: GrantLike[],
): { requests: number; tokens: number } {
  const best = (grants: GrantLike[], capability: string): number | null => {
    const values = grants
      .filter((g) => g.capability === capability && g.quotaLimit != null && g.quotaLimit >= 0)
      .map((g) => g.quotaLimit as number);
    return values.length ? Math.max(...values) : null;
  };
  return {
    requests:
      best(planGrants, AI_REQUESTS_CAPABILITY) ?? best(freeGrants, AI_REQUESTS_CAPABILITY) ?? FREE_DEFAULT_LIMITS.requests,
    tokens: best(planGrants, AI_TOKENS_CAPABILITY) ?? best(freeGrants, AI_TOKENS_CAPABILITY) ?? FREE_DEFAULT_LIMITS.tokens,
  };
}
