import type { Candle } from '@startova/types';
import type { LevelMeasurement } from './contract';

/**
 * The audit every entry runs on its own output before it is allowed to emit.
 *
 * ## Why an entry checks its own work
 *
 * The failure this catches is not a crash. It is a drawing that is internally
 * inconsistent with the bars it was derived from — a level whose "touches"
 * include a bar that never came near it, a position pointing past the end of
 * the series, two levels at the same price presented as independent evidence.
 * Every one of those paints a clean, confident horizontal line. There is no
 * exception, no wrong pixel and nothing in a log. A user reads a price off a
 * chart and it is not a price anything in the data supports.
 *
 * Unit tests cover the paths someone thought of. These assertions run on EVERY
 * real result, against the actual bars, every time — including on the
 * instrument and timeframe nobody wrote a fixture for. They are deliberately
 * cheap (one pass per level) so there is never a reason to switch them off.
 *
 * ## Failing means refusing, not repairing
 *
 * A violation is returned as a sentence and the entry refuses. It does not
 * drop the offending level and emit the rest: if the construction produced one
 * measurement that disagrees with the bars, the thing to doubt is the
 * construction, and quietly discarding the evidence of that is how a bug
 * survives. "I could not do this accurately" is an acceptable answer. A
 * silently-pruned result is not.
 */

export interface LevelAuditContext {
  candles: readonly Candle[];
  /** Clustering tolerance in PRICE units, already resolved from ATR. */
  tolerance: number;
  minTouches: number;
  /**
   * Bars at the end of the series that cannot yet contain a confirmed swing.
   * A fractal swing needs `strength` bars on both sides, so the last
   * `strength` bars are unconfirmable by definition.
   */
  unconfirmedTail: number;
}

/** The first violation found, as a sentence, or null when everything holds. */
export function auditLevels(levels: readonly LevelMeasurement[], ctx: LevelAuditContext): string | null {
  const { candles, tolerance, minTouches, unconfirmedTail } = ctx;
  const lastConfirmable = candles.length - 1 - unconfirmedTail;

  let low = Infinity;
  let high = -Infinity;
  for (const c of candles) {
    if (c.low < low) low = c.low;
    if (c.high > high) high = c.high;
  }

  for (const level of levels) {
    if (!Number.isFinite(level.price)) {
      return `a level has a non-finite price (${level.price})`;
    }

    // A level outside the range of the bars it was derived from cannot have
    // been touched by any of them, whatever the touch list says.
    if (level.price < low || level.price > high) {
      return `a level at ${level.price.toFixed(2)} sits outside the range these bars traded (${low.toFixed(2)}–${high.toFixed(2)})`;
    }

    if (level.touches.length < minTouches) {
      return `a level at ${level.price.toFixed(2)} has ${level.touches.length} touch(es), fewer than the ${minTouches} required`;
    }

    let previous = -1;
    for (const index of level.touches) {
      if (!Number.isInteger(index) || index < 0 || index >= candles.length) {
        return `a level at ${level.price.toFixed(2)} cites bar ${index}, which is not one of the ${candles.length} bars scanned`;
      }
      if (index <= previous) {
        return `a level at ${level.price.toFixed(2)} lists its touches out of order or repeats one (bar ${index})`;
      }
      previous = index;

      // The touch has to be a touch. Checked against the bar's extremes rather
      // than its close, because a level is tested by a wick.
      const candle = candles[index];
      const nearest = Math.min(Math.abs(candle.high - level.price), Math.abs(candle.low - level.price));
      if (nearest > tolerance) {
        return `a level at ${level.price.toFixed(2)} cites bar ${index} as a touch, but that bar came no closer than ${nearest.toFixed(2)} (tolerance ${tolerance.toFixed(2)})`;
      }

      if (index > lastConfirmable) {
        return `a level at ${level.price.toFixed(2)} rests on bar ${index}, which is inside the ${unconfirmedTail} bar(s) too recent to confirm a swing`;
      }
    }
  }

  // Two levels within tolerance of each other are one level counted twice, and
  // presenting them as two overstates how much structure is there.
  for (let i = 0; i < levels.length; i++) {
    for (let j = i + 1; j < levels.length; j++) {
      const gap = Math.abs(levels[i].price - levels[j].price);
      if (gap <= tolerance) {
        return `two levels are ${gap.toFixed(2)} apart, within the ${tolerance.toFixed(2)} tolerance that defines them as the same level`;
      }
    }
  }

  return null;
}
