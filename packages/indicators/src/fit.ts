import type { Candle } from '@startova/types';

/**
 * Choosing a setting by measuring, instead of by inheriting a number.
 *
 * ## Why this is the hard part
 *
 * Every published indicator setting is an artefact of what somebody was
 * trading when they published it. 14-period RSI is Wilder's daily commodity
 * bars from 1978. A 0.05% clustering tolerance for "equal highs" is a sensible
 * number for an index at 24,000 and nonsense for a 400-rupee stock or for BTC
 * at 78,000 on a one-minute chart. The number is not wrong; it is answering a
 * question about a different market.
 *
 * So the catalogue measures on the instrument in front of it. The danger in
 * doing that is obvious and worse than the problem: a search over settings,
 * scored on the same bars it is fitted to, will always find a value that looks
 * superb and means nothing. It will find the tolerance that happens to make
 * four particular wicks line up. Drawn on a chart, that is indistinguishable
 * from a real level — and more persuasive than one, because it touches more
 * bars.
 *
 * ## The four rules that make fitting honest
 *
 * Each exists because without it the search degenerates into curve-fitting:
 *
 *  1. **A fixed candidate set.** The caller passes a short list of values a
 *     human could have chosen. Nothing here searches a continuum, and nothing
 *     here invents a value. A setting that can be anything can be tuned to
 *     anything.
 *  2. **A minimum sample.** Below it there is no measurement to make, only
 *     noise to fit. The convention is used and the readout says so, which is
 *     a better answer than a confident number from eleven bars.
 *  3. **Out of sample, always.** Candidates are built on the earlier bars and
 *     scored on the later ones they never saw. A setting that only describes
 *     the bars it was fitted to has described nothing.
 *  4. **A margin over the convention.** The published value is the incumbent
 *     and wins ties. A fitted value has to beat it by a real distance, not by
 *     a rounding error, because switching away from the number the rest of the
 *     world uses is itself a cost: the user's other charts, their course and
 *     every book they have read use the convention.
 *
  5. **A floor the score must clear.** A candidate wins by being good, not by
 *     being the least bad. `score` is defined so that zero means "no better
 *     than chance", and a search among candidates that all score below zero
 *     will still return a ranking — the best of a bad set, presented with
 *     exactly the same confidence as a real result. Seen on the dev harness:
 *     a trending series produced a "fitted" tolerance whose own score was
 *     −0.39, beaten only by a convention at −0.81. Both were saying the
 *     levels explain nothing, and the fit reported a measurement anyway.
 *
 * And a sixth, in the tie-break: among candidates that score equally, the one
 * NEAREST the convention wins. Ties broken toward the extreme are how a
 * tolerance ends up at the widest value on the list, swallowing every level
 * into one.
 */

export interface FitInput {
  /** The short list of values a human could have chosen. Never a continuum. */
  candidates: readonly number[];
  /** The published value. The incumbent; wins ties and close calls. */
  convention: number;
  candles: readonly Candle[];
  /** Fewer bars than this in either window and no fit is attempted. */
  minFitBars: number;
  minHoldoutBars: number;
  /**
   * Build with `value` on `fitWindow`, then score the result against
   * `holdout`. Higher is better. `null` means "this candidate produced nothing
   * scoreable", which is not a zero — it is excluded rather than ranked last.
   */
  score(value: number, fitWindow: readonly Candle[], holdout: readonly Candle[]): number | null;
  /** How much better than the convention a candidate must be. */
  margin: number;
  /**
   * The score below which a result is not a measurement.
   *
   * Defaults to zero, which every `score` here defines as "no better than
   * chance". Below it the convention is kept and the readout says the
   * measurement was inconclusive — which is the truth, and a far more useful
   * thing to tell a user than a number dressed up as a finding.
   *
   * Zero is the right default and a poor setting: it only asks a candidate to
   * be on the better side of chance, which half of pure noise manages. A
   * caller whose `score` has a calibrated scale should pass a real floor —
   * see `MIN_FIT_SCORE` in the support-and-resistance entry, which states
   * its score in standard deviations of its own null case precisely so that
   * a floor can be named.
   */
  minViableScore?: number;
  /** Renders a value in the user's terms: "0.25 ATR (11.40)". */
  format(value: number): string;
}

