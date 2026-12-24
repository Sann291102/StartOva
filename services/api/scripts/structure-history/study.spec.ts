import { describe, expect, it } from 'vitest';
import { CANDLE_MS, type Candle } from '../../src/workstation/structure-engine';
import type { SideRead, StructureRead } from './engine';
import { CONDITIONS, HOLD_CANDLES, QUESTIONS, Study, twoSided } from './study';

/** Made-up stocks and made-up reads. TEST DATA. */
const quiet: SideRead = { vwap: false, ob: 'none', bos: false, fvg: 'none', sweep: false, retest: 0, state: 'no-zone', zoneFormedAt: null };
const read = (bull: Partial<SideRead> = {}): StructureRead => ({ atr: 1, bull: { ...quiet, ...bull }, bear: quiet });

interface MadeUpStock {
  candles: Candle[];
  reads: StructureRead[];
}
function study(stocks: MadeUpStock[]) {
  const s = new Study();
  for (const { candles } of stocks) s.addToMarket(candles);
  for (const { candles, reads } of stocks) s.addCases(candles, reads);
  return s.table();
}

/** Stocks that wander at random. After a sweep on `sweepAt(stock, day)`, `push` percent is added over the next hour. */
function market(over: { stocks?: number; days?: number; push?: (day: number) => number; drift?: number; hold?: number } = {}): MadeUpStock[] {
  const { stocks = 30, days = 100, push = () => 0, drift = 0, hold = 1 } = over;
  let s = 12_345;
  const rnd = () => (s = (s * 48_271) % 2_147_483_647) / 2_147_483_647;
  return Array.from({ length: stocks }, (_, k): MadeUpStock => {
    const candles: Candle[] = [];
    const reads: StructureRead[] = [];
    let price = 100;
    for (let d = 0; d < days; d++) {
      const start = Date.UTC(2026, 0, 1 + d, 3, 45);
      const at = (k * 7 + d) % 50;
      for (let b = 0; b < 75; b++) {
        const after = b > at && b <= at + HOLD_CANDLES;
        const o = price;
        price *= 1 + ((rnd() - 0.5) * 0.2 + drift + (after ? push(d) / HOLD_CANDLES : 0)) / 100;
        candles.push({ t: start + b * CANDLE_MS, o, h: Math.max(o, price), l: Math.min(o, price), c: price, v: 1 });
        reads.push(read({ sweep: b >= at && b < at + hold }));
      }
    }
    return { candles, reads };
  });
}
const row = (stocks: MadeUpStock[], key: string, side = 'bull') => study(stocks).rows.find((r) => r.key === key && r.side === side)!;

describe('structure history study', () => {
  it('asks each condition once for each side, and counts what it asked', () => {
    expect(study(market({ stocks: 20, days: 5 })).rows).toHaveLength(QUESTIONS);
    expect(QUESTIONS).toBe(CONDITIONS.length * 2);
  });

  it('finds an effect that is really there, in both parts', () => {
    const r = row(market({ push: () => 0.4 }), 'sweep');
    expect(r.verdict).toBe('holds');
    // Measured against the average stock, some of which were pushed in the same hour.
    expect(r.last.averagePct).toBeGreaterThan(0.25);
    expect(r.last.averagePct).toBeLessThan(0.45);
  });

  it('says so when price goes the other way', () => {
    expect(row(market({ push: () => -0.4 }), 'sweep').verdict).toBe('reversed');
  });

  it('shows nothing where there is nothing', () => {
    expect(row(market(), 'sweep').verdict).toBe('not shown');
  });

  it('does not accept an effect that ended before the last part', () => {
    const r = row(market({ push: (d) => (d < 70 ? 0.4 : 0) }), 'sweep');
    expect(r.first.p! * QUESTIONS).toBeLessThan(0.05);
    expect(r.verdict).toBe('not shown');
  });

  it('does not mistake a rising market for a working rule', () => {
    const r = row(market({ drift: 0.05 }), 'sweep');
    expect(Math.abs(r.first.averagePct!)).toBeLessThan(0.1);
    expect(r.verdict).toBe('not shown');
  });

  it('counts a condition once while it goes on, not once per candle', () => {
    const once = row(market({ days: 10 }), 'sweep');
    const long = row(market({ days: 10, hold: 9 }), 'sweep');
    expect(once.first.cases + once.last.cases).toBe(30 * 10);
    expect(long.first.cases + long.last.cases).toBe(30 * 10);
  });

  it('leaves out a case whose hour does not end that day', () => {
    const stocks = market({ days: 1 });
    for (const s of stocks) s.reads = s.reads.map((_, i) => read({ sweep: i === 75 - HOLD_CANDLES }));
    expect(row(stocks, 'sweep').last.cases + row(stocks, 'sweep').first.cases).toBe(0);
    for (const s of stocks) s.reads = s.reads.map((_, i) => read({ sweep: i === 74 - HOLD_CANDLES }));
    expect(row(stocks, 'sweep').last.cases + row(stocks, 'sweep').first.cases).toBe(30);
  });

  it('does not call a handful of stocks the market', () => {
    expect(row(market({ stocks: 19, days: 5 }), 'sweep').first.cases).toBe(0);
  });

  it('knows the bell curve', () => {
    expect(twoSided(1.96)).toBeCloseTo(0.05, 4);
    expect(twoSided(-2.5758)).toBeCloseTo(0.01, 5);
    expect(twoSided(0)).toBeCloseTo(1, 6);
  });
});
