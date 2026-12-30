import { describe, expect, it } from 'vitest';
import { blackScholesGreeks, blackScholesPrice } from './black-scholes';
import { resolveLegs } from './learning/payoff';
import type { StrategyLeg } from './learning/types';

/**
 * The expected figures come from a separate implementation (Python, checked against
 * finite differences and put-call parity), not from the function under test.
 * Index at 25,000, strike 25,000, 12 % volatility, 6.5 % rate.
 */
const HOUR = 1 / 8760;
const atm = (hours: number, type: 'call' | 'put') => blackScholesPrice(25_000, 25_000, hours * HOUR, 12, type);

describe('the option price in the last hours', () => {
  it('is known one day before expiry', () => {
    expect(atm(24, 'call')).toBeCloseTo(64.89, 1);
    expect(atm(24, 'put')).toBeCloseTo(60.44, 1);
  });

  it('keeps falling on expiry day', () => {
    expect(atm(6, 'call')).toBeCloseTo(31.88, 1);
    expect(atm(2, 'call')).toBeCloseTo(18.27, 1);
    expect(atm(2, 'put')).toBeCloseTo(17.9, 1);
  });

  it('is the intrinsic value at expiry and after it', () => {
    for (const years of [0, -HOUR]) {
      expect(blackScholesPrice(25_100, 25_000, years, 12, 'call')).toBe(100);
      expect(blackScholesPrice(25_100, 25_000, years, 12, 'put')).toBe(0);
      expect(blackScholesPrice(24_900, 25_000, years, 12, 'put')).toBe(100);
      expect(blackScholesPrice(25_000, 25_000, years, 12, 'call')).toBe(0);
    }
  });
});

describe('the Greeks in the last hours', () => {
  it('shows the gamma and time decay of two hours, not of a day', () => {
    const g = blackScholesGreeks(25_000, 25_000, 2 * HOUR, 12, 'call');
    expect(g.gamma).toBeCloseTo(0.008801, 5);
    expect(g.theta).toBeCloseTo(-110.74, 1);
    expect(g.vega).toBeCloseTo(1.507, 2);
  });

  it('is finite at expiry: the option is a share or nothing', () => {
    expect(blackScholesGreeks(25_100, 25_000, 0, 12, 'call')).toEqual({ delta: 1, gamma: 0, theta: 0, vega: 0 });
    expect(blackScholesGreeks(24_900, 25_000, 0, 12, 'call')).toEqual({ delta: 0, gamma: 0, theta: 0, vega: 0 });
    expect(blackScholesGreeks(24_900, 25_000, 0, 12, 'put')).toEqual({ delta: -1, gamma: 0, theta: 0, vega: 0 });
  });
});

describe('the estimated prices of a strategy', () => {
  it('are lower two hours before expiry than a day before', () => {
    const straddle: StrategyLeg[] = (['CE', 'PE'] as const).map((kind) => ({ action: 'BUY', kind, strike: 'ATM', strikeOffset: 0, ratio: 1, expiry: 'near' }));
    const cost = (hours: number) => resolveLegs(straddle, 25_000, 50, hours * HOUR, 12).reduce((sum, l) => sum + l.premium, 0);
    expect(cost(24)).toBeCloseTo(125.33, 1);
    expect(cost(2)).toBeCloseTo(36.17, 1);
  });
});
