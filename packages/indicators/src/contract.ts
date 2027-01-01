import type { Candle } from '@startova/types';

/**
 * The accuracy contract every indicator in this catalogue signs.
 *
 * ## The problem this exists to solve
 *
 * Picking an indicator is easy — the user names it. What is hard, and what
 * decides whether the drawing is worth anything, is choosing its settings and
 * being able to say what the drawing actually claims. A 21-period EMA and a
 * 50-period EMA are the same indicator with different settings and they tell
 * you opposite things; a support level clustered at a 0.05% tolerance and one
 * clustered at 0.6% are different levels at the same price.
 *
 * A chart drawing is a claim about the market made in a visual language where
 * being wrong looks exactly like being right. A band drawn one bar early is
 * still a rectangle. A level fitted to 200 bars of noise is still a horizontal
 * line, and it is MORE convincing than an honest one because it touches more
 * wicks. So the catalogue cannot just compute and draw. Each entry has to be
 * able to answer four questions before it is allowed to put anything on a
 * chart, and `Readout` is those four answers:
 *
 *   anchoring     What is it pinned to? (bars, prices, a session, a swing)
 *   construct     How is it built, arithmetically, in one checkable sentence?
 *   validity      What would make this drawing WRONG rather than merely stale?
 *   readingFrame  What does a trader learn from it, and what can it not say?
 *
 * ## Measurements, never conclusions
 *
 * (The 2026-08-31 decision, enforced here by shape.) Entries emit positions —
 * bar indices and prices — and the evidence behind them. They do not emit
 * "strong resistance", scores, rankings or anything a reader could mistake for
 * a recommendation. Where a word looks like a judgement (`role` below) it is
 * defined as a measurement and documented as one.
 *
 * ## Indices, not timestamps
 *
 * Every position is an index into the candles that were passed in. The caller
 * maps indices back through its own time conversion.
 *
 * This is not a style choice. This repository has had the same bug twice: one
 * module measures bar time in epoch milliseconds and another in seconds, they
 * meet, and the result is a drawing confidently placed at the wrong bar —
 * which renders perfectly. An index cannot be in the wrong unit. It also makes
 * the first validity assertion trivial and total: every position an entry
 * emits must be a real bar in the input, and that is checkable by comparison
 * against `candles.length` rather than by trusting a conversion.
 */

// ---------------------------------------------------------------------------
// What an entry says about itself
// ---------------------------------------------------------------------------

