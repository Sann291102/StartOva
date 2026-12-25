/**
 * What the stored daily candles of one name say. Pure: no database, no clock.
 *
 * A figure that needs more days than are stored is null. It is never worked out
 * from fewer days, because a 200-day average of 60 days is a different figure.
 */
export interface DailyBar {
  /** Epoch ms of the session's day (UTC midnight), as `Candle` keeps it. */
  at: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface DailyFigures {
  /** The last stored session, YYYY-MM-DD. */
  day: string;
  /** The close to compare today's price with: a week, a month, a quarter and a year before the last session. */
  before: { w1: number | null; m1: number | null; m3: number | null; y1: number | null };
  high52: number | null;
  low52: number | null;
  sma50: number | null;
  sma200: number | null;
  /** Wilder, 14 sessions. */
  rsi14: number | null;
  /** Average volume of the last 20 sessions. Null for an index, which has none. */
  volume20: number | null;
  /** The last 30 closes, oldest first. */
  line: number[];
}

const DAY = 86_400_000;
export const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10);
const round = (n: number) => Math.round(n * 100) / 100;

/** The close on or before `days` calendar days earlier; null when the history does not reach that far. */
function closeBefore(bars: readonly DailyBar[], days: number): number | null {
  const wanted = bars[bars.length - 1]!.at - days * DAY;
  if (bars[0]!.at > wanted) return null;
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i]!.at <= wanted) return bars[i]!.close;
  return null;
}

const average = (bars: readonly DailyBar[], n: number, of: (b: DailyBar) => number) => (bars.length < n ? null : bars.slice(-n).reduce((s, b) => s + of(b), 0) / n);

/** Wilder's RSI over the whole series, so it agrees with the line on the chart. */
export function rsi(closes: readonly number[], period = 14): number | null {
  // Four periods of run-in: with fewer the first average still decides the figure.
  if (closes.length < period * 4 + 1) return null;
  let up = 0;
  let down = 0;
  for (let i = 1; i < closes.length; i++) {
    const move = closes[i]! - closes[i - 1]!;
    const [u, d] = [Math.max(move, 0), Math.max(-move, 0)];
    if (i <= period) { up += u / period; down += d / period; }
    else { up = (up * (period - 1) + u) / period; down = (down * (period - 1) + d) / period; }
  }
  if (up === 0 && down === 0) return 50;
  return 100 - 100 / (1 + up / (down || Number.MIN_VALUE));
}

/** `bars` oldest first, one a session. */
export function figuresOf(bars: readonly DailyBar[]): DailyFigures | null {
  const last = bars[bars.length - 1];
  if (!last) return null;
  const year = bars.filter((b) => b.at > last.at - 365 * DAY);
  // A name listed for less than a year has no 52-week figure. A few days of room for weekends and holidays.
  const wholeYear = bars[0]!.at <= last.at - 358 * DAY;
  const volume = average(bars, 20, (b) => b.volume);
  const [sma50, sma200, rsi14] = [average(bars, 50, (b) => b.close), average(bars, 200, (b) => b.close), rsi(bars.map((b) => b.close))];
  return {
    day: dayKey(last.at),
    before: { w1: closeBefore(bars, 7), m1: closeBefore(bars, 30), m3: closeBefore(bars, 91), y1: closeBefore(bars, 365) },
    high52: wholeYear ? Math.max(...year.map((b) => b.high)) : null,
    low52: wholeYear ? Math.min(...year.map((b) => b.low)) : null,
    sma50: sma50 === null ? null : round(sma50),
    sma200: sma200 === null ? null : round(sma200),
    rsi14: rsi14 === null ? null : Math.round(rsi14 * 10) / 10,
    volume20: volume ? Math.round(volume) : null,
    line: bars.slice(-30).map((b) => b.close),
  };
}

/**
 * Did the past change since it was stored? After a split or a bonus the exchange's history is written again, and old
 * rows beside new ones would show a fall that never happened. Compared on the days both hold.
 */
export function pastWasRewritten(stored: ReadonlyMap<number, number>, fresh: readonly DailyBar[]): boolean {
  const both = fresh.filter((b) => stored.has(b.at));
  // The newest shared day may have been corrected by the exchange; a rewrite moves every day.
  const moved = both.slice(0, -1).filter((b) => Math.abs(b.close / stored.get(b.at)! - 1) > 0.005);
  return moved.length >= 2 && moved.length >= (both.length - 1) / 2;
}
