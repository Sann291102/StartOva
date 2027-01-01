/**
 * Trading rules a person sets once. Pure logic: what holds today, and when a
 * change starts.
 *
 * A stricter rule starts at once. A looser one starts on the next trading day,
 * so that a bad hour cannot move it. Each rule is judged by itself: fewer trades
 * and a larger loss in one change means fewer trades now, the larger loss later.
 * The profit target is a note and not a limit, so it always changes at once. Of
 * the pause after a losing trade, the longer one is the stricter.
 */
export interface TradingRules {
  maxMinutes: number;
  maxTrades: number;
  maxLoss: number;
  targetProfit: number | null;
  /** Minutes without a new position after a losing trade; 0 is no pause. */
  pauseMinutes: number;
}

/** What is stored: the rules that hold, and a looser set that waits for its day. */
export interface StoredRules {
  now: TradingRules;
  next: { from: string; maxMinutes: number; maxTrades: number; maxLoss: number; pauseMinutes: number } | null;
}

const LIMITS = ['maxMinutes', 'maxTrades', 'maxLoss'] as const;

/** The stored rules as they are on `day` ('YYYY-MM-DD'): a set whose day has come is the set that holds. */
export function rulesOn(stored: StoredRules, day: string): StoredRules {
  if (!stored.next || stored.next.from > day) return stored;
  const { from: _from, ...limits } = stored.next;
  return { now: { ...stored.now, ...limits }, next: null };
}

/**
 * A change made on a day that is under way. `inForce` is what limits the person
 * at this moment: the rules, or the limits of a day that was opened before there
 * were rules.
 */
export function changeRules(inForce: TradingRules, wanted: TradingRules, nextTradingDay: string): StoredRules {
  const now = { ...wanted };
  for (const limit of LIMITS) now[limit] = Math.min(inForce[limit], wanted[limit]);
  now.pauseMinutes = Math.max(inForce.pauseMinutes, wanted.pauseMinutes);
  const waits = LIMITS.some((limit) => wanted[limit] > now[limit]) || wanted.pauseMinutes < now.pauseMinutes;
  const { maxMinutes, maxTrades, maxLoss, pauseMinutes } = wanted;
  return { now, next: waits ? { from: nextTradingDay, maxMinutes, maxTrades, maxLoss, pauseMinutes } : null };
}