export interface Readout {
  /** "Three or more swing highs/lows that cluster at the same price." */
  construct: string;
  /** What the drawing is pinned to. "Confirmed swing points on these bars." */
  anchoring: string;
  /** What would make it WRONG. Not what would make it uninteresting. */
  validity: string;
  /** What it lets a trader see — and the sentence that says what it cannot. */
  readingFrame: string;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/**
 * How a setting's value was arrived at. Carried with the value, always, because
 * "0.25 ATR" means something different depending on which of these it is.
 */
export type SettingOrigin =
  /** The published/standard value, used because measurement was not possible. */
  | 'convention'
  /** Chosen by measurement on this instrument's own bars. */
  | 'fitted'
  /** The user said so. Never overridden, never silently re-fitted. */
  | 'user';

export interface ResolvedSetting<T> {
  value: T;
  origin: SettingOrigin;
  /**
   * One sentence a user can check, in their own terms.
   *
   * "0.25 ATR (11.4 points) — the convention; too few swings to measure" is a
   * usable answer. "tolerance: 0.25" is not, and neither is a number with no
   * account of where it came from.
   */
  because: string;
  /**
   * Did the measurement CONCLUDE anything?
   *
   * Separate from `origin`, because 'convention' covers two outcomes a user
   * must be able to tell apart: the standard value won a fair comparison, or
   * nothing in the search beat chance and the standard was kept for want of
   * anything better. The second is not a measurement, and an indicator whose
   * own evidence test came back empty must not be presented like one whose
   * did not.
   *
   * Observed on BTCUSDT 15m, 2026-12-06: the trace read "No candidate cleared
   * the 0 floor" and the sentence beside it read "Grouped at the standard
   * tolerance" — true, and read by anyone as an ordinary result.
   */
  conclusive: boolean;
}

// ---------------------------------------------------------------------------
// What an entry produces
// ---------------------------------------------------------------------------

/**
 * A single thing to draw, as a position rather than a shape.
 *
 * `kind` names the geometry the caller should use; the caller owns the drawing
 * vocabulary (this package has no chart types and must not grow any — it is
 * consumed by a browser chart today and would be consumed by a server-side
 * narrator tomorrow, and those cannot share a canvas primitive).
 */
export interface LevelMeasurement {
  kind: 'level';
  price: number;
  /**
   * Indices of every bar that touched this price within tolerance, ascending.
   * The evidence. Also what makes the level checkable: a reader can go to any
   * of these bars and see the touch.
   */
  touches: number[];
  /**
   * Where price is now, relative to the level — NOT a forecast and not a
   * strength claim.
   *
   * "Resistance" here means exactly "the last close is below this price". It
   * is the same discipline as `direction` on a fair value gap, which names
   * which way the gap opened and not which way to lean. A level that price
   * crosses becomes the other role on the next bar, and that is correct.
   */
  role: 'support' | 'resistance';
}

/** One value of a series indicator, pinned to a bar of the input. */
export interface SeriesPoint {
  bar: number;
  value: number;
}

/**
 * A line or oscillator measured on these bars.
 *
 * `pane: 'price'` sits on the candles (EMA, VWAP). `pane: 'oscillator'` is a
 * separate scale (RSI, MACD, ATR) and is still a measurement, never a signal.
 */
export interface SeriesMeasurement {
  kind: 'series';
  name: string;
  pane: 'price' | 'oscillator';
  points: SeriesPoint[];
}

export type Measurement = LevelMeasurement | SeriesMeasurement;

/**
 * An entry ran and produced something.
 *
 * `source` is the instance key and the unit of erasure on a chart.
 *
 * It carries settings the USER chose and never settings the catalogue
 * measured. Two moving averages a user asked for by period are two drawings
 * that must be independently removable, so `ema@21` and `ema@50` are two
 * sources. A tolerance that the entry fitted is not an instance: when more
 * bars load and the fit moves from 0.25 ATR to 0.4, that is the SAME level
 * set being re-measured, and keying the source on the fitted value would
 * leave the old levels on the chart beside the new ones with no way to tell
 * them apart — one request, two answers, both drawn.
 */
export interface IndicatorRun {
  id: IndicatorId;
  source: string;
  measurements: Measurement[];
  settings: Record<string, ResolvedSetting<number>>;
  readout: Readout;
  /** Trace lines — what was scanned, what came back, what was rejected. */
  steps: string[];
}

/**
 * An entry declined to produce anything, and says why in the user's terms.
 *
 * A first-class outcome, not an error. "Twelve bars is not enough to find a
 * level touched three times" is the correct, useful answer to a request that
 * cannot be honoured, and it is a far better one than three levels fitted to
 * twelve bars. Nothing in this package may return an empty result where a
 * refusal is the truth.
 */
export interface IndicatorRefusal {
  id: IndicatorId;
  refused: true;
  /** Plain enough to be read aloud. "Only 2 confirmed swings on these bars." */
  reason: string;
  steps: string[];
}

export type IndicatorOutcome = IndicatorRun | IndicatorRefusal;

export function isRefusal(outcome: IndicatorOutcome): outcome is IndicatorRefusal {
  return 'refused' in outcome;
}

/**
 * Every indicator that exists, as a type.
 *
 * Closed on purpose, and it is the security property rather than tidiness:
 * the model picks a NAME from this list and never a computation. An id that
 * is not here cannot be drawn however the request is phrased, which is the
 * same posture `safety.ts` takes to order actions — the absence is the
 * enforcement, not a check that could be argued with.
 */
export type IndicatorId = 'support-resistance' | 'ema' | 'rsi' | 'vwap' | 'macd' | 'atr';

export interface IndicatorSpec {
  id: IndicatorId;
  /** How it is named in a plan preview: "Mark support and resistance". */
  label: string;
  run(candles: readonly Candle[]): IndicatorOutcome;
}
