import type { FootprintCoverageState, FootprintInstrumentType, FootprintSegment } from './footprint';

/**
 * Subscription priority tiers within the single Dhan WebSocket connection limit
 * (5,000 instruments per connection, 100 instruments per subscription message).
 * Lower number = higher priority.
 */
export const FOOTPRINT_TIER = {
  /** Existing bridge indices, sectors, stocks, commodities required for live quotes. */
  PROTECTED_BRIDGE: 0,
  /** Current and next expiry futures for major F&O indices. */
  PINNED_INDEX_FUTURES: 1,
  /** Always-on current-expiry ATM ± N CE/PE options for major F&O indices. */
  PINNED_INDEX_OPTIONS: 2,
  /** On-demand option chain legs requested by active users (ATM ± 15). */
  ON_DEMAND_OPTIONS: 3,
  /** All other supported cash equities (NSE/BSE). */
  REMAINING_EQUITIES: 4,
} as const;

export type FootprintPriorityTier = (typeof FOOTPRINT_TIER)[keyof typeof FOOTPRINT_TIER];

export const DEFAULT_DHAN_CONNECTION_LIMIT = 5_000;
export const DEFAULT_SLOT_HEADROOM = 150;
export const DEFAULT_PINNED_OPTION_RADIUS = 5;
export const DEFAULT_PINNED_STOCK_OPTION_RADIUS = 3;
export const DEFAULT_ONDEMAND_OPTION_RADIUS = 15;

/**
 * Total WebSocket slots to keep reserved for pinned ATM ± radius CE/PE index and stock options
 * so lower-priority Tier 4 equities cannot consume them before live spot prices arrive.
 */
export function pinnedOptionSlotReservation(
  indexCount: number,
  indexRadius: number,
  stockCount = 0,
  stockRadius = DEFAULT_PINNED_STOCK_OPTION_RADIUS,
): number {
  const indexLegs = Math.max(0, indexCount) * (2 * Math.max(0, indexRadius) + 1) * 2;
  const stockLegs = Math.max(0, stockCount) * (2 * Math.max(0, stockRadius) + 1) * 2;
  return indexLegs + stockLegs;
}

export interface FootprintBudgetCandidate {
  key: string;
  exchange: FootprintSegment;
  instrumentType: FootprintInstrumentType;
  priorityTier: FootprintPriorityTier;
  /** Optional tie-breaker within the same tier (lower = higher priority). */
  rank?: number;
}

export interface FootprintExcludedEntry<T extends FootprintBudgetCandidate = FootprintBudgetCandidate> {
  item: T;
  coverageState: Extract<FootprintCoverageState, 'UNSUBSCRIBED_BUDGET'>;
  coverageReason: string;
}

export interface FootprintBudgetSummary {
  limit: number;
  headroom: number;
  usable: number;
  reservedExternal: number;
  subscribedCount: number;
  excludedCount: number;
  byTier: Record<number, { subscribed: number; excluded: number }>;
  byType: Record<string, { subscribed: number; excluded: number }>;
}

export interface FootprintBudgetAllocation<T extends FootprintBudgetCandidate> {
  subscribed: T[];
  excluded: FootprintExcludedEntry<T>[];
  summary: FootprintBudgetSummary;
}

export interface AllocateFootprintBudgetOptions {
  /** Provider hard limit per WebSocket connection. Defaults to DhanHQ v2 limit (5,000). */
  limit?: number;
  /** Slots kept free for ad-hoc bursts / reconnect safety. Defaults to 150. */
  headroom?: number;
  /** Slots already occupied on the same connection by non-footprint subscriptions (e.g. indices). */
  reservedExternal?: number;
}

/**
 * Deterministically allocates footprint instruments into the connection slot budget.
 * Never silently drops an instrument: everything that does not fit is returned in
 * `excluded` with `coverageState: 'UNSUBSCRIBED_BUDGET'` and an explicit reason.
 */
