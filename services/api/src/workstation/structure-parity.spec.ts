import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STRUCTURE_RULES_VERSION, atr, fairValueGaps, levels, sessionVwap, swingPivots, sweeps, zones, type Candle } from './structure-engine';

/**
 * Structure parity, TypeScript side (Task 3D, 2026-12-22).
 *
 * This engine is a line-for-line port of the sentinel-py watch detectors. The
 * fixture's expected answers were produced by those Python detectors
 * (services/sentinel-py/tests/structure_parity_fixture.py), and
 * tests/test_structure_parity.py checks Python still produces them. Here the
 * same candles go through this engine and must give the same answers, so a
 * change to either side fails CI until the other matches (owner decision 6:
 * no engine merge before parity). The candles are synthetic TEST DATA.
 *
 * Two deliberate differences are accounted for, not hidden:
 *   - a TypeScript zone stops counting touches at its break (Python has no
 *     break), so touches are compared only for zones that are not broken;
 *   - TypeScript stamps sweeps and gaps with the candle time, Python with the
 *     index, so indices are mapped to times;
 *   - when ONE candle sweeps two pools, TypeScript lists them in its level
 *     order (resistance clusters, then support) and Python newest pool first.
 *     The set is identical and no consumer depends on the order (the
 *     evidence asks "was there a sweep", the chart draws each), so sweeps
 *     are compared in (candle, pool) order. Found by this test, 2026-12-22.
 */

interface Expected {
  atr: number;
  pivots: { highs: number[]; lows: number[] };
  levels: Array<{ price: number; support: boolean; lastIndex: number }>;
  sweeps: Array<{ index: number; bullish: boolean; pool: number }>;
  gaps: Array<{ index: number; top: number; bottom: number; bullish: boolean }>;
  zones: Array<{ kind: 'demand' | 'supply'; top: number; bottom: number; baseIndex: number; departureEnd: number; departureAtr: number; touches: number }>;
  sessionVwap: number | null;
}

const fixture = JSON.parse(
  readFileSync(resolve(__dirname, '../../../sentinel-py/tests/fixtures/structure_parity.json'), 'utf8'),
) as { label: string; rules: string; candles: Candle[]; expected: Expected };

const candles = fixture.candles;
const want = fixture.expected;
const a = atr(candles)!;

describe('structure engine parity with the sentinel-py detectors', () => {
  it('reads a labelled TEST DATA fixture written under the same rules version', () => {
    expect(fixture.label).toMatch(/^TEST DATA/);
    expect(fixture.rules).toBe(STRUCTURE_RULES_VERSION);
    expect(candles.length).toBeGreaterThan(100);
  });

  it('ATR', () => {
    expect(a).toBeCloseTo(want.atr, 9);
  });

  it('swing pivots', () => {
    expect(swingPivots(candles)).toEqual(want.pivots);
  });

  it('levels', () => {
    const got = levels(candles, a)
      .map((l) => ({ price: l.price, support: l.support, lastIndex: l.lastIndex }))
      .sort((x, y) => Number(x.support) - Number(y.support) || x.price - y.price);
    expect(got).toHaveLength(want.levels.length);
    got.forEach((l, i) => {
      expect(l.support).toBe(want.levels[i].support);
      expect(l.lastIndex).toBe(want.levels[i].lastIndex);
      expect(l.price).toBeCloseTo(want.levels[i].price, 9);
    });
  });

  it('liquidity sweeps', () => {
    // Same sweeps; when one candle sweeps two pools the two engines list them
    // in a different order (see the header), so both sides are put in
    // (candle, pool price) order before comparing.
    const indexOf = new Map(candles.map((c, i) => [c.t, i]));
    const order = (x: { index: number; pool: number }, y: { index: number; pool: number }) => x.index - y.index || x.pool - y.pool;
    const got = sweeps(candles, a)
      .map((s) => ({ index: indexOf.get(s.at)!, bullish: s.bullish, pool: s.pool }))
      .sort(order);
    const exp = [...want.sweeps].sort(order);
    expect(got).toHaveLength(exp.length);
    got.forEach((s, i) => {
      expect(s.index).toBe(exp[i].index);
      expect(s.bullish).toBe(exp[i].bullish);
      expect(s.pool).toBeCloseTo(exp[i].pool, 9);
    });
  });

  it('fair value gaps', () => {
    const indexOf = new Map(candles.map((c, i) => [c.t, i]));
    const got = fairValueGaps(candles)
      .map((g) => ({ index: indexOf.get(g.at)!, top: g.top, bottom: g.bottom, bullish: g.bullish }))
      .sort((x, y) => x.index - y.index || Number(x.bullish) - Number(y.bullish));
    expect(got).toEqual(want.gaps);
  });

  it('zones (order blocks)', () => {
    const indexOf = new Map(candles.map((c, i) => [c.t, i]));
    const got = zones(candles, a);
    expect(got).toHaveLength(want.zones.length);
    got.forEach((z, i) => {
      const w = want.zones[i];
      expect(z.kind).toBe(w.kind);
      expect(indexOf.get(z.formedAt)).toBe(w.baseIndex);
      expect(z.departureEnd).toBe(w.departureEnd);
      expect(z.top).toBeCloseTo(w.top, 9);
      expect(z.bottom).toBeCloseTo(w.bottom, 9);
      expect(z.departureAtr).toBeCloseTo(w.departureAtr, 9);
      if (z.status !== 'broken') expect(z.touches).toBe(w.touches);
      else expect(z.touches).toBeLessThanOrEqual(w.touches);
    });
  });

  it('session VWAP', () => {
    expect(sessionVwap(candles)).toBeCloseTo(want.sessionVwap!, 9);
  });
});
