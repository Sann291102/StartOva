import { Candle } from '@startova/types';

/**
 * Research oscillators and reference levels: pure, deterministic, no I/O.
 *
 * These lived in the browser (`apps/web/src/lib/technicals.ts`) until Task 3
 * (2026-12-22). They moved here so Research, the Trade Technicals tab,
 * Intelligence, Tara and the paper agents compute every shared number one
 * way, on the server. RSI, EMA, MACD, ATR and VWAP are in `indicators.ts` and
 * are not repeated.
 *
 * Every function returns null when the bars cannot support the number, never
 * a placeholder: a caller must show "unavailable", not zero.
 */

/** Simple moving average of the last `period` closes. */
export function sma(closes: number[], period: number): number | null {
  if (period <= 0 || closes.length < period) return null;
  let sum = 0;
  for (let i = closes.length - period; i < closes.length; i++) sum += closes[i];
  return sum / period;
}

/** Stochastic %K: where the last close sits in the high-low range of the last `period` bars, 0-100. */
export function stochasticK(candles: Candle[], period = 14): number | null {
  if (candles.length < period) return null;
  const window = candles.slice(-period);
  const high = Math.max(...window.map((c) => c.high));
  const low = Math.min(...window.map((c) => c.low));
  if (high === low) return null; // no range: the position in it is undefined
  return ((window[window.length - 1].close - low) / (high - low)) * 100;
}

/** Williams %R: the same range position as %K, on a -100..0 scale. */
export function williamsR(candles: Candle[], period = 14): number | null {
  const k = stochasticK(candles, period);
  return k == null ? null : k - 100;
}

/** Rate of change: percent change of the close over `period` bars. */
export function roc(closes: number[], period = 12): number | null {
  if (closes.length < period + 1) return null;
  const past = closes[closes.length - 1 - period];
  if (past === 0) return null;
  return ((closes[closes.length - 1] - past) / past) * 100;
}

/** Commodity Channel Index over `period` bars (Lambert's 0.015 constant). */
export function cci(candles: Candle[], period = 20): number | null {
  if (candles.length < period) return null;
  const typical = candles.slice(-period).map((c) => (c.high + c.low + c.close) / 3);
  const mean = typical.reduce((a, b) => a + b, 0) / period;
  const meanDev = typical.reduce((a, b) => a + Math.abs(b - mean), 0) / period;
  if (meanDev === 0) return null;
  return (typical[typical.length - 1] - mean) / (0.015 * meanDev);
}

export interface FloorPivots {
  pivot: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

/**
 * Classic floor pivots from one session's high, low and close. A FORMULA on
 * the prior session, not prices the market turned at: callers must label it
 * as such and never call it support and resistance.
 */
export function classicPivots(high: number, low: number, close: number): FloorPivots {
  const pivot = (high + low + close) / 3;
  const range = high - low;
  return {
    pivot,
    r1: 2 * pivot - low,
    r2: pivot + range,
    r3: high + 2 * (pivot - low),
    s1: 2 * pivot - high,
    s2: pivot - range,
    s3: low - 2 * (high - pivot),
  };
}

/**
 * Annualised volatility of daily closes, in percent: the sample standard
 * deviation of `lookback` log returns, scaled by the square root of 252
 * trading days.
 */
export function annualisedVolatilityPct(closes: number[], lookback = 20, periodsPerYear = 252): number | null {
  if (closes.length < lookback + 1) return null;
  const returns: number[] = [];
  for (let i = closes.length - lookback; i < closes.length; i++) {
    if (closes[i - 1] <= 0 || closes[i] <= 0) return null;
    returns.push(Math.log(closes[i] / closes[i - 1]));
  }
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  const variance = returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(variance) * Math.sqrt(periodsPerYear) * 100;
}

/** How many of the most recent closes in a row sit on the same side of their own `period` SMA. */
export function sessionsOnSameSideOfSma(closes: number[], period: number, maxLookback = 260): { side: 'above' | 'below'; sessions: number } | null {
  if (closes.length < period + 1) return null;
  let side: 'above' | 'below' | null = null;
  let sessions = 0;
  for (let end = closes.length; end >= period && sessions < maxLookback; end--) {
    const avg = sma(closes.slice(0, end), period)!;
    const close = closes[end - 1];
    const s = close > avg ? 'above' : close < avg ? 'below' : null;
    if (s == null) break;
    if (side == null) side = s;
    if (s !== side) break;
    sessions++;
  }
  return side == null ? null : { side, sessions };
}