export function allocateFootprintBudget<T extends FootprintBudgetCandidate>(
  candidates: readonly T[],
  options: AllocateFootprintBudgetOptions = {},
): FootprintBudgetAllocation<T> {
  const limit = Math.max(0, options.limit ?? DEFAULT_DHAN_CONNECTION_LIMIT);
  const headroom = Math.max(0, options.headroom ?? DEFAULT_SLOT_HEADROOM);
  const reservedExternal = Math.max(0, options.reservedExternal ?? 0);
  const usable = Math.max(0, limit - headroom - reservedExternal);

  // Deduplicate by key, keeping the highest-priority (lowest tier / lowest rank) entry.
  const best = new Map<string, T>();
  for (const item of candidates) {
    const existing = best.get(item.key);
    if (!existing || comparePriority(item, existing) < 0) best.set(item.key, item);
  }

  const ordered = [...best.values()].sort(comparePriority);
  const subscribed: T[] = [];
  const excluded: FootprintExcludedEntry<T>[] = [];
  const byTier: Record<number, { subscribed: number; excluded: number }> = {};
  const byType: Record<string, { subscribed: number; excluded: number }> = {};

  const bump = (bucket: { subscribed: number; excluded: number }, ok: boolean) => {
    if (ok) bucket.subscribed += 1;
    else bucket.excluded += 1;
  };

  for (const item of ordered) {
    const tierBucket = (byTier[item.priorityTier] ??= { subscribed: 0, excluded: 0 });
    const typeBucket = (byType[item.instrumentType] ??= { subscribed: 0, excluded: 0 });
    if (subscribed.length < usable) {
      subscribed.push(item);
      bump(tierBucket, true);
      bump(typeBucket, true);
    } else {
      excluded.push({
        item,
        coverageState: 'UNSUBSCRIBED_BUDGET',
        coverageReason: `Connection budget reached (${usable} usable slots of ${limit} limit; ${headroom} headroom, ${reservedExternal} reserved). Lower priority than subscribed Tier ${item.priorityTier === 0 ? '0' : `0-${item.priorityTier}`} instruments.`,
      });
      bump(tierBucket, false);
      bump(typeBucket, false);
    }
  }

  return {
    subscribed,
    excluded,
    summary: {
      limit,
      headroom,
      usable,
      reservedExternal,
      subscribedCount: subscribed.length,
      excludedCount: excluded.length,
      byTier,
      byType,
    },
  };
}

function comparePriority(a: FootprintBudgetCandidate, b: FootprintBudgetCandidate): number {
  if (a.priorityTier !== b.priorityTier) return a.priorityTier - b.priorityTier;
  const rankA = a.rank ?? 0;
  const rankB = b.rank ?? 0;
  if (rankA !== rankB) return rankA - rankB;
  return a.key.localeCompare(b.key);
}

/**
 * Selects the ATM strike and `radius` strikes on each side (up to `2 * radius + 1` strikes total).
 * Strikes are sorted ascending; duplicates are removed.
 */
export function selectAtmStrikes(strikes: readonly number[], spot: number, radius: number): number[] {
  if (!strikes.length || radius < 0) return [];
  const unique = [...new Set(strikes)].sort((a, b) => a - b);
  let atmIndex = 0;
  let bestDist = Infinity;
  for (let i = 0; i < unique.length; i++) {
    const dist = Math.abs(unique[i]! - spot);
    if (dist < bestDist) {
      bestDist = dist;
      atmIndex = i;
    }
  }
  const from = Math.max(0, atmIndex - radius);
  const to = Math.min(unique.length, atmIndex + radius + 1);
  return unique.slice(from, to);
}

/**
 * Hysteresis check before recentering a pinned ATM option window.
 * Prevents WebSocket subscribe/unsubscribe churn from minor spot oscillation around a strike boundary.
 */
export function shouldRecenterAtm(currentCentre: number | null, newSpot: number, strikeStep: number): boolean {
  if (currentCentre === null) return true;
  if (!Number.isFinite(newSpot) || newSpot <= 0 || !Number.isFinite(strikeStep) || strikeStep <= 0) return false;
  return Math.abs(newSpot - currentCentre) >= strikeStep;
}
