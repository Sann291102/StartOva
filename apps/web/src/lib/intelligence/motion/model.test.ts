import { describe, expect, it } from 'vitest';
import {
  angleOf, clockOf, countGroups, eventsAt, groupAt, heightOf, inRange, known, lanesOf, lastExit, leftOut, moneyUntil, polar, sample, sectorsOf, shareUp, spread, streamsOf, thirds,
  type Exit, type Lane, type MoneySector, type MotionStock,
} from './model';

// Made-up stocks, answers worked out by hand.
const exits: Exit[] = [[7, 1, 2], [9, 0, 0.5], [20, -1, 1.1]];
const stock = (symbol: string, over: Partial<MotionStock> = {}): MotionStock => ({
  symbol, name: symbol, sector: null, previousClose: 100, closes: [100, 104, null, 110], behind: false,
  opening: { m30: { high: 110, low: 100, exits: [] }, m15: { missing: 2 } }, before: { unavailable: 'no_day' }, ...over,
});
const lane = (symbol: string, sector: string, e: Exit[] = []): Lane => ({ symbol, name: symbol, sector, high: 2, low: 1, forming: false, exits: e, u: [], behind: false });

describe('time and sides', () => {
  it('a moment is a number of closed candles', () => expect([0, 1, 6, 75].map(clockOf)).toEqual(['09:15', '09:20', '09:45', '15:30']));
  it('a stock is where its last change of side put it, and only after that candle has closed', () => {
    expect([0, 7, 8, 9, 10, 20, 21, 75].map((k) => groupAt(exits, k))).toEqual(['in', 'in', 'up', 'up', 'back', 'back', 'down', 'down']);
    expect([lastExit(exits, 7), lastExit(exits, 10)]).toEqual([null, [9, 0, 0.5]]);
    expect(countGroups([{ exits }, { exits: [] }], 8)).toEqual({ up: 1, down: 0, back: 0, in: 1 });
  });
  it('the newest changes come first, and none from later than the moment', () => {
    const list = eventsAt([{ symbol: 'B', exits }, { symbol: 'A', exits: [[9, 1, null]] as Exit[] }], 10, 2);
    expect(list.map((e) => [e.stock.symbol, e.exit[0]])).toEqual([['A', 9], ['B', 9]]);
  });
  it('a gap keeps the last value there was', () => expect([known([1, null, 3], 2), known([null, 2], 1), known([1, 2], 9)]).toEqual([1, null, 2]));
});

describe('places in a range', () => {
  it('measures a price in ranges', () => {
    expect([100, 105, 110, 120, 90].map((p) => inRange(p, { high: 110, low: 100 }))).toEqual([0, 0.5, 1, 2, -1]);
    expect([99, 100, 101].map((p) => inRange(p, { high: 100, low: 100 }))).toEqual([-0.5, 0.5, 1.5]);
  });
  it('keeps the order, stays on the picture and meets at the edges', () => {
    const at = [-40, -2, -0.01, 0, 0.5, 1, 1.01, 3, 40].map(heightOf);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(at[0]).toBeGreaterThanOrEqual(0);
    expect(at[8]).toBeLessThanOrEqual(1);
    expect(heightOf(0)).toBeCloseTo(heightOf(-1e-9), 6);
    expect(heightOf(1)).toBeCloseTo(heightOf(1 + 1e-9), 6);
  });
  it('a stock without its whole opening is named with the candle that is missing', () => {
    expect(lanesOf([stock('A')], 'm15')).toEqual({ lanes: [], missing: [{ symbol: 'A', at: '09:25' }] });
    expect(lanesOf([stock('A')], 'm30').lanes[0]).toMatchObject({ sector: 'Other', u: [0, 0.4, null, 1], forming: false });
  });
  it('small and unknown sectors stand together at the end', () => {
    const lanes = 'abcdef'.split('').map((s) => lane(s, 'Banks')).concat('ghijk'.split('').map((s) => lane(s, 'Autos')), lane('z', 'Tiny'), lane('m', 'Other'));
    expect(sectorsOf(lanes).map((g) => [g.name, g.lanes.map((l) => l.symbol).join('')])).toEqual([['Banks', 'abcdef'], ['Autos', 'ghijk'], ['Other', 'mz']]);
  });
});

describe('who is not in the picture', () => {
  it('is said in one sentence, by name where they are few', () => {
    expect(leftOut([])).toBeNull();
    expect(leftOut([{ symbol: 'A', reason: 'no_candles' }, { symbol: 'B', reason: 'candles_unreachable' }])).toBe('Left out: A, no candles from the price feed; B, the price feed did not answer.');
    expect(leftOut('abcde'.split('').map((symbol) => ({ symbol, reason: 'not_scanned' as const })).concat({ symbol: 'f', reason: 'older_session' as never }))).toBe('Left out: 6 stocks, not read yet today.');
  });
});

describe('money', () => {
  const sector = (name: string, parts: number[]): MoneySector => ({ name, of: 1, crore: parts.reduce((a, b) => a + b, 0), parts, changePct: 0, stocks: [] });
  it('a stream is as wide as its rupees, and the streams lie on each other without a gap', () => {
    const s = streamsOf([sector('A', [10, 30]), sector('B', [10, 10]), sector('None', [0, 0])], { w: 100, h: 80 }, 25, 20);
    expect(s.map((x) => x.name).sort()).toEqual(['A', 'B']);
    // 40 crore in the widest 15 minutes fill 80 units: two units for a crore.
    expect(s.find((x) => x.name === 'A')!.height).toBeCloseTo(60);
    expect(s.find((x) => x.name === 'B')!.height).toBeCloseTo(20);
    expect(Math.abs(s[0]!.end - s[1]!.end)).toBeCloseTo(40);
    expect(streamsOf([], { w: 100, h: 80 }, 25, 20)).toEqual([]);
  });
  it('labels never lie on each other', () => {
    const at = spread([10, 11, 12, 60], 20);
    for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThan(19.5);
  });
  it('counts only parts that were whole at that moment', () => expect([0, 1, 3, 5, 6, 9].map((k) => moneyUntil([5, 7, 9], k))).toEqual([0, 0, 5, 5, 12, 21]));
});

describe('dial, tide and calm', () => {
  it('the day runs once around the dial', () => {
    // The first candle has a place of 50 degrees, the other 74 share the rest.
    expect([angleOf(0), angleOf(1), angleOf(38), angleOf(75)]).toEqual([-165, -115, 25, 165]);
    const [x, y] = polar(10, 90);
    expect(x).toBeCloseTo(10);
    expect(y).toBeCloseTo(0);
  });
  it('the share of rising stocks counts the unchanged in the whole', () => expect([shareUp([3, 4, 1]), shareUp([0, 0, 0]), shareUp(undefined)]).toEqual([37.5, null, null]));
  it('a third each, calm first, and an even choice of them', () => {
    const all = Array.from({ length: 9 }, (_, i) => ({ symbol: `S${i}`, name: '', sector: null, dayPct: 9 - i, close: 1 }));
    expect(thirds(all).map((t) => t.map((s) => s.dayPct))).toEqual([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
    expect([sample([1, 2, 3], 6), sample([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)]).toEqual([[1, 2, 3], [1, 5, 9]]);
  });
});
