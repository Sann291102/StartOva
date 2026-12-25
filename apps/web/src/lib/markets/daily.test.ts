import { describe, expect, it } from 'vitest';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { daySides, moveSince, sectorSince, volumeTimes, type DailyFigures } from './daily';

const figures = (over: Partial<DailyFigures> = {}): DailyFigures => ({ day: '2026-12-24', before: { w1: 100, m1: 80, m3: null, y1: null }, high52: 120, low52: 70, sma50: 100, sma200: null, rsi14: 50, volume20: 1_000, line: [], ...over });
const quote = (symbol: string, ltp: number | null, over = {}) => ({ symbol, ltp, ...over }) as DhanLiveQuote;

describe('longer periods', () => {
  it('compare the price now with the earlier close, and say nothing without one', () => {
    expect([moveSince(110, figures(), 'w1'), moveSince(null, figures(), 'w1'), moveSince(110, figures(), 'y1'), moveSince(110, undefined, 'w1')]).toEqual([10, null, null, null]);
    expect([volumeTimes({ volume: 1_700 }, figures()), volumeTimes({ volume: 1_700 }, figures({ volume20: null }))]).toEqual([1.7, null]);
  });
  it('a sector is weighed by market value like its day, and plain when a value is missing', () => {
    const stocks = [quote('A', 110), quote('B', 130), quote('C', 50)];
    const names = { A: figures(), B: figures() };
    const sector = { A: 'Banks', B: 'Banks', C: 'Banks' };
    expect(sectorSince(stocks, sector, names, 'w1', { A: 300, B: 100 }).get('Banks')).toBeCloseTo(15);
    expect(sectorSince(stocks, sector, names, 'w1', { A: 300 }).get('Banks')).toBeCloseTo(20);
    expect(sectorSince(stocks, sector, names, 'y1').size).toBe(0);
  });
  it('a high that was touched today is a new high', () => {
    const sides = daySides([quote('A', 110, { high: 121, low: 100 }), quote('B', 69, { high: 71, low: 69 }), quote('C', null)], { A: figures(), B: figures(), C: figures() });
    expect(sides).toEqual({ highs: { up: 1, down: 1 }, sma50: { up: 1, down: 1 }, sma200: { up: 0, down: 0 } });
  });
});
