import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { sessionSlice } from './features';

const bar = (t: number): Candle => ({ timestamp: new Date(t), open: 1, high: 1, low: 1, close: 1, volume: 1 });

/** The rule `sessionSlice` has always followed, written the slow way. */
const byCalendarDay = (candles: Candle[]) => {
  const day = candles[candles.length - 1].timestamp.toDateString();
  return candles.filter((c) => c.timestamp.toDateString() === day);
};

describe('sessionSlice', () => {
  it('returns nothing for no candles', () => {
    expect(sessionSlice([])).toEqual([]);
  });

  it('keeps exactly the bars of the newest calendar day, at every hour of a round-the-clock series', () => {
    const start = Date.UTC(2026, 11, 1);
    const series = Array.from({ length: 4 * 96 }, (_, i) => bar(start + i * 15 * 60_000));
    for (let end = 1; end <= series.length; end++) {
      const seen = series.slice(0, end);
      const got = sessionSlice(seen);
      const want = byCalendarDay(seen);
      expect(got.length).toBe(want.length);
      expect(got[0]).toBe(want[0]);
      expect(got[got.length - 1]).toBe(want[want.length - 1]);
    }
  });

  it('includes a bar at the first instant of the day and leaves out the last instant before it', () => {
    const midnight = new Date(2026, 11, 2).getTime();
    const inside = [bar(midnight), bar(midnight + 60_000)];
    expect(sessionSlice([bar(midnight - 1), ...inside])).toEqual(inside);
  });
});
