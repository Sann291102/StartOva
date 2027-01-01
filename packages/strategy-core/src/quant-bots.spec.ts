import { describe, expect, it } from 'vitest';
import { atTheMoney, condor, dayMovePct, debitSpread, decideRange, decideSpread, decideStraddle, expiryMovePct, fourTerms, ivOfStraddle, oneMinuteCheck, rangeOfStraddle, rsi2, stakeDip, stakeSteady, stakeTrend, straddleAt, waitingCost, type Chain } from './quant-bots';

/** NIFTY at 24,000, IV 16%, five days: the example of the owner's four pictures. */
describe('the eight sums give the numbers of the pictures', () => {
  it('moves and straddle', () => {
    expect((dayMovePct(16) / 100) * 24_000).toBeCloseTo(240);
    expect((expiryMovePct(16, 5) / 100) * 24_000).toBeCloseTo(536.7, 0);
    expect(straddleAt(24_000, 16, 5)).toBeCloseTo(432.7, 1);
    expect(rangeOfStraddle(433)).toBeCloseTo(541, 0);
    expect(ivOfStraddle(500, 24_000, 5)).toBeCloseTo(18.5, 1);
    expect(waitingCost(433, 5)).toBeCloseTo(43.3);
  });
  it('the four terms, with and without a fall of IV', () => {
    const g = { delta: 0.45, gamma: 0.0003, theta: -8, vega: 35 };
    expect(fourTerms(g, 200, 2, 0).total).toBeCloseTo(80);
    expect(fourTerms(g, 200, 2, -3).total).toBeCloseTo(-25);
  });
  it('largest loss', () => {
    expect(debitSpread(200, 60)).toEqual({ maxLoss: 60, maxGain: 140 });
    expect(condor(200, 40)).toEqual({ maxLoss: 160, maxGain: 40 });
  });
});

/** Prices that fall with the distance, as real ones do. */
const chain = (daysLeft: number, spot = 24_010, level = 90): Chain => ({
  spot, daysLeft,
  rows: Array.from({ length: 41 }, (_, i) => {
    const strike = 23_000 + i * 50, time = level * Math.exp(-(((strike - spot) / 260) ** 2));
    return { strike, call: Math.max(spot - strike, 0) + time + 1, put: Math.max(strike - spot, 0) + time + 1 };
  }),
});
const rising = Array.from({ length: 120 }, (_, i) => 20_000 + i * 20), falling = [...rising].reverse();

describe('the rules on options', () => {
  it('the range bot sells just outside the range, buys behind it, and the largest loss is right at every ending', () => {
    const d = decideRange(chain(2));
    if (d.act !== 'trade') throw new Error(d.why);
    const range = rangeOfStraddle(atTheMoney(chain(2))!.straddle), sold = d.legs.filter((l) => l.side === 'SELL');
    expect(d.legs.slice(0, 2).every((l) => l.side === 'BUY')).toBe(true);
    for (const l of sold) { const away = Math.abs(l.strike - 24_010); expect(away).toBeGreaterThanOrEqual(range); expect(away).toBeLessThan(range + 50); }
    const ends = Array.from({ length: 300 }, (_, i) => 21_000 + i * 20).map((s) => d.legs.reduce((a, l) => a + (l.side === 'BUY' ? 1 : -1) * (Math.max(l.type === 'CE' ? s - l.strike : l.strike - s, 0) - l.price), 0));
    expect(Math.min(...ends)).toBeCloseTo(-d.maxLoss);
    expect(Math.max(...ends)).toBeCloseTo(d.maxGain!);
  });
  it('waits on another day, without a price, and when nothing comes in', () => {
    expect(decideRange(chain(3)).act).toBe('wait');
    expect(decideRange(chain(2, 24_010, 200)).why).toContain('wider than the bot was tested for');
    expect(decideRange({ ...chain(2), rows: chain(2).rows.filter((r) => r.strike < 24_300) }).act).toBe('wait');
    expect(decideRange({ ...chain(2), rows: chain(2).rows.map((r) => ({ ...r, call: 50, put: 50 })) }).act).toBe('wait');
  });
  it('the spread follows the average and never costs more than 40% of its width', () => {
    for (const [closes, type, way] of [[rising, 'CE', 1], [falling, 'PE', -1]] as const) {
      const d = decideSpread(chain(4), true, closes);
      if (d.act !== 'trade') throw new Error(d.why);
      expect(d.legs.map((l) => [l.type, l.side])).toEqual([[type, 'BUY'], [type, 'SELL']]);
      expect(d.legs[1]!.strike - d.legs[0]!.strike).toBe(200 * way);
      expect(d.maxLoss).toBeLessThanOrEqual(80);
    }
    expect(decideSpread(chain(4), false, rising).act).toBe('wait');
  });
  it('the straddle is bought only when it asks less than the index moved', () => {
    const calm = Array.from({ length: 60 }, (_, i) => 24_000 * (i % 2 ? 1.002 : 1)), wild = Array.from({ length: 60 }, (_, i) => 24_000 * (i % 2 ? 1.03 : 1));
    expect(decideStraddle(chain(4), true, calm).act).toBe('wait');
    expect(decideStraddle(chain(4), true, wild).act).toBe('trade');
  });
  it('without a strike near the index there is no straddle and no check', () => {
    const far = { ...chain(4), spot: 30_000 };
    expect(atTheMoney(far)).toBeNull();
    expect(oneMinuteCheck(far, 12)).toBeNull();
    expect(oneMinuteCheck(chain(4), 12)!.lines.map((l) => l.key)).toEqual(['day', 'expiry', 'own', 'iv', 'real', 'wait']);
  });
});

describe('the rules on the index', () => {
  it('trend', () => { expect(stakeTrend(rising).stake).toBe(1); expect(stakeTrend(falling).stake).toBe(0); });
  it('dip: buys a sharp fall in an up-trend only, and leaves at the recovery', () => {
    const last = rising[rising.length - 1]!, dip = [...rising, last - 150, last - 300];
    expect(rsi2(dip)).toBeLessThan(10);
    expect(stakeDip(dip, 0).stake).toBe(1);
    expect(stakeDip(dip, 1).stake).toBe(1);
    expect(stakeDip([...dip, last + 100], 1).stake).toBe(0);
    expect(stakeDip([...falling, 19_000], 0).stake).toBe(0);
  });
  it('steady: smaller when wild, and a small change is left alone', () => {
    const wild = Array.from({ length: 120 }, (_, i) => 24_000 * (i % 2 ? 1.02 : 1)), { stake } = stakeSteady(wild, 0);
    expect(stake).toBeGreaterThan(0.2); expect(stake).toBeLessThan(0.5);
    expect(stakeSteady(wild, stake - 0.05).stake).toBeCloseTo(stake - 0.05);
  });
});
