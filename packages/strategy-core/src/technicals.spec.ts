import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { annualisedVolatilityPct, cci, classicPivots, roc, sessionsOnSameSideOfSma, sma, stochasticK, williamsR } from './technicals';

const bar = (i: number, o: number, h: number, l: number, c: number): Candle => ({ timestamp: new Date(Date.UTC(2026, 0, 1 + i)), open: o, high: h, low: l, close: c, volume: 1000 });

describe('research technicals', () => {
  it('sma averages the last period closes, and refuses short input', () => {
    expect(sma([1, 2, 3, 4, 5], 5)).toBe(3);
    expect(sma([1, 2, 3, 4, 5], 2)).toBe(4.5);
    expect(sma([1, 2], 3)).toBeNull();
  });

  it('stochastic %K and Williams %R place the close in the range', () => {
    const candles = [bar(0, 10, 12, 8, 11), bar(1, 11, 14, 10, 13), bar(2, 13, 16, 12, 15)];
    // range 8..16, close 15 → 87.5
    expect(stochasticK(candles, 3)).toBeCloseTo(87.5);
    expect(williamsR(candles, 3)).toBeCloseTo(-12.5);
    expect(stochasticK([bar(0, 5, 5, 5, 5), bar(1, 5, 5, 5, 5)], 2)).toBeNull();
  });

  it('roc is the percent change over the period', () => {
    expect(roc([100, 101, 102, 110], 3)).toBeCloseTo(10);
    expect(roc([100, 110], 3)).toBeNull();
    expect(roc([0, 1, 2, 3], 3)).toBeNull();
  });

  it('cci follows the textbook construction', () => {
    const candles = [bar(0, 1, 2, 0, 1), bar(1, 1, 3, 1, 2), bar(2, 2, 4, 2, 3)];
    // typical 1,2,3 → mean 2, mean deviation 2/3 → (3-2)/(0.015*0.6667) = 100
    expect(cci(candles, 3)).toBeCloseTo(100);
    expect(cci([bar(0, 1, 1, 1, 1), bar(1, 1, 1, 1, 1)], 2)).toBeNull();
  });

  it('classic floor pivots match the formula', () => {
    const p = classicPivots(110, 90, 100);
    expect(p.pivot).toBeCloseTo(100);
    expect(p.r1).toBeCloseTo(110);
    expect(p.s1).toBeCloseTo(90);
    expect(p.r2).toBeCloseTo(120);
    expect(p.s2).toBeCloseTo(80);
    expect(p.r3).toBeCloseTo(130);
    expect(p.s3).toBeCloseTo(70);
  });

  it('annualised volatility is zero for a constant growth rate and null without enough bars', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 100 * 1.01 ** i);
    expect(annualisedVolatilityPct(closes, 20)).toBeCloseTo(0, 6);
    expect(annualisedVolatilityPct(closes.slice(0, 10), 20)).toBeNull();
  });

  it('counts the run of closes on one side of the average', () => {
    const closes = [10, 10, 10, 10, 12, 13, 14];
    expect(sessionsOnSameSideOfSma(closes, 3)).toEqual({ side: 'above', sessions: 3 });
  });
});
