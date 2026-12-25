import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { candleTime } from './drawings';
import { barsThrough, mirrored } from './studies/testBars';
import { TEST_MARKETS, testMarket } from './studies/testMarkets';
import { LEAST_BARS, chooseLevels, importantSwings, judgeZone, readLevels, type LevelsRead, type LevelZone, type Side } from './levels';

/** TEST DATA throughout. No price here comes from a market. */
const read = (bars: Candle[], view?: { from: number; to: number }) => {
  const r = readLevels(bars, view);
  if ('tooFew' in r || 'flat' in r) throw new Error('expected levels');
  return r;
};
const of = (r: LevelsRead, side: Side) => r.zones.filter((z) => z.side === side);
const holds = (z: LevelZone, p: number) => p <= z.top + 1.01 && p >= z.bottom - 1.01;

describe('support and resistance are found by themselves', () => {
  it('two tops at one price are one resistance with two turns', () => {
    const top = of(read(testMarket('doubleTop')), 'resistance').find((z) => holds(z, 25_000));
    expect(top?.turns).toHaveLength(2);
    expect(top?.strength).toBe('medium');
  });

  it('three turns make it strong, on either side', () => {
    expect(of(read(testMarket('tripleTop')), 'resistance')[0]?.strength).toBe('strong');
    expect(of(read(testMarket('tripleBottom')), 'support')[0]?.strength).toBe('strong');
  });

  it('a sideways market has one of each, and not one line more in the middle', () => {
    const r = read(testMarket('range'));
    expect(of(r, 'resistance')).toHaveLength(1);
    expect(of(r, 'support')).toHaveLength(1);
    expect(of(r, 'resistance')[0]!.turns.length).toBeGreaterThanOrEqual(3);
    expect(of(r, 'support')[0]!.turns.length).toBeGreaterThanOrEqual(3);
  });

  it.each(TEST_MARKETS)('%s: the lowest and the highest prices on screen are always marked', (m) => {
    const bars = testMarket(m), r = read(bars);
    expect(of(r, 'resistance')[0]).toMatchObject({ outermost: true, top: Math.max(...bars.map((c) => c.high)) });
    expect(of(r, 'support')[0]).toMatchObject({ outermost: true, bottom: Math.min(...bars.map((c) => c.low)) });
  });

  it.each(TEST_MARKETS)('%s: both sides are held to the same standard, so an upside-down chart swaps them', (m) => {
    const bars = testMarket(m), a = read(bars), b = read(mirrored(bars, 49_600));
    const seen = (zones: LevelZone[]) => zones.map((z) => ({ side: z.side, turns: z.turns.map((t) => t.bar), strength: z.strength }));
    const swapped = (zones: LevelZone[]) => seen(zones).map((z) => ({ ...z, side: z.side === 'support' ? 'resistance' : 'support' }));
    expect(seen(of(a, 'support'))).toEqual(swapped(of(b, 'resistance')));
    expect(seen(of(a, 'resistance'))).toEqual(swapped(of(b, 'support')));
    expect(seen(a.broken).length).toBe(b.broken.length);
  });

  it('several resistances at different prices', () => {
    // Tops at 200 and, after a fall, three times at 150.
    const bars = barsThrough([[0, 120], [15, 200], [30, 100], [42, 150], [54, 110], [66, 150], [78, 112], [90, 150], [104, 115]]);
    const zones = of(read(bars), 'resistance');
    expect(zones.some((z) => holds(z, 201))).toBe(true);
    expect(zones.find((z) => holds(z, 151))?.turns).toHaveLength(3);
  });
});

describe('every zone is checked against the bars', () => {
  it.each(TEST_MARKETS)('%s', (m) => {
    const bars = testMarket(m), r = read(bars), last = bars.at(-1)!.close;
    for (const z of r.zones) {
      expect(z.top).toBeGreaterThan(z.bottom);
      for (const t of z.turns) expect(holds(z, z.side === 'support' ? bars[t.bar]!.low : bars[t.bar]!.high), `bar ${t.bar}`).toBe(true);
      // Never on the wrong side of the price.
      if (z.side === 'support') expect(last).toBeGreaterThanOrEqual(z.bottom); else expect(last).toBeLessThanOrEqual(z.top);
    }
    const sorted = [...r.zones].sort((a, b) => a.bottom - b.bottom);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.bottom, 'no two in the same place').toBeGreaterThan(sorted[i - 1]!.top);
  });
});

