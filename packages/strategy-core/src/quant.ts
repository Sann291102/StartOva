import type { Candle } from '@startova/types';

/**
 * Statistics of the past, for an explanation and never for a forecast.
 *
 * Every function is a published formula on bars that are finished. A result that rests on
 * too few of them is null, and one that is a share of cases comes with the number of cases
 * and the range that number allows. Nothing here says what price will do.
 */

/** Trading days in a year, for a yearly figure from daily bars. */
export const TRADING_DAYS = 252;
/** Weight of the past in the RiskMetrics average for daily returns. */
const EWMA_LAMBDA = 0.94;

export const mean = (x: readonly number[]): number => x.reduce((a, b) => a + b, 0) / x.length;
export const sampleVariance = (x: readonly number[]): number => { const m = mean(x); return x.reduce((a, v) => a + (v - m) ** 2, 0) / (x.length - 1); };
export const logReturns = (closes: readonly number[]): number[] => closes.slice(1).map((c, i) => Math.log(c / closes[i]!));

/** Close to close, over the newest `days` returns, as a yearly percentage. */
export function closeVolatility(closes: readonly number[], days = 20): number | null {
  const r = logReturns(closes).slice(-days);
  return r.length < days ? null : 100 * Math.sqrt(TRADING_DAYS * sampleVariance(r));
}

/** Yang and Zhang (2000): uses the open, the range and the jump overnight, so a gap is not lost. */
export function rangeVolatility(candles: readonly Candle[], days = 20): number | null {
  const c = candles.slice(-(days + 1));
  if (c.length < days + 1 || days < 3 || c.some((x) => !(x.open > 0 && x.high > 0 && x.low > 0 && x.close > 0))) return null;
  const night: number[] = [], day: number[] = [], range: number[] = [];
  for (let i = 1; i < c.length; i++) {
    const { open, high, low, close } = c[i]!, d = Math.log(close / open), u = Math.log(high / open), l = Math.log(low / open);
    night.push(Math.log(open / c[i - 1]!.close));
    day.push(d);
    range.push(u * (u - d) + l * (l - d));
  }
  const n = night.length, k = 0.34 / (1.34 + (n + 1) / (n - 1));
  return 100 * Math.sqrt(TRADING_DAYS * (sampleVariance(night) + k * sampleVariance(day) + (1 - k) * mean(range)));
}

/** Exponentially weighted variance after the last return. The first twenty start it. */
export function ewmaVariance(returns: readonly number[], lambda = EWMA_LAMBDA): number | null {
  if (returns.length < 20) return null;
  return returns.reduce((v, r) => lambda * v + (1 - lambda) * r * r, mean(returns.slice(0, 20).map((r) => r * r)));
}

/** The share of `history` that is below `value`, 0 to 100. */
export const percentileOf = (value: number, history: readonly number[]): number | null => (history.length ? (100 * history.filter((h) => h < value).length) / history.length : null);

