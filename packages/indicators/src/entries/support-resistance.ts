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
 * Resolve clusters whose means ended up within tolerance of each other.
 *
 * Two clusters can be separated at their boundaries and still have means
 * closer together than the tolerance. Presenting those as two levels counts
 * the same structure twice, and `auditLevels` rejects it — correctly, which
 * is why it is resolved here rather than by relaxing the assertion.
 *
 * ── WHY THE WEAKER ONE IS DROPPED AND NOT MERGED IN ────────────────────────
 *
 * The obvious move is to pool the touches and recompute the mean. It is also
 * wrong, and wrong in a way that only shows up on real bars: merging a
 * two-touch cluster into a nine-touch one drags the mean off the nine, and
 * the result can sit more than a tolerance away from touches that were
 * perfectly good members a moment ago. The audit then refuses the whole run,
 * and the user gets "no levels" on a chart that plainly has some.
 *
 * So the cluster with more touches keeps its price and its evidence, and the
 * other is dropped. Nothing is lost that a reader would notice: the two were
 * within tolerance, which is this indicator's own definition of the same
 * price. Keeping the stronger one is also the honest choice about which
 * number to show, since it is the one more bars agree on.
 */
function dropDuplicates(levels: Array<{ price: number; touches: number[] }>, tolerance: number) {
  const strongestFirst = [...levels].sort((a, b) => b.touches.length - a.touches.length);
  const kept: Array<{ price: number; touches: number[] }> = [];

  for (const level of strongestFirst) {
    if (kept.some((k) => Math.abs(k.price - level.price) <= tolerance)) continue;
    kept.push(level);
  }

  return kept;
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

  return dropDuplicates(clustered, tolerance);
}

/**
 * Offsets used to place the same levels somewhere else in the holdout.
 *
 * Deliberately not round fractions: a shift of exactly half the range lands
 * a set of levels back on its own mirror image on a series that oscillates,
 * and the baseline would measure the symmetry of the fixture rather than the
 * quality of the levels.
 */
const PLACEBO_SHIFTS = [0.13, 0.29, 0.41, 0.57, 0.71, 0.83] as const;

/** Share of bars that came within `tolerance` of at least one of `prices`. */
function hitRate(prices: readonly number[], holdout: readonly Candle[], tolerance: number): number {
  let touched = 0;
  for (const c of holdout) {
    if (prices.some((p) => c.low - tolerance <= p && p <= c.high + tolerance)) touched++;
  }
  return touched / holdout.length;
}

/**
 * The fit objective, in one sentence: **price should come back to these
 * levels more often than it would to the same levels placed anywhere else.**
 *
 * ── WHY THE BASELINE IS MEASURED AND NOT CALCULATED ────────────────────────
 *
 * The first version of this subtracted a calculated coverage — how much of
 * the price range the bands occupied — on the reasoning that a band covering
 * 40% of the range should be hit 40% of the time. That arithmetic is wrong,
 * and wrong in the direction that flatters wide tolerances: the hit test asks
 * whether a level falls inside a BAR, so the effective band is the bar's own
 * height plus the tolerance on each side, and the formula counted only the
 * tolerance. On the dev harness it produced a "fitted" tolerance scoring
 * -0.39 against a convention at -0.81, with both numbers meaningless.
 *
 * So the baseline is measured the same way the result is. The same number of
 * levels, at the same spacing, are slid to other positions in the holdout and
 * scored identically. Whatever bar heights, gaps and trend are in those bars
 * affects both sides equally and cancels, which is what the arithmetic could
 * not do. A score near zero now means what it says: these levels did no
 * better than the same structure would have done somewhere else.
 *
 * Levels outside the holdout are dropped before scoring — they cannot be hit,
 * and keeping them would make the score mostly a measure of whether price
 * moved away rather than of whether the tolerance is right.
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

  const reachable = levels
    .map((l) => l.price)
    .filter((price) => price >= low - tolerance && price <= high + tolerance);
  if (reachable.length === 0) return null;

  const observed = hitRate(reachable, holdout, tolerance);

  // Slide the whole set, wrapping inside the holdout range so the spacing
  // between levels is preserved and only their POSITION changes.
  let placebo = 0;
  for (const shift of PLACEBO_SHIFTS) {
    const moved = reachable.map((price) => low + (((price - low + shift * range) % range) + range) % range);
    placebo += hitRate(moved, holdout, tolerance);
  }

  return observed - placebo / PLACEBO_SHIFTS.length;
}
export const supportResistance: IndicatorSpec = {
  id: 'support-resistance',
  label: 'Mark support and resistance',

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
      // No user-chosen settings yet, so the id IS the instance. The fitted
      // tolerance deliberately does NOT appear here — see `source` in
      // contract.ts for why a re-measurement is not a second instance.
      source: this.id,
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