describe('a zone that was closed through is no level any more', () => {
  // Two tops at 150, then a rise far beyond it.
  const broken = barsThrough([[0, 110], [12, 150], [24, 115], [36, 150], [48, 112], [80, 200], [92, 185]]);

  it('is listed as broken, with the bar that closed beyond it', () => {
    const r = read(broken);
    expect(of(r, 'resistance').some((z) => holds(z, 151))).toBe(false);
    const old = r.broken.find((z) => z.side === 'resistance' && holds(z, 151))!;
    expect(broken[old.brokenAt!]!.close).toBeGreaterThan(old.top);
    expect(broken[old.brokenAt! - 1]!.close).toBeLessThanOrEqual(old.top);
    expect(old.turns).toHaveLength(2);
  });

  it('an old resistance that later holds price is a support, and says what it was', () => {
    const bars = barsThrough([[0, 110], [12, 150], [24, 115], [36, 150], [48, 112], [70, 200], [84, 151], [100, 190]]);
    const s = of(read(bars), 'support').find((z) => holds(z, 150));
    expect(s?.was).toBe('resistance');
    expect(read(bars).broken.find((z) => holds(z, 151))?.retestAt).toBeGreaterThan(70);
  });

  it('turns from before a break do not count when price is back under it', () => {
    const bars = barsThrough([[0, 110], [12, 150], [24, 115], [36, 150], [48, 112], [70, 200], [96, 100], [108, 150], [120, 118]]);
    const z = of(read(bars), 'resistance').find((x) => holds(x, 151));
    expect(z?.turns).toHaveLength(1);
  });

  it('a close beyond it that is taken back within three bars is a false break, and the zone stays', () => {
    const bars = barsThrough([[0, 110], [12, 150], [24, 115], [36, 150], [48, 112], [60, 150], [61, 153], [62, 146], [74, 112]]);
    const r = read(bars), z = judgeZone(bars, 'resistance', 151, 148, r);
    expect(z.brokenAt).toBeNull();
    expect(z.falseBreaks).toBe(1);
  });
});

describe('what one visit is', () => {
  it('bars beside each other that both swing far are one turn, not two', () => {
    const bars = barsThrough([[0, 110], [12, 150], [24, 112], [36, 150], [50, 112]]);
    // The second top falls far within its bar, and the next bar does the same again.
    const twice = bars.map((c, i) => (i === 36 ? { ...c, open: 149, high: 151, low: 138, close: 139 } : i === 37 ? { ...c, open: 140, high: 150.5, low: 138, close: 139 } : c));
    expect(of(read(twice), 'resistance')[0]!.turns.map((t) => t.bar)).toEqual([12, 36]);
  });
});

describe('only the bars on screen count', () => {
  it('nothing from before the view, and no price outside it', () => {
    const bars = barsThrough([[0, 300], [20, 400], [40, 100], [55, 150], [70, 112], [85, 150], [100, 118]]);
    const r = read(bars, { from: candleTime(bars[45]!), to: candleTime(bars.at(-1)!) });
    for (const z of r.zones) { expect(z.top).toBeLessThanOrEqual(152); expect(z.turns.every((t) => t.bar >= 45)).toBe(true); }
  });
  it('too few bars, or a price that did not move, is said and not guessed', () => {
    const bars = testMarket('up');
    expect(readLevels(bars.slice(0, LEAST_BARS - 1))).toEqual({ tooFew: LEAST_BARS - 1 });
    expect(readLevels(bars.map((c) => ({ ...c, open: 100, high: 100, low: 100, close: 100 })))).toEqual({ flat: true });
    expect(readLevels([])).toEqual({ tooFew: 0 });
  });
});

describe('how many are drawn', () => {
  const bars = barsThrough([[0, 120], [15, 200], [30, 100], [42, 150], [54, 110], [66, 150], [78, 112], [90, 150], [104, 115]]);
  it('plain: the outermost and one more at most; by number: as many as there are', () => {
    const r = read(bars);
    expect(chooseLevels(r, 'resistance', { scope: 'main' }).length).toBeLessThanOrEqual(2);
    expect(chooseLevels(r, 'resistance', { scope: 'main', count: 1 })).toEqual([of(r, 'resistance')[0]]);
    expect(chooseLevels(r, 'resistance', { scope: 'major' }).slice(1).every((z) => z.turns.length > 1)).toBe(true);
  });
});

describe('important swings', () => {
  it('finds the highs and the lows of a rise, and names them by the one before', () => {
    const all = importantSwings(testMarket('up'));
    expect(all.filter((s) => s.kind === 'high').length).toBeGreaterThanOrEqual(3);
    expect(all.filter((s) => s.kind === 'low').length).toBeGreaterThanOrEqual(3);
    expect(all.filter((s) => s.up !== null).every((s) => s.up)).toBe(true);
  });
  it.each(TEST_MARKETS)('%s: as many highs upside down as lows the right way up', (m) => {
    const a = importantSwings(testMarket(m)), b = importantSwings(mirrored(testMarket(m), 49_600));
    expect(a.map((s) => [s.index, s.kind])).toEqual(b.map((s) => [s.index, s.kind === 'high' ? 'low' : 'high']));
  });
});
