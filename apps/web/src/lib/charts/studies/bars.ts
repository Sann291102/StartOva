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

/** How much a usual bar moves, including a jump from the bar before it. The yardstick of every finder. */
export function usualRange(candles: readonly Candle[]): number {
  if (candles.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < candles.length; i++) {
    const { high, low } = candles[i]!, before = candles[i - 1]!.close;
    sum += Math.max(high, before) - Math.min(low, before);
  }
  return sum / (candles.length - 1);
}

/** A move of this many usual bars against the last one makes a turn. */
export const TURN_SIZE = 2.2;

/**
 * The turns of the market, high and low by turns: price has to come back by more than a
 * couple of usual bars before the furthest point counts. The last one is left out while
 * price has not turned from it, because it can still move.
 */
export function turns(candles: readonly Candle[], size = TURN_SIZE): Swing[] {
  const step = usualRange(candles) * size;
  const out: Swing[] = [];
  if (!(step > 0)) return out;
  let high = 0, low = 0, way = 0;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]!;
    if (c.high >= candles[high]!.high) high = i;
    if (c.low <= candles[low]!.low) low = i;
    if (way >= 0 && high !== i && candles[high]!.high - c.low >= step) {
      out.push({ index: high, price: candles[high]!.high, kind: 'high' });
      way = -1;
      low = i;
      for (let j = high + 1; j <= i; j++) if (candles[j]!.low <= candles[low]!.low) low = j;
      high = i;
    } else if (way <= 0 && low !== i && c.high - candles[low]!.low >= step) {
      out.push({ index: low, price: candles[low]!.low, kind: 'low' });
      way = 1;
      high = i;
      for (let j = low + 1; j <= i; j++) if (candles[j]!.high >= candles[high]!.high) high = j;
      low = i;
    }
  }
  return out;
}
