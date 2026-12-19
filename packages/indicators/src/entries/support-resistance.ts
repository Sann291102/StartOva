import type { Candle } from '@startova/types';
import { atr, findSwings } from '@startova/strategy-core';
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

/**
 * How far above the placebo a candidate must score before it counts as a
 * measurement at all, in standard deviations of the placebo's own spread.
 *
 * Two, chosen the way the rest of this file chooses numbers — by measuring.
 * On 60 random walks a floor of zero admitted 27 false measurements; the
 * threshold is set where that count goes to zero while real instruments can
 * still clear it. It is a threshold nobody asked for, so the trace says when
 * it bites.
 */
const MIN_FIT_SCORE = 2;

/**
 * Lift the fitted value must have over the convention to displace it, in the
 * same units. Half a standard deviation: enough that the two are not simply
 * the same number twice, far short of what it takes to clear the floor.
 */
const FIT_MARGIN = 0.5;

const MIN_FIT_BARS = 60;
const MIN_HOLDOUT_BARS = 30;

/**
 * How many levels are drawn, at most.
 *
 * A cap is a threshold nobody asked for, so it is stated out loud in `steps`
 * whenever it bites rather than applied quietly: a user told "43 levels found,
 * drawing 6" can ask for the rest, while a user shown 6 of 43 silently
 * believes there are 6.
 */
const MAX_LEVELS = 6;

/**
 * The share of levels discarded as the weaker-evidenced ones before any are
 * drawn: a half.
 *
 * A quantile of what was actually found, not a fixed touch count, because the
 * same market structure produces completely different counts at different
 * sampling rates — on real Binance bars the strongest level on a 1000-bar
 * one-minute chart had 6 touches and on a 365-bar daily chart 13. Any fixed
 * number would be a filter on the timeframe rather than on the evidence.
 */
const EVIDENCE_QUANTILE = 0.5;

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
 * Which of the levels found actually get drawn — and the same six the fit is
 * scored on, which is the point of it living here rather than inside `run`.
 *
 * ── THE RULE ───────────────────────────────────────────────────────────────
 *
 * Among the better-evidenced half of the levels, the nearest ones either side
 * of the current price, taken alternately so both sides get marked.
 *
 * ── WHY NOT SIMPLY THE MOST-TOUCHED ────────────────────────────────────────
 *
 * Because that answers a different question. Ranking by touch count alone
 * finds the band the instrument has spent the most time turning in, wherever
 * that is; on 35 real symbol/timeframe combinations it put the nearest drawn
 * level a median 21% of the chart's height away from the price, and on
 * BTCUSDT 15m it drew all six between 59,250 and 60,219 while price was
 * 43,942 — six lines, correct to the bar, every one of them off the top of
 * the visible chart. A trader asking what is above and below them was shown
 * where the market used to live.
 *
 * ── WHY NOT SIMPLY THE NEAREST ─────────────────────────────────────────────
 *
 * Because the nearest prices are usually the thinnest evidence: unfiltered,
 * the same 35 runs drew levels averaging 3.0 touches instead of 7.3. The
 * evidence gate first, proximity second, keeps 4.3 while still putting a line
 * within 1% of the price. Evidence decides what is a level; distance decides
 * which of them are worth the six slots.
 *
 * No separation rule is applied here, deliberately. `dropDuplicates` has
 * already removed every pair closer together than the tolerance, which is
 * this indicator's own definition of two prices being the same price, so a
 * separation check at this point could never fire — a safeguard that cannot
 * fail is worse than none, because it reads like protection.
 */
function selectLevels(
  levels: ReadonlyArray<{ price: number; touches: number[] }>,
  price: number,
  limit: number,
): Array<{ price: number; touches: number[] }> {
  const counts = levels.map((l) => l.touches.length).sort((a, b) => a - b);
  const floor = counts[Math.floor(counts.length * EVIDENCE_QUANTILE)] ?? 0;
  const gated = levels.filter((l) => l.touches.length >= floor);
  // Only gate when enough survive to fill the chart. Below that the gate
  // would be choosing levels for the user out of a set small enough to show
  // in full, which is a threshold doing harm.
  const pool = gated.length >= limit ? gated : levels;

  const above = pool.filter((l) => l.price > price).sort((a, b) => a.price - b.price);
  const below = pool.filter((l) => l.price <= price).sort((a, b) => b.price - a.price);

  const picked: Array<{ price: number; touches: number[] }> = [];
  for (let i = 0; picked.length < limit && (i < above.length || i < below.length); i++) {
    if (i < above.length && picked.length < limit) picked.push(above[i]);
    if (i < below.length && picked.length < limit) picked.push(below[i]);
  }

  // Nearest first. The label layout drops a label rather than moving it when
  // two collide, and it keeps whichever came first, so the order here decides
  // which level keeps its name when the chart is crowded.
  return picked.sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price));
}

