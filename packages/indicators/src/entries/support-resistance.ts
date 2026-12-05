import type { Candle } from '@tradew/types';
import { atr, findSwings } from '@tradew/strategy-core';
import { auditLevels } from '../assert';
import { fitByHoldout } from '../fit';
import type { IndicatorOutcome, IndicatorSpec, LevelMeasurement } from '../contract';

/**
 * Support and resistance — prices the market has turned at more than once.
 *
 * ## Construction, in one checkable sentence
 *
 * Confirmed fractal swing points are clustered by price; any cluster holding
 * at least two swings is a level, drawn at the mean of its members.
 *
 * Highs and lows cluster TOGETHER, not separately. A price that capped three
 * rallies and then held two pullbacks is one level that changed role, which is
 * the single most useful thing a level can do and the thing a trader is
 * watching for. Clustering the two kinds apart produces two lines at the same
 * price and loses exactly that.
 *
 * ## The one setting, and why it is the whole problem
 *
 * How close must two swings be to count as "the same price"? Everything about
 * the output follows from that number. Too tight and a level that was tested
 * five times reads as five unrelated levels; too loose and every level merges
 * into one band that describes nothing. There is no correct value, because the
 * right answer depends on how much the instrument moves — which is why it is
 * expressed in ATR, and why it is measured rather than inherited. See `fit.ts`
 * for the rules that keep the measuring honest.
 */

/** A swing is confirmed by this many bars on each side (strategy-core's default). */
const SWING_STRENGTH = 2;

/**
 * A level is a price the market turned at more than once.
 *
 * Two, not three. One swing is a price something happened at; two is the
 * earliest point at which "the market has respected this before" is a true
 * statement, and a trader watching a double top is watching two touches. Three
 * would be a stronger filter and a later one, and lateness has a cost: the
 * level stops being drawn until after the move it would have explained.
 */
const MIN_TOUCHES = 2;

/**
 * The standard tolerance: a quarter of one bar's average true range.
 *
 * Borrowed, deliberately, from `ANCHOR_BUFFER_ATR` in strategy-core's level
 * deriver, which uses the same quantity for the same underlying reason — a
 * quarter of a bar's normal movement is the distance within which two prices
 * are the same price to the market. Using one number for both means a level
 * drawn on the chart and a stop placed beyond it agree about what "at the
 * level" means.
 */
const CONVENTION_ATR = 0.25;

/** The values a human could have chosen. Never a continuum — see `fit.ts`. */
const CANDIDATES = [0.1, 0.15, 0.25, 0.4, 0.6] as const;

/** Lift the fitted value must have over the convention to displace it. */
const FIT_MARGIN = 0.02;

const MIN_FIT_BARS = 60;
const MIN_HOLDOUT_BARS = 30;

/**
 * How many levels are drawn, at most.
 *
 * A cap is a threshold nobody asked for, so it is stated out loud in `steps`
 * whenever it bites rather than applied quietly: a user told "11 levels found,
 * showing the 6 most-touched" can ask for the rest, while a user shown 6 of 11
 * silently believes there are 6.
 */
const MAX_LEVELS = 6;

interface Cluster {
  prices: number[];
  touches: number[];
}

/**
 * Group swings whose prices sit within `tolerance` of each other.
 *
 * Clusters are bounded in TOTAL width rather than grown by chaining. Chaining
 * — adding a swing whenever it is within tolerance of the previous one — lets
 * a run of closely spaced swings grow a "level" many times wider than the
 * tolerance, one step at a time, and the resulting band is no longer a price.
 */
function clusterByPrice(
  points: ReadonlyArray<{ price: number; index: number }>,
  tolerance: number,
): Cluster[] {
  const sorted = [...points].sort((a, b) => a.price - b.price);
  const clusters: Cluster[] = [];

  for (const point of sorted) {
    const current = clusters[clusters.length - 1];
    if (current && point.price - current.prices[0] <= tolerance) {
      current.prices.push(point.price);
      current.touches.push(point.index);
      continue;
    }
    clusters.push({ prices: [point.price], touches: [point.index] });
  }

  return clusters;
}

/**
 * Merge levels that ended up within tolerance of each other.
 *
 * Two clusters can be separated at their boundaries and still have means that
 * are closer together than the tolerance. Presenting those as two levels
 * counts the same structure twice, and the audit in `assert.ts` rejects it —
 * correctly, which is why it is resolved here rather than by relaxing the
 * assertion.
 */
function mergeNearby(levels: Array<{ price: number; touches: number[] }>, tolerance: number) {
  const sorted = [...levels].sort((a, b) => a.price - b.price);
  const out: Array<{ price: number; touches: number[] }> = [];

  for (const level of sorted) {
    const last = out[out.length - 1];
    if (last && level.price - last.price <= tolerance) {
      const touches = [...new Set([...last.touches, ...level.touches])].sort((a, b) => a - b);
      // Re-weight by touch count so merging two unequal clusters lands where
      // the evidence is, not halfway between them.
      const total = last.touches.length + level.touches.length;
      last.price = (last.price * last.touches.length + level.price * level.touches.length) / total;
      last.touches = touches;
      continue;
    }
    out.push({ price: level.price, touches: [...level.touches] });
  }

  return out;
}

function buildLevels(candles: readonly Candle[], tolerance: number): Array<{ price: number; touches: number[] }> {
  const swings = findSwings([...candles], SWING_STRENGTH);
  const points = swings.map((s) => ({ price: s.price, index: s.index }));

  const clustered = clusterByPrice(points, tolerance)
    .filter((c) => c.prices.length >= MIN_TOUCHES)
    .map((c) => ({
      price: c.prices.reduce((sum, p) => sum + p, 0) / c.prices.length,
      touches: [...new Set(c.touches)].sort((a, b) => a - b),
    }))
    .filter((l) => l.touches.length >= MIN_TOUCHES);

  return mergeNearby(clustered, tolerance);
}