export interface FitResult {
  value: number;
  origin: 'fitted' | 'convention';
  /**
   * False when the search ended without evidence: too few bars to try, no
   * candidate scoreable, or nothing above the floor. True when a comparison
   * actually happened — including when the convention won it, which is a
   * result and not an absence.
   */
  conclusive: boolean;
  /** One checkable sentence about where the number came from. */
  because: string;
  steps: string[];
}

/** The share of bars used to fit; the remainder is the holdout. */
const FIT_FRACTION = 0.7;

export function fitByHoldout(input: FitInput): FitResult {
  const { candidates, convention, candles, minFitBars, minHoldoutBars, score, margin, format } = input;
  const minViableScore = input.minViableScore ?? 0;
  const steps: string[] = [];

  const split = Math.floor(candles.length * FIT_FRACTION);
  const fitWindow = candles.slice(0, split);
  const holdout = candles.slice(split);

  if (fitWindow.length < minFitBars || holdout.length < minHoldoutBars) {
    return {
      value: convention,
      origin: 'convention',
      conclusive: false,
      because: `${format(convention)} — the standard value. ${candles.length} bars is too few to measure a better one (needs ${minFitBars + minHoldoutBars}).`,
      steps: [
        `Not fitted: ${candles.length} bars split ${fitWindow.length}/${holdout.length}, below the ${minFitBars}/${minHoldoutBars} minimum`,
      ],
    };
  }

  steps.push(`Fitting on bars 1–${fitWindow.length}, scoring on the ${holdout.length} bars after them`);

  const conventionScore = score(convention, fitWindow, holdout);
  if (conventionScore === null) {
    steps.push(`The standard ${format(convention)} produced nothing scoreable on these bars`);
  } else {
    steps.push(`Standard ${format(convention)} scored ${conventionScore.toFixed(2)}`);
  }

  const scored: Array<{ value: number; score: number }> = [];
  for (const value of candidates) {
    const s = score(value, fitWindow, holdout);
    if (s === null) continue;
    scored.push({ value, score: s });
  }

  if (scored.length === 0) {
    return {
      value: convention,
      origin: 'convention',
      conclusive: false,
      because: `${format(convention)} — the standard value. No setting produced a level that held up on the later bars.`,
      steps: [...steps, 'No candidate produced a scoreable result; kept the standard value'],
    };
  }

  // Best score; ties to the candidate nearest the convention.
  scored.sort((a, b) => b.score - a.score || Math.abs(a.value - convention) - Math.abs(b.value - convention));
  const best = scored[0];

  // The convention is the incumbent. It is beaten only by a margin, and a
  // convention that scored nothing is still only beaten by a positive margin —
  // "unscoreable" is not a score of zero to clear.
  // Good, not merely least-bad: a candidate has to clear the floor on its own
  // merits before it is compared with the incumbent at all.
  if (best.score <= minViableScore) {
    return {
      value: convention,
      origin: 'convention',
      conclusive: false,
      because: `${format(convention)} — the standard value. Nothing measured better than chance on the later bars, so there was no measurement to prefer.`,
      steps: [
        ...steps,
        `No candidate cleared the ${minViableScore} floor (best was ${format(best.value)} at ${best.score.toFixed(2)}); kept the standard value`,
      ],
    };
  }

  const bar = (conventionScore ?? 0) + margin;
  if (best.score < bar || best.value === convention) {
    return {
      value: convention,
      origin: 'convention',
      // A real comparison happened and the incumbent won it. That IS a
      // conclusion, and the only branch here where keeping the standard is.
      conclusive: true,
      because:
        conventionScore === null
          ? `${format(convention)} — the standard value, kept because nothing measured clearly better.`
          : `${format(convention)} — the standard value. The best alternative (${format(best.value)}) scored ${best.score.toFixed(2)} against its ${conventionScore.toFixed(2)}, not enough to justify leaving the standard.`,
      steps: [...steps, `Best candidate ${format(best.value)} scored ${best.score.toFixed(2)}; kept the standard value`],
    };
  }

  return {
    value: best.value,
    origin: 'fitted',
    conclusive: true,
    because: `${format(best.value)} — measured on these bars. It scored ${best.score.toFixed(2)} on ${holdout.length} bars it was not fitted to, against ${conventionScore === null ? 'nothing scoreable' : conventionScore.toFixed(2)} for the standard ${format(convention)}.`,
    steps: [...steps, `Chose ${format(best.value)} (scored ${best.score.toFixed(2)})`],
  };
}
