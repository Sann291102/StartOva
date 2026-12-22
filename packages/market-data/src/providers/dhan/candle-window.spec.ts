import { describe, expect, it } from 'vitest';
import { CANDLE_FETCH_WINDOWS, INTRADAY_FETCH_WINDOWS, candleFetchDays } from './candle-window';

describe('candleFetchDays', () => {
  it('keeps the shared 8-day window for short requests', () => {
    expect(candleFetchDays(1)).toBe(8);
    expect(candleFetchDays(5)).toBe(8);
    expect(candleFetchDays(8)).toBe(8);
  });

  it('rounds up to the next fixed window', () => {
    expect(candleFetchDays(9)).toBe(30);
    expect(candleFetchDays(60)).toBe(90);
    expect(candleFetchDays(366)).toBe(730);
    expect(candleFetchDays(3650)).toBe(3650);
  });

  it('clamps nonsense to a valid window', () => {
    expect(candleFetchDays(0)).toBe(8);
    expect(candleFetchDays(-5)).toBe(8);
    expect(candleFetchDays(99_999)).toBe(3650);
    expect(candleFetchDays(Number.NaN)).toBe(8);
  });

  it('every value from 1 to 3650 lands on one of the fixed windows', () => {
    const seen = new Set<number>();
    for (let d = 1; d <= 3650; d++) seen.add(candleFetchDays(d));
    expect([...seen].sort((a, b) => a - b)).toEqual([...CANDLE_FETCH_WINDOWS]);
  });

  it('intraday uses finer steps and never fetches past Dhan\'s 90-day intraday range for requests inside it', () => {
    expect(candleFetchDays(10, true)).toBe(15);
    expect(candleFetchDays(45, true)).toBe(60);
    for (let d = 1; d <= 90; d++) expect(candleFetchDays(d, true)).toBeLessThanOrEqual(90);
    const seen = new Set<number>();
    for (let d = 1; d <= 3650; d++) seen.add(candleFetchDays(d, true));
    expect(seen.size).toBe(INTRADAY_FETCH_WINDOWS.length);
  });
});