/**
 * Offsets used to place the same levels somewhere else in the holdout.
 *
 * Deliberately not round fractions: a shift of exactly half the range lands
 * a set of levels back on its own mirror image on a series that oscillates,
 * and the baseline would measure the symmetry of the fixture rather than the
 * quality of the levels. These are the fractional parts of successive
 * multiples of the golden ratio's conjugate — a low-discrepancy sequence, so
 * the positions spread evenly without ever falling into step with the
 * spacing of the levels being moved.
 *
 * There are twenty-four of them and not six because the placebo is no longer
 * just a baseline to subtract: its SPREAD is what gives the score a scale
 * (see `scoreTolerance`), and six samples estimate a standard deviation too
 * crudely to set a threshold against.
 */
const PLACEBO_SHIFTS: readonly number[] = Array.from(
  { length: 24 },
  (_, i) => ((i + 1) * 0.6180339887498949) % 1,
);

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

  /**
   * Score the six that would be DRAWN, not the forty-three that were found.
   *
   * Scoring every cluster made the test powerless and nobody could see it:
   * with dozens of bands spread across the range, nearly every bar in the
   * holdout fell inside one, and so did nearly every bar under the placebo,
   * so observed and baseline both sat near 1 and the difference was noise.
   * On real bars that produced verdicts of -0.06 against a placebo of -0.05
   * and the honest-sounding conclusion "nothing measured better than chance"
   * — a sentence about a measurement that had not really been attempted.
   *
   * Six bands can miss, so the number means something again. And the thing
   * being judged is now the thing the user is shown.
   */
  const selected = selectLevels(levels, fitWindow[fitWindow.length - 1].close, MAX_LEVELS);
  const reachable = selected
    .map((l) => l.price)
    .filter((price) => price >= low - tolerance && price <= high + tolerance);
  if (reachable.length === 0) return null;

  const observed = hitRate(reachable, holdout, tolerance);

  // Slide the whole set, wrapping inside the holdout range so the spacing
  // between levels is preserved and only their POSITION changes.
  const placebo = PLACEBO_SHIFTS.map((shift) =>
    hitRate(
      reachable.map((price) => low + (((price - low + shift * range) % range) + range) % range),
      holdout,
      tolerance,
    ),
  );

  /**
   * The score is how far the real levels beat the placebo IN UNITS OF HOW
   * MUCH THE PLACEBO ITSELF VARIES.
   *
   * ── WHY A RAW DIFFERENCE WAS NOT ENOUGH ──────────────────────────────────
   *
   * Subtracting the placebo mean gives a number with no scale, and a number
   * with no scale cannot have a threshold. Measured here: on 60 seeded random
   * walks — series that by construction never revisit a price, so every level
   * found is an accident — 27 of them produced a positive raw score, up to
   * 0.38. Real BTCUSDT daily bars scored 0.26. The honest reading is that the
   * two were indistinguishable, and a floor at zero let more than half the
   * pure noise through while calling it "measured on these bars".
   *
   * Dividing by the spread of the placebo set fixes that, and fixes it with
   * a number nothing here had to invent: the same levels, at the same
   * spacing, in two dozen other positions ARE the null case, and how much
   * their hit rates differ from each other is exactly how much a hit rate
   * moves around for reasons that have nothing to do with the level being
   * real. So 2 means "two standard deviations better than the same structure
   * somewhere else" in every market and on every timeframe, which is what
   * `MIN_FIT_SCORE` can then be stated against.
   *
   * A placebo set with no spread at all gives nothing to measure against —
   * which happens when the bands are wide enough to catch every bar wherever
   * they sit — so that is reported as unscoreable rather than as a division
   * by something close to zero producing a spectacular score.
   */
  const mean = placebo.reduce((sum, p) => sum + p, 0) / placebo.length;
  const spread = Math.sqrt(
    placebo.reduce((sum, p) => sum + (p - mean) ** 2, 0) / (placebo.length - 1),
  );
  if (!(spread > 0)) return null;

  return (observed - mean) / spread;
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
      minViableScore: MIN_FIT_SCORE,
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
    const drawn = selectLevels(built, lastClose, MAX_LEVELS);

    steps.push(
      built.length > drawn.length
        ? `Found ${built.length} levels; drawing the ${drawn.length} best-evidenced nearest the price`
        : `Found ${built.length} level${built.length === 1 ? '' : 's'}`,
    );

    const measurements: LevelMeasurement[] = drawn.map((l) => ({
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
        tolerance: {
          value: fit.value,
          origin: fit.origin,
          conclusive: fit.conclusive,
          because: fit.because,
        },
      },
      readout: {
        construct: `Confirmed swing highs and lows clustered by price; any price turned at ${MIN_TOUCHES} or more times is a level, drawn at the mean of its touches. Of those, the ones drawn are the nearest to the current price on each side, among the better-evidenced half.`,
        anchoring: `Fractal swing points needing ${SWING_STRENGTH} bars either side, so the last ${SWING_STRENGTH} bars cannot yet contribute. Grouped within ${format(fit.value)}.`,
        validity:
          'A level stops being valid when price closes decisively through it and stops returning — not when it is touched. Being tested is what a level does.',
        readingFrame: `Highs and lows are clustered together, so a level that capped rallies and later held pullbacks is one level that changed role. It says where the market has turned before; it says nothing about whether it will turn there again.`,
      },
      steps,
    };
  },
};
