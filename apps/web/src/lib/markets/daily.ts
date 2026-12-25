import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { known } from './stocks';

/**
 * What the stored daily candles say about a stock (`GET /markets/daily`), and what the price of this moment makes of
 * it. Pure. A figure the history is too short for is null, and null is never counted.
 */
export interface DailyFigures {
  /** The last stored session, YYYY-MM-DD. */
  day: string;
  before: { w1: number | null; m1: number | null; m3: number | null; y1: number | null };
  high52: number | null;
  low52: number | null;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  volume20: number | null;
  /** The last 30 closes, oldest first. */
  line: number[];
}
export interface DailyHistory { enabled: boolean; day: string | null; names: Record<string, DailyFigures> }

export type Period = keyof DailyFigures['before'];
export const PERIODS: ReadonlyArray<{ key: Period; label: string; title: string }> = [
  { key: 'w1', label: 'Week', title: '1 week' },
  { key: 'm1', label: 'Month', title: '1 month' },
  { key: 'm3', label: '3 months', title: '3 months' },
  { key: 'y1', label: 'Year', title: '1 year' },
];

/** Percent since the close of a week, a month, a quarter or a year ago. */
export function moveSince(price: number | null | undefined, figures: DailyFigures | undefined, period: Period): number | null {
  const before = figures?.before[period];
  return known(price) && before ? ((price - before) / before) * 100 : null;
}

/** Volume of today against an average day. 1.7 is "1.7 times". Low in the morning by itself: the day is not over. */
export const volumeTimes = (q: Pick<DhanLiveQuote, 'volume'>, figures: DailyFigures | undefined): number | null => (known(q.volume) && figures?.volume20 ? q.volume / figures.volume20 : null);

export interface Sides { up: number; down: number }
/** How many stocks made a new high or low of 52 weeks today, and how many stand above and below their averages. */
export function daySides(stocks: readonly DhanLiveQuote[], names: Readonly<Record<string, DailyFigures>>): { highs: Sides; sma50: Sides; sma200: Sides } {
  const out = { highs: { up: 0, down: 0 }, sma50: { up: 0, down: 0 }, sma200: { up: 0, down: 0 } };
  for (const q of stocks) {
    const f = names[q.symbol];
    if (!f || !known(q.ltp)) continue;
    // The day's own high, not the price now: a high that was touched is a new high.
    if (f.high52 !== null && (known(q.high) ? q.high : q.ltp) > f.high52) out.highs.up += 1;
    if (f.low52 !== null && (known(q.low) ? q.low : q.ltp) < f.low52) out.highs.down += 1;
    for (const key of ['sma50', 'sma200'] as const) {
      const average = f[key];
      if (average !== null && q.ltp !== average) out[key][q.ltp > average ? 'up' : 'down'] += 1;
    }
  }
  return out;
}

/**
 * The average of the stocks of a sector for one period, by the same rule as the day (`sectorMoves`): weighed by market
 * value, or plain when a value is missing. Stocks without that history are left out of it.
 */
export function sectorSince(stocks: readonly DhanLiveQuote[], sectorOf: Readonly<Record<string, string>>, names: Readonly<Record<string, DailyFigures>>, period: Period, capOf: Readonly<Record<string, number>> = {}): Map<string, number> {
  const groups = new Map<string, Array<{ move: number; cap: number | undefined }>>();
  for (const q of stocks) {
    const [sector, move] = [sectorOf[q.symbol], moveSince(q.ltp, names[q.symbol], period)];
    if (sector && move !== null) groups.set(sector, [...(groups.get(sector) ?? []), { move, cap: capOf[q.symbol] }]);
  }
  return new Map(Array.from(groups, ([sector, list]) => {
    const weighed = list.every((x) => known(x.cap) && x.cap > 0);
    const weight = (x: { cap: number | undefined }) => (weighed ? x.cap! : 1);
    return [sector, list.reduce((a, x) => a + x.move * weight(x), 0) / list.reduce((a, x) => a + weight(x), 0)];
  }));
}