/** The range a share of cases allows, at 95 percent (Wilson). A small sample gives a wide one. */
export function shareRange(hits: number, cases: number): { low: number; high: number } | null {
  if (!(cases > 0)) return null;
  const z = 1.96, p = hits / cases, d = 1 + (z * z) / cases, mid = (p + (z * z) / (2 * cases)) / d, half = (z * Math.sqrt((p * (1 - p)) / cases + (z * z) / (4 * cases * cases))) / d;
  return { low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

/** How two series of returns moved together, and how much of the second one the first carried. */
export function relation(own: readonly number[], market: readonly number[]): { correlation: number; beta: number; days: number } | null {
  const n = Math.min(own.length, market.length);
  if (n < 30) return null;
  const x = market.slice(-n), y = own.slice(-n), mx = mean(x), my = mean(y);
  const cov = x.reduce((a, v, i) => a + (v - mx) * (y[i]! - my), 0), vx = x.reduce((a, v) => a + (v - mx) ** 2, 0), vy = y.reduce((a, v) => a + (v - my) ** 2, 0);
  return vx > 0 && vy > 0 ? { correlation: cov / Math.sqrt(vx * vy), beta: cov / vx, days: n } : null;
}

/** The daily loss that was passed on one day in twenty, and the average of those days. In percent, positive. */
export function pastLosses(returns: readonly number[]): { oneInTwenty: number; averageBeyond: number; days: number } | null {
  if (returns.length < 100) return null;
  const sorted = [...returns].sort((a, b) => a - b), worst = sorted.slice(0, Math.max(1, Math.floor(returns.length * 0.05)));
  return { oneInTwenty: -100 * worst.at(-1)!, averageBeyond: -100 * mean(worst), days: returns.length };
}

/** The largest fall from a high to a later low of the closes, in percent. */
export function largestFall(closes: readonly number[]): number | null {
  if (closes.length < 2) return null;
  let top = closes[0]!, worst = 0;
  for (const c of closes) { top = Math.max(top, c); worst = Math.max(worst, (top - c) / top); }
  return 100 * worst;
}

export interface BreakoutHistory {
  /** Closes beyond the highest, or lowest, price of this many bars before. */
  lookback: number;
  /** Judged this many bars later. */
  after: number;
  /** Separate breaks that are old enough to judge. */
  cases: number;
  /** Still beyond the old edge then. */
  held: number;
  share: number;
  range: { low: number; high: number };
  /** The same question for all bars: how often price was on that side of its own close later. */
  usual: number;
  /** Volume of the breaking bar over the twenty before it, for those that held and those that did not. */
  volumeHeld: number | null;
  volumeFailed: number | null;
}
/** Fewer cases than this are told as a count and never as a share. */
export const LEAST_CASES = 20;

/**
 * How often a close beyond the range of the last bars was still beyond it later. A count of
 * the past of one instrument, set beside what any other bar did, so a rising market does
 * not make breaks look good. A new break is counted once the last one was judged.
 */
export function breakoutHistory(candles: readonly Candle[], up: boolean, lookback = 20, after = 5): BreakoutHistory | null {
  let cases = 0, held = 0, usualHits = 0, usualCases = 0;
  const volume: Record<'held' | 'failed', number[]> = { held: [], failed: [] };
  for (let i = lookback, free = 0; i + after < candles.length; i++) {
    const c = candles[i]!, then = candles[i + after]!, before = candles.slice(i - lookback, i);
    usualCases++;
    if (up ? then.close > c.close : then.close < c.close) usualHits++;
    const edge = up ? Math.max(...before.map((b) => b.high)) : Math.min(...before.map((b) => b.low));
    if (i < free || !(up ? c.close > edge : c.close < edge)) continue;
    cases++;
    free = i + after;
    const ok = up ? then.close > edge : then.close < edge, average = mean(before.map((b) => b.volume));
    if (ok) held++;
    if (average > 0) volume[ok ? 'held' : 'failed'].push(c.volume / average);
  }
  const range = shareRange(held, cases);
  if (!range || !usualCases) return null;
  const of = (x: number[]) => (x.length ? mean(x) : null);
  return { lookback, after, cases, held, share: held / cases, range, usual: usualHits / usualCases, volumeHeld: of(volume.held), volumeFailed: of(volume.failed) };
}

/** A price that changes by more than this between two daily closes is taken for a split, a bonus or another source. */
const BROKEN_SERIES = Math.log(1 / 0.65);
/** The newest stretch of daily bars without such a jump. Stored bars are not adjusted, and one split would drown everything else. */
export function unbroken(daily: readonly Candle[]): Candle[] {
  let from = 0;
  for (let i = 1; i < daily.length; i++) if (Math.abs(Math.log(daily[i]!.close / daily[i - 1]!.close)) > BROKEN_SERIES) from = i;
  return daily.slice(from);
}

export interface QuantRead {
  method: 'quant-1';
  /** Daily bars it rests on, and the day of the newest. */
  days: number;
  /** Set when older bars were left out, because the price jumped as it does at a split. The first day that counts. */
  since: string | null;
  asOf: string;
  volatility: {
    /** Yearly percent over 20 days, close to close and with gaps and ranges. */
    close20: number | null; range20: number | null;
    /** Where the 20-day figure stands among its own values of the past year. */
    percentile: number | null; state: 'calm' | 'usual' | 'wild' | null;
    /** One usual day of now, in percent. Not a limit and not a forecast. */
    usualDay: number | null;
  };
  /** The newest day beside its own usual day. */
  move: { changePct: number; timesUsual: number | null } | null;
  volume: { timesUsual: number } | null;
  losses: ReturnType<typeof pastLosses>;
  largestFall: number | null;
  market: { symbol: string; correlation: number; beta: number; days: number } | null;
  breakouts: { up: BreakoutHistory | null; down: BreakoutHistory | null };
}

/** The past of one instrument in numbers, from its finished daily bars, oldest first. */
export function quantRead(stored: readonly Candle[], market?: { symbol: string; daily: readonly Candle[] }): QuantRead | null {
  const daily = unbroken(stored), last = daily.at(-1);
  if (!last || daily.length < 25) return null;
  const closes = daily.map((c) => c.close), returns = logReturns(closes), now = closeVolatility(closes);
  const past = closes.slice(21).map((_, i) => closeVolatility(closes.slice(0, i + 21))).filter((v): v is number => v !== null).slice(-TRADING_DAYS);
  // Fewer than sixty values are no year to stand in.
  const percentile = now !== null && past.length >= 60 ? percentileOf(now, past) : null;
  const variance = ewmaVariance(returns.slice(0, -1)), usualDay = variance === null ? null : 100 * Math.sqrt(variance), change = 100 * (last.close / closes.at(-2)! - 1);
  const before = daily.slice(-21, -1), average = mean(before.map((c) => c.volume));
  let together: QuantRead['market'] = null;
  if (market) {
    // Only days both of them traded, by the date.
    const day = (c: Candle) => c.timestamp.toISOString().slice(0, 10), other = new Map(unbroken(market.daily).map((c) => [day(c), c.close])), both = daily.filter((c) => other.has(day(c)));
    const r = relation(logReturns(both.map((c) => c.close)), logReturns(both.map((c) => other.get(day(c))!)));
    if (r) together = { symbol: market.symbol, ...r };
  }
  return {
    method: 'quant-1', days: daily.length, since: daily.length < stored.length ? daily[0]!.timestamp.toISOString() : null, asOf: last.timestamp.toISOString(),
    volatility: { close20: now, range20: rangeVolatility(daily), percentile, state: percentile === null ? null : percentile < 25 ? 'calm' : percentile > 75 ? 'wild' : 'usual', usualDay },
    move: { changePct: change, timesUsual: usualDay ? Math.abs(change) / usualDay : null },
    volume: last.volume > 0 && average > 0 ? { timesUsual: last.volume / average } : null,
    losses: pastLosses(returns), largestFall: largestFall(closes), market: together,
    breakouts: { up: breakoutHistory(daily, true), down: breakoutHistory(daily, false) },
  };
}
