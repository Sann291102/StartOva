import type { Candle } from '@startova/types';
import type { DhanCandle } from '../dhanLiveFeed';
import { mergeLiveCandle, type LiveQuoteLike } from '../hooks/liveCandle';

/**
 * Finished days, and the day of now from its quote: the candles of the daily chart. Without a
 * price, and while the exchange is closed, only the finished days.
 */
export const withToday = (days: readonly DhanCandle[], quote: LiveQuoteLike | undefined, now?: number): Candle[] =>
  mergeLiveCandle(days.map((c) => ({ ...c, timestamp: new Date(c.timestamp) })), quote, '1d', now) ?? [];

/** Daily candles put together to weeks (from Monday) or months. Only the days that are there are used. */
export function groupCandles(days: readonly Candle[], by: 'week' | 'month'): Candle[] {
  const groups = new Map<string, Candle[]>();
  for (const c of days) {
    const day = new Date(new Date(c.timestamp).getTime() + 5.5 * 3_600_000);
    if (by === 'week') day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    const key = day.toISOString().slice(0, by === 'week' ? 10 : 7);
    const group = groups.get(key);
    if (group) group.push(c);
    else groups.set(key, [c]);
  }
  return Array.from(groups.values(), (g) => ({
    ...g[0]!,
    high: Math.max(...g.map((c) => c.high)),
    low: Math.min(...g.map((c) => c.low)),
    close: g[g.length - 1]!.close,
    volume: g.reduce((a, c) => a + (c.volume ?? 0), 0),
  }));
}
