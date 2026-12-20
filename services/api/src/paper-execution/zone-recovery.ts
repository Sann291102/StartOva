/**
 * Orphaned-position recovery for the zone agent (M4-B): pure decisions.
 *
 * An "orphan" is an agent order that reached the paper OMS but whose
 * follow-up writes (the intent's status, the outcome row, the managed
 * `ExecutionPosition`) did not happen: the process died between the two, or
 * the second write raised. The OMS then holds a real MIS position that no
 * manager is watching. These rules say what recovery does with one, given
 * only facts read from the database, so they are tested without one.
 *
 * Recovery never opens anything, and never attaches an order to a decision
 * by guesswork: the only order-to-decision link is the one the OMS writes in
 * the order's own transaction. Its only acts are: adopt a held position under
 * management, cancel an unfilled remainder, flatten a position it cannot
 * manage, and close a position that outlived its MIS session.
 */

/**
 * The evaluation-ledger check id each recovery act is recorded under, so the
 * paper book can show exactly what recovery did and to which trade.
 */
export const RECOVERY_CHECKS = {
  adopted: 'orphan-adopted',
  booked: 'orphan-booked',
  flattened: 'orphan-flattened',
  abandoned: 'orphan-abandoned',
  unowned: 'orphan-unowned',
  carried: 'carried-over',
} as const;

export const RECOVERY_CHECK_IDS: string[] = Object.values(RECOVERY_CHECKS);

/** Plain-language name of each recovery act, for the paper book. */
export const RECOVERY_LABELS: Record<string, string> = {
  [RECOVERY_CHECKS.adopted]: 'Filled but unmanaged: adopted under the position manager',
  [RECOVERY_CHECKS.booked]: 'Filled but unmanaged, already flat: outcome booked',
  [RECOVERY_CHECKS.flattened]: 'Filled but unmanaged, no stop to manage against: closed',
  [RECOVERY_CHECKS.abandoned]: 'Order filled nothing: decision closed as failed',
  [RECOVERY_CHECKS.unowned]: 'MIS position with no managed owner: closed',
  [RECOVERY_CHECKS.carried]: 'Open past its session (API down at square-off): squared off next session',
};

/** A decision this young may still be in flight in the pass that made it. */
export const ORPHAN_GRACE_MS = 30_000;

/** How far back recovery looks for unfinished agent orders. */
export const ORPHAN_LOOKBACK_MS = 36 * 60 * 60_000;

const WORKING = new Set(['PENDING', 'OPEN', 'TRIGGER_PENDING', 'PARTIALLY_FILLED']);

export function isWorkingOrder(status: string): boolean {
  return WORKING.has(status);
}

export interface OrphanFacts {
  /** The entry side the intent planned. */
  side: 'BUY' | 'SELL';
  orderStatus: string;
  orderQuantity: number;
  filledQuantity: number;
  /** The OMS position on that instrument and product, signed (short < 0). */
  omsQuantity: number;
  /**
   * Shares on that instrument already owned by OTHER managed positions on the
   * account (same direction). Never adopted again: they belong to another
   * decision. Defaults to 0.
   */
  managedQuantity?: number;
  /** The intent carries its planned structural stop. */
  hasStop: boolean;
  /** Time since the decision. */
  ageMs: number;
}

export type OrphanAction =
  | { kind: 'wait'; reason: string }
  | { kind: 'abandon'; cancelRemainder: boolean; reason: string }
  | { kind: 'book-closed'; cancelRemainder: boolean; reason: string }
  | { kind: 'adopt'; quantity: number; cancelRemainder: boolean; partial: boolean; reason: string }
  | { kind: 'flatten'; quantity: number; cancelRemainder: boolean; reason: string };

/**
 * What to do with one intent that has an order but no managed position.
 *
 * - Too young: wait (the entry may still be writing its position).
 * - Nothing filled: cancel any working remainder and abandon the intent.
 * - Filled, but the OMS is already flat on that side (something else closed
 *   it): book it, so the outcome reconciler records the closed trade.
 * - Filled and still held, with a planned stop: adopt the held quantity (never
 *   more than was filled) under the position manager, cancelling any
 *   unfilled remainder first, so one record never holds more than one order's
 *   fill.
 * - Filled and held but with no stop to manage against: flatten it.
 */
export function decideOrphan(f: OrphanFacts): OrphanAction {
  if (f.ageMs < ORPHAN_GRACE_MS) return { kind: 'wait', reason: 'The decision is seconds old; its own pass may still be writing.' };
  const cancelRemainder = isWorkingOrder(f.orderStatus);
  if (!(f.filledQuantity > 0)) {
    return { kind: 'abandon', cancelRemainder, reason: 'The order filled nothing; any working remainder is cancelled and the decision is closed as failed.' };
  }
  const expected = f.side === 'BUY' ? 1 : -1;
  const onBook = Math.sign(f.omsQuantity) === expected ? Math.abs(f.omsQuantity) : 0;
  const held = Math.max(0, onBook - Math.max(0, f.managedQuantity ?? 0));
  if (held === 0) {
    return { kind: 'book-closed', cancelRemainder, reason: 'The order filled but the paper position is already flat; the outcome is booked from the closing trades.' };
  }
  const quantity = Math.min(f.filledQuantity, held);
  const partial = f.filledQuantity < f.orderQuantity;
  if (!f.hasStop) {
    return { kind: 'flatten', quantity, cancelRemainder, reason: 'The position has no planned stop to manage against, so it is closed rather than held unmanaged.' };
  }
  return {
    kind: 'adopt',
    quantity,
    cancelRemainder,
    partial,
    reason: partial
      ? `Partially filled (${f.filledQuantity} of ${f.orderQuantity}): the filled ${quantity} is adopted under management and the remainder cancelled.`
      : `Filled ${f.filledQuantity}; the held ${quantity} is adopted under management with its planned stop and target.`,
  };
}

/** IST calendar day, YYYY-MM-DD. */
export function istDay(d: Date): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** An MIS position opened on an earlier IST day than `now` outlived its session. */
export function carriedPastSession(entryAt: Date, now: Date): boolean {
  return istDay(entryAt) < istDay(now);
}
