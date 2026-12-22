/**
 * The autonomous brain's (Path B) exit decision for ONE open position, as a
 * pure function.
 *
 * Extracted unchanged from `AutonomousPositionManagerService.manageOne`, which
 * still performs the I/O (pricing, the order, the row update) and calls this
 * for the decision itself. Pulled out so the exit rules can be compared, in a
 * test with no database, against Path A and the zone agent's `decidePosition`
 * (Task 6 parity tests, `paper-execution/paper-engine-parity.spec.ts`).
 *
 * The order, which is NOT the same as `decidePosition`'s:
 *
 *   1. An absent price (non-finite, zero or negative) HOLDS. An exit at a
 *      made-up price is worse than a late one; the caller logs it, loudly when
 *      the venue has shut and the hold will not resolve on its own.
 *   2. SQUARE_OFF when the venue is shut or within
 *      `SQUARE_OFF_MINUTES_BEFORE_CLOSE` of its close, ahead of every price
 *      level, so a position the clock has closed is never credited with a
 *      target the rest of the session happened to reach.
 *   3. A quote that says the market is not open HOLDS.
 *   4. STOP (or TRAIL, once the trail has moved the stop), ahead of the target.
 *   5. TARGET.
 *   6. Otherwise `manage`: no exit, and the caller ratchets the trail.
 */

/** Minutes before the venue close at which an open position is squared off. */
export const SQUARE_OFF_MINUTES_BEFORE_CLOSE = 20;

export type AutonomousExitDecisionReason = 'SQUARE_OFF' | 'STOP' | 'TRAIL' | 'TARGET';

export type AutonomousExitDecision =
  | { kind: 'hold'; why: 'absent-price' | 'market-not-open' }
  | { kind: 'exit'; reason: AutonomousExitDecisionReason }
  | { kind: 'manage' };

export interface AutonomousExitFacts {
  direction: 'long' | 'short';
  /** The contract's last price as read this tick. */
  ltp: number | null;
  /** The stop in force: the initial stop, or the trail once it has moved. */
  currentStop: number;
  target: number;
  /** Whether the trail has moved the stop; decides STOP against TRAIL. */
  trailActivated: boolean;
  /** `isVenueOpen(venue, now)`. */
  venueOpen: boolean;
  /** `venueMinutesToClose(venue, now)`; null when the venue gives none. */
  minutesToClose: number | null;
  /** The quote's own market-open flag. */
  marketOpen: boolean;
}

export function decideAutonomousExit(f: AutonomousExitFacts): AutonomousExitDecision {
  if (f.ltp == null || !Number.isFinite(f.ltp) || f.ltp <= 0) {
    return { kind: 'hold', why: 'absent-price' };
  }
  const ltp = f.ltp;

  if (!f.venueOpen || (f.minutesToClose !== null && f.minutesToClose <= SQUARE_OFF_MINUTES_BEFORE_CLOSE)) {
    return { kind: 'exit', reason: 'SQUARE_OFF' };
  }
  if (!f.marketOpen) {
    return { kind: 'hold', why: 'market-not-open' };
  }

  const hitStop = f.direction === 'long' ? ltp <= f.currentStop : ltp >= f.currentStop;
  if (hitStop) {
    return { kind: 'exit', reason: f.trailActivated ? 'TRAIL' : 'STOP' };
  }

  const hitTarget = f.direction === 'long' ? ltp >= f.target : ltp <= f.target;
  if (hitTarget) {
    return { kind: 'exit', reason: 'TARGET' };
  }

  return { kind: 'manage' };
}
