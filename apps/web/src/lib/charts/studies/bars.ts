import type { Candle } from '@startova/types';

export interface Swing { index: number; price: number; kind: 'high' | 'low' }

/**
 * Turning points: a high that no bar beside it goes over, a low that none goes under,
 * for `strength` bars on both sides. Of equal neighbours the first one counts, so a flat
 * top is one swing and not none. The newest `strength` bars can never be one: the bars
 * that would confirm them do not exist yet.
 */
export function swings(candles: readonly Candle[], strength: number): Swing[] {
  const found: Swing[] = [];
  for (let i = strength; i < candles.length - strength; i++) {
    const { high, low } = candles[i]!;
    let top = true, bottom = true;
    for (let j = 1; j <= strength && (top || bottom); j++) {
      const before = candles[i - j]!, after = candles[i + j]!;
      if (before.high >= high || after.high > high) top = false;
      if (before.low <= low || after.low < low) bottom = false;
    }
    if (top) found.push({ index: i, price: high, kind: 'high' });
    if (bottom) found.push({ index: i, price: low, kind: 'low' });
  }
  return found;
}

/** The straight line closest to all values (least squares), with the usual distance from it. */
export function bestFit(values: readonly number[]): { slope: number; at: (i: number) => number; spread: number } {
  const n = values.length;
  if (!n) return { slope: 0, at: () => 0, spread: 0 };
  const midX = (n - 1) / 2, midY = values.reduce((a, b) => a + b, 0) / n;
  let up = 0, across = 0;
  values.forEach((v, i) => { up += (i - midX) * (v - midY); across += (i - midX) ** 2; });
  const slope = across ? up / across : 0;
  const at = (i: number) => midY + slope * (i - midX);
  return { slope, at, spread: Math.sqrt(values.reduce((a, v, i) => a + (v - at(i)) ** 2, 0) / n) };
}
