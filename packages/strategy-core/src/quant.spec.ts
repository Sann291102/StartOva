import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { breakoutHistory, closeVolatility, ewmaVariance, largestFall, logReturns, pastLosses, quantRead, rangeVolatility, relation, shareRange } from './quant';

/** TEST DATA: made-up daily bars, the same every time. */
function bars(n: number, seed = 7, drift = 0): Candle[] {
  let s = seed, close = 100;
  const random = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  return Array.from({ length: n }, (_, i) => {
    const open = close * (1 + random() * 0.01);
    close = open * (1 + drift + random() * 0.03);
    return { timestamp: new Date(Date.UTC(2026, 0, 1 + i)), open, close, high: Math.max(open, close) * (1 + Math.abs(random()) * 0.01), low: Math.min(open, close) * (1 - Math.abs(random()) * 0.01), volume: 1000 + Math.round(random() * 400) };
  });
}
const flat = (closes: number[], volume = 100): Candle[] => closes.map((c, i) => ({ timestamp: new Date(Date.UTC(2026, 0, 1 + i)), open: c, high: c, low: c, close: c, volume }));

describe('formulas, against numbers worked out by hand', () => {
  it('close to close: two returns of +1% and -1% in turn', () => {
    const closes = [100];
    for (let i = 0; i < 20; i++) closes.push(closes.at(-1)! * Math.exp(i % 2 ? -0.01 : 0.01));
    // Variance of ten +0.01 and ten -0.01 with n - 1 below: 20 * 0.0001 / 19.
    expect(closeVolatility(closes)).toBeCloseTo(100 * Math.sqrt(252 * 0.002 / 19), 8);
    expect(closeVolatility(closes.slice(0, 20))).toBeNull();
  });
  it('the weighted variance of equal moves is that move squared', () => expect(ewmaVariance(Array(40).fill(0.02))).toBeCloseTo(0.0004, 12));
  it('the range of 8 of 10 is wide', () => { const r = shareRange(8, 10)!; expect(r.low).toBeCloseTo(0.49, 2); expect(r.high).toBeCloseTo(0.943, 2); expect(shareRange(0, 0)).toBeNull(); });
  it('a series that moves twice as much as the market has a beta of two', () => {
    const m = logReturns(bars(80).map((c) => c.close)), r = relation(m.map((x) => 2 * x), m)!;
    expect(r.beta).toBeCloseTo(2, 10); expect(r.correlation).toBeCloseTo(1, 10);
    expect(relation(m.slice(0, 20), m.slice(0, 20))).toBeNull();
  });
  it('the worst day in twenty', () => {
    const r = [...Array(95).fill(0.001), -0.05, -0.04, -0.03, -0.02, -0.01];
    expect(pastLosses(r)).toMatchObject({ oneInTwenty: expect.closeTo(1, 8), averageBeyond: expect.closeTo(3, 8), days: 100 });
    expect(pastLosses(r.slice(0, 50))).toBeNull();
  });
  it('the largest fall', () => expect(largestFall([100, 120, 90, 130, 117])).toBeCloseTo(25, 8));
  it('a gap overnight counts in the range formula and is missed by nothing', () => {
    const calm = flat(Array.from({ length: 21 }, () => 100)), jump = calm.map((c, i) => (i % 2 ? { ...c, open: 103, high: 103, low: 103, close: 103 } : c));
    expect(rangeVolatility(calm)).toBeCloseTo(0, 10);
    expect(rangeVolatility(jump)!).toBeGreaterThan(30);
  });
});

describe('the past of breaks', () => {
  it('counts one that held and one that did not', () => {
    const base = Array.from({ length: 20 }, () => 100), candles = flat([...base, ...Array.from({ length: 25 }, () => 105), 115, 114, 112, 110, 108, 104, 104]);
    expect(breakoutHistory(candles, true)).toMatchObject({ cases: 2, held: 1, share: 0.5 });
  });
  it('sets it beside what any other bar did', () => {
    const b = breakoutHistory(bars(300, 11, 0.003), true)!;
    expect(b.usual).toBeGreaterThan(0.5);
    expect(b.range.low).toBeLessThanOrEqual(b.share); expect(b.range.high).toBeGreaterThanOrEqual(b.share);
  });
  it('does not look at bars that are not there yet', () => {
    const all = bars(120), cut = all.slice(0, 100), a = breakoutHistory(cut, true), b = breakoutHistory([...cut], true);
    expect(a).toEqual(b);
    expect((a?.cases ?? 0)).toBeLessThanOrEqual(breakoutHistory(all, true)?.cases ?? 0);
  });
});

describe('one read', () => {
  it('leaves out what too few days cannot say', () => {
    const short = quantRead(bars(30))!;
    expect(short.volatility.percentile).toBeNull(); expect(short.losses).toBeNull(); expect(short.volatility.close20).not.toBeNull();
    expect(quantRead(bars(10))).toBeNull();
  });
  it('leaves out the bars before a split', () => {
    const year = bars(260), split = year.map((c, i) => (i < 100 ? { ...c, open: c.open * 5, high: c.high * 5, low: c.low * 5, close: c.close * 5 } : c));
    const r = quantRead(split)!;
    expect(r).toMatchObject({ days: 160, since: year[100]!.timestamp.toISOString() });
    expect(r.volatility.usualDay).toBeCloseTo(quantRead(year.slice(100))!.volatility.usualDay!, 8);
    expect(quantRead(year)!.since).toBeNull();
  });
  it('is complete on a year', () => {
    const r = quantRead(bars(260), { symbol: 'NIFTY', daily: bars(260, 3) })!;
    expect(r).toMatchObject({ method: 'quant-1', days: 260, market: { symbol: 'NIFTY', days: 259 } });
    expect(JSON.stringify(r)).not.toMatch(/null,"averageBeyond"|NaN/);
    expect(r.volatility.percentile).toBeGreaterThanOrEqual(0);
  });
});
