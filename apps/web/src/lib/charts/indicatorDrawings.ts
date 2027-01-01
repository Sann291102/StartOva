import type { Candle } from '@startova/types';
import type { IndicatorRun, LevelMeasurement } from '@startova/indicators';
import { candleTime, type ChartDrawing, type DotsDrawing, type LevelDrawing } from './drawings';

/**
 * The one place an indicator's measurements become things on a chart.
 *
 * ── WHY THE CATALOGUE DOES NOT DO THIS ITSELF ──────────────────────────────
 *
 * `@startova/indicators` emits bar INDICES and prices, and has no idea what a
 * `ChartDrawing` is. That is deliberate in both directions. The catalogue runs
 * in a browser today and would run in a server-side narrator tomorrow, and
 * those cannot share a canvas primitive; and keeping chart types out of it is
 * what makes the measurements/conclusions boundary structural rather than a
 * rule people remember — there is nothing in that package shaped like advice.
 *
 * ── INDICES ARE THE WHOLE POINT OF THIS FUNCTION ───────────────────────────
 *
 * An index cannot be in the wrong unit. This repository has twice had a module
 * measuring bar time in milliseconds meet one measuring seconds, and the
 * result is not a crash — it is a drawing confidently placed at the wrong bar,
 * which renders beautifully. By handing back indices the catalogue makes that
 * class of bug impossible to express, and the single conversion happens here,
 * through the same `candleTime` the series itself is built with.
 *
 * The caller must pass the SAME candles the run was produced from. Passing a
 * different series is a programming error, not a data condition, so it throws
 * rather than drawing something plausible — the same posture
 * `replaceDrawingsByTag` takes to a foreign tag.
 */

function formatPrice(price: number): string {
  // Two decimals only where they carry information — an index level reads as
  // "24450", a crypto pair as "44265.78". Matches `detectors.ts`.
  return Number.isInteger(price) ? String(price) : price.toFixed(2);
}

function toLevelDrawing(
  measurement: LevelMeasurement,
  run: IndicatorRun,
  candles: readonly Candle[],
): LevelDrawing {
  const firstTouch = measurement.touches[0];
  // Every touch gets a dot, so every one of them has to be a bar of this series.
  const stray = measurement.touches.find((i) => i < 0 || i >= candles.length);
  if (firstTouch === undefined || stray !== undefined) {
    throw new Error(
      `indicatorDrawings: ${run.id} cited bar ${stray} of ${candles.length} — the run and the candles do not match`,
    );
  }

  return {
    kind: 'level',
    // Price-keyed rather than positional: re-running on one more bar must
    // produce the same id for the same level, or the chart diffs every level
    // as removed-and-re-added on every tick.
    id: `${run.source}:${formatPrice(measurement.price)}`,
    tag: 'indicator',
    source: run.source,
    // Where price sits relative to the level, nothing more — a resistance is
    // drawn in the bearish token because it is above price, not because it is
    // a reason to be short.
    direction: measurement.role === 'resistance' ? 'bearish' : 'bullish',
    label: `${measurement.role === 'resistance' ? 'Resistance' : 'Support'} ${formatPrice(measurement.price)}`,
    price: measurement.price,
    // The first bar that touched it. A level drawn from the left edge would
    // assert itself over bars that had not yet established it.
    fromTime: candleTime(candles[firstTouch]),
  };
}

/** The bars that prove a level, each at the end of the bar that came to it. Drawn before the line. */
function toTouchDots(measurement: LevelMeasurement, line: LevelDrawing, candles: readonly Candle[]): DotsDrawing {
  const { id, tag, source, direction } = line;
  return {
    kind: 'dots',
    id: `${id}:touches`,
    tag,
    source,
    direction,
    points: measurement.touches.map((i) => {
      const bar = candles[i]!;
      const price = Math.abs(bar.high - measurement.price) <= Math.abs(bar.low - measurement.price) ? bar.high : bar.low;
      return { time: candleTime(bar), price };
    }),
  };
}

export function toIndicatorDrawings(run: IndicatorRun, candles: readonly Candle[]): ChartDrawing[] {
  return run.measurements.flatMap((m) => {
    if (m.kind !== 'level') return [];
    const line = toLevelDrawing(m, run, candles);
    return [toTouchDots(m, line, candles), line];
  });
}

/** "Support near 24,700: price turned there 3 times." for the nearest level on each side. */
function nearestInWords(run: IndicatorRun, candles: readonly Candle[]): string {
  const now = candles.at(-1)?.close;
  if (now === undefined) return '';
  return (['support', 'resistance'] as const)
    .map((role) => {
      const level = run.measurements.filter((m): m is LevelMeasurement => m.kind === 'level' && m.role === role).sort((a, b) => Math.abs(a.price - now) - Math.abs(b.price - now))[0];
      return level ? `${role === 'support' ? 'Support' : 'Resistance'} near ${formatPrice(level.price)}: price turned there ${level.touches.length} times. ` : '';
    })
    .join('');
}

/**
 * The sentence Tara says when she has drawn an indicator.
 *
 * Built from the run's own output rather than re-derived, for the reason
 * `detectors.ts` states: what she says and what the chart shows are then the
 * same data and cannot disagree. The setting's provenance is included because
 * "support at 44,196" and "support at 44,196, from a tolerance measured on
 * these bars rather than the textbook one" are different claims, and the user
 * asked for the second.
 */
export function summarizeIndicator(run: IndicatorRun, candles: readonly Candle[] = []): string {
  const levels = run.measurements.filter((m): m is LevelMeasurement => m.kind === 'level');
  const count = levels.length;
  if (count === 0) return 'Nothing to draw on the bars currently loaded.';

  const resistance = levels.filter((m) => m.role === 'resistance').length;
  const support = count - resistance;

  const parts: string[] = [];
  if (support > 0) parts.push(`${support} below price`);
  if (resistance > 0) parts.push(`${resistance} above`);

  /**
   * The provenance sentence, and the one case it must not gloss over.
   *
   * `origin: 'convention'` covers two different outcomes. Either the standard
   * tolerance won a fair comparison, or the comparison concluded nothing and
   * the standard was kept for want of an alternative — and on real BTCUSDT
   * bars the second is common. Both used to render as "Grouped at the
   * standard tolerance", a sentence a reader takes as an ordinary result
   * while the trace two lines below it said no candidate had beaten chance.
   *
   * The wording stays general on purpose: `conclusive: false` also covers
   * "too few bars to try", so this says the check did not come back positive
   * rather than asserting it ran and failed.
   */
  const tolerance = run.settings.tolerance;
  const provenance =
    tolerance === undefined
      ? ''
      : !tolerance.conclusive
        ? ' Grouped at the standard tolerance — and nothing here showed price respecting these levels any more than it respects other prices, so read them as places the market has turned before, not as levels proven to be holding.'
        : tolerance.origin === 'fitted'
          ? ' Grouped at a tolerance measured on these bars, not the standard one.'
          : ' Grouped at the standard tolerance, which measured no worse here than any alternative.';

  return `${nearestInWords(run, candles)}${count} level${count === 1 ? '' : 's'} — ${parts.join(', ')}.${provenance}`;
}
