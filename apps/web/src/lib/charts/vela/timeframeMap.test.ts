import { describe, expect, it } from 'vitest';
import {
  aggregateDailyToWeekly,
  candlesToVelaOhlcv,
  clampDaysForDhan,
  istDateKey,
  normalizeDailyBarTime,
  toBackendInterval,
  toVelaTimeframe,
} from './timeframeMap';

describe('timeframeMap', () => {
  it('maps StartOva intervals to canonical Vela strings and back', () => {
    expect(toVelaTimeframe('1m')).toBe('1');
    expect(toVelaTimeframe('5m')).toBe('5');
    expect(toVelaTimeframe('15m')).toBe('15');
    expect(toVelaTimeframe('1H')).toBe('60');
    expect(toVelaTimeframe('1h')).toBe('60');
    expect(toVelaTimeframe('1D')).toBe('1D');
    expect(toVelaTimeframe('1W')).toBe('1W');

    expect(toBackendInterval('1')).toBe('1m');
    expect(toBackendInterval('5')).toBe('5m');
    expect(toBackendInterval('15')).toBe('15m');
    expect(toBackendInterval('60')).toBe('1h');
    expect(toBackendInterval('1D')).toBe('1d');
    expect(toBackendInterval('1W')).toBe('1d');
  });

  it('clamps lookback days to measured Dhan API ceilings', () => {
    expect(clampDaysForDhan('1m', 30)).toBe(30);
    expect(clampDaysForDhan('1h', 180)).toBe(90);
    expect(clampDaysForDhan('1d', 1825)).toBe(365);
    expect(clampDaysForDhan('1d', 120)).toBe(120);
  });

  it('normalizes both 00:00Z and 18:30Z prior-day timestamps for the same IST session', () => {
    const dhanIstMidnight = Date.parse('2026-08-10T18:30:00.000Z'); // 11 Aug 00:00 IST
    const dbUtcMidnight = Date.parse('2026-08-11T00:00:00.000Z'); // 11 Aug 05:30 IST
    expect(normalizeDailyBarTime(dhanIstMidnight)).toBe(dhanIstMidnight);
    expect(normalizeDailyBarTime(dbUtcMidnight)).toBe(dhanIstMidnight);
    expect(istDateKey(normalizeDailyBarTime(dbUtcMidnight))).toBe('2026-08-11');
  });

  it('converts, deduplicates, and sorts candles into epoch-ms OHLCV', () => {
    const out = candlesToVelaOhlcv([
      { timestamp: new Date('2026-08-11T04:00:00Z'), open: 10, high: 12, low: 9, close: 11, volume: 100 },
      { timestamp: new Date('2026-08-11T03:45:00Z'), open: 8, high: 10, low: 7, close: 9, volume: 50 },
      { timestamp: new Date('2026-08-11T04:00:00Z'), open: 10, high: 13, low: 9, close: 12, volume: 150 },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].open).toBe(8);
    expect(out[1].close).toBe(12);
    expect(out[1].volume).toBe(150);
  });

  it('aggregates daily IST bars into Monday-based weekly bars accurately', () => {
    const mon = Date.parse('2026-08-09T18:30:00.000Z'); // Mon 10 Aug 2026 IST
    const tue = Date.parse('2026-08-10T18:30:00.000Z'); // Tue 11 Aug 2026 IST
    const nextMon = Date.parse('2026-08-16T18:30:00.000Z'); // Mon 17 Aug 2026 IST
    const weekly = aggregateDailyToWeekly([
      { time: mon, open: 100, high: 110, low: 95, close: 105, volume: 10 },
      { time: tue, open: 105, high: 120, low: 102, close: 115, volume: 25 },
      { time: nextMon, open: 115, high: 118, low: 110, close: 112, volume: 5 },
    ]);
    expect(weekly).toHaveLength(2);
    expect(weekly[0]).toEqual({ time: mon, open: 100, high: 120, low: 95, close: 115, volume: 35 });
    expect(weekly[1]).toEqual({ time: nextMon, open: 115, high: 118, low: 110, close: 112, volume: 5 });
  });
});