/**
 * The fit objective, in one sentence: **price should spend more time at these
 * levels than their width alone would explain.**
 *
 * The score is that lift, measured on bars the levels were not derived from.
 * `hitRate` is the share of holdout bars that came within tolerance of some
 * level; `coverage` is the share of the holdout's price range those bands
 * occupy. A set of levels that covers 40% of the range and is touched on 40%
 * of bars has explained nothing — a band that wide is hit by accident.
 *
 * Subtracting coverage is what stops the search running away to the widest
 * tolerance on the list. Without it the winner is always the loosest setting,
 * because wider bands are easier to hit, and the chart fills with fat bands
 * that are never wrong because they never say anything.
 */
function scoreTolerance(toleranceAtr: number, fitWindow: readonly Candle[], holdout: readonly Candle[]): number | null {
  const fitAtr = atr([...fitWindow]);
  if (fitAtr === null || fitAtr <= 0) return null;

  const tolerance = toleranceAtr * fitAtr;
  const levels = buildLevels(fitWindow, tolerance);
  if (levels.length === 0) return null;

  let low = Infinity;
  let high = -Infinity;
  for (const c of holdout) {
    if (c.low < low) low = c.low;
    if (c.high > high) high = c.high;
  }
  const range = high - low;
  if (!Number.isFinite(range) || range <= 0) return null;

  let touched = 0;
  for (const c of holdout) {
    if (levels.some((l) => c.low - tolerance <= l.price && l.price <= c.high + tolerance)) touched++;
  }

  const hitRate = touched / holdout.length;
  const coverage = Math.min(1, (levels.length * 2 * tolerance) / range);
  return hitRate - coverage;
}

export const supportResistance: IndicatorSpec = {
  id: 'support-resistance',
  label: 'Mark support and resistance',
  aliases: ['support', 'resistance', 'support and resistance', 'levels', 's/r', 'sr'],

  run(candles: readonly Candle[]): IndicatorOutcome {
    const steps: string[] = [`Scanned ${candles.length} bar${candles.length === 1 ? '' : 's'}`];

    const currentAtr = atr([...candles]);
    if (currentAtr === null || currentAtr <= 0) {
      return {
        id: this.id,
        refused: true,
        reason: 'There is not enough price history here to measure how much this instrument normally moves, so there is no honest tolerance for grouping levels.',
        steps: [...steps, 'Refused: ATR unavailable'],
      };
    }

    const format = (atrMultiple: number) => `${atrMultiple} ATR (${(atrMultiple * currentAtr).toFixed(2)})`;

    const fit = fitByHoldout({
      candidates: CANDIDATES,
      convention: CONVENTION_ATR,
      candles,
      minFitBars: MIN_FIT_BARS,
      minHoldoutBars: MIN_HOLDOUT_BARS,
      score: scoreTolerance,
      margin: FIT_MARGIN,
      format,
    });
    steps.push(...fit.steps);

    const tolerance = fit.value * currentAtr;
    const built = buildLevels(candles, tolerance);

    if (built.length === 0) {
      const swings = findSwings([...candles], SWING_STRENGTH).length;
      return {
        id: this.id,
        refused: true,
        reason:
          swings < MIN_TOUCHES * 2
            ? `Only ${swings} confirmed swing${swings === 1 ? '' : 's'} on these bars — too few for any price to have been turned at twice.`
            : `No price on these bars was turned at more than once within ${format(fit.value)}.`,
        steps: [...steps, `Found ${swings} confirmed swings, 0 levels`],
      };
    }

    const lastClose = candles[candles.length - 1].close;
    const ranked = [...built].sort(
      (a, b) => b.touches.length - a.touches.length || Math.abs(a.price - lastClose) - Math.abs(b.price - lastClose),
    );

    steps.push(
      ranked.length > MAX_LEVELS
        ? `Found ${ranked.length} levels; showing the ${MAX_LEVELS} most-touched`
        : `Found ${ranked.length} level${ranked.length === 1 ? '' : 's'}`,
    );

    const measurements: LevelMeasurement[] = ranked.slice(0, MAX_LEVELS).map((l) => ({
      kind: 'level',
      price: l.price,
      touches: l.touches,
      role: l.price > lastClose ? 'resistance' : 'support',
    }));

    const violation = auditLevels(measurements, {
      candles,
      tolerance,
      minTouches: MIN_TOUCHES,
      unconfirmedTail: SWING_STRENGTH,
    });
    if (violation) {
      return {
        id: this.id,
        refused: true,
        reason: `These levels did not survive their own accuracy check, so they are not being drawn: ${violation}.`,
        steps: [...steps, `Refused by audit: ${violation}`],
      };
    }

    return {
      id: this.id,
      source: `${this.id}@${fit.value}atr`,
      measurements,
      settings: {
        tolerance: { value: fit.value, origin: fit.origin, because: fit.because },
      },
      readout: {
        construct: `Confirmed swing highs and lows clustered by price; any price turned at ${MIN_TOUCHES} or more times is a level, drawn at the mean of its touches.`,
        anchoring: `Fractal swing points needing ${SWING_STRENGTH} bars either side, so the last ${SWING_STRENGTH} bars cannot yet contribute. Grouped within ${format(fit.value)}.`,
        validity:
          'A level stops being valid when price closes decisively through it and stops returning — not when it is touched. Being tested is what a level does.',
        readingFrame: `Highs and lows are clustered together, so a level that capped rallies and later held pullbacks is one level that changed role. It says where the market has turned before; it says nothing about whether it will turn there again.`,
      },
      steps,
    };
  },
};
