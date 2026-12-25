import { describe, expect, it } from 'vitest';
import { drawnLevels, explainLevel, levelsFor, levelsInWords, levelSource, toLevelDrawings } from './levelDrawings';
import { candleTime } from './drawings';
import { SIDES, judgeZone, readLevels, type LevelsRead } from './levels';
import { price } from './studies/kit';
import { barsThrough } from './studies/testBars';
import { TEST_MARKETS, testMarket } from './studies/testMarkets';
import { runStudy } from './studies/run';
import { appliedLayerNames } from './appliedLayers';

/** TEST DATA. */
const read = (bars: Parameters<typeof readLevels>[0]) => readLevels(bars) as LevelsRead;
const broken = barsThrough([[0, 110], [12, 150], [24, 115], [36, 150], [48, 112], [80, 200], [92, 185]]);

describe('levels on the chart', () => {
  it.each(TEST_MARKETS)('%s: colour by side, a price in every label, and dots on real highs and lows', (m) => {
    const bars = testMarket(m), r = read(bars);
    for (const side of SIDES) {
      const { stand } = levelsFor(r, side, { scope: 'main' }), shapes = toLevelDrawings(stand, bars);
      expect(shapes.length).toBeGreaterThan(0);
      expect(shapes.every((d) => d.source === levelSource(side) && d.direction === (side === 'support' ? 'bullish' : 'bearish'))).toBe(true);
      expect(drawnLevels(shapes).map((d) => d.label?.split(' · ')[0])).toEqual(stand.map((z) => `${side === 'support' ? 'Support' : 'Resistance'} ${price(z.bottom)} to ${price(z.top)}`));
      for (const d of shapes) if (d.kind === 'dots') for (const p of d.points) expect(bars.some((c) => candleTime(c) === p.time && (side === 'support' ? c.low : c.high) === p.price)).toBe(true);
    }
  });
  it('a broken one is grey, ends at the break, and does not count as drawn', () => {
    const { broken: gone } = levelsFor(read(broken), 'resistance', { scope: 'all' }), shapes = toLevelDrawings(gone, broken);
    expect(shapes[0]).toMatchObject({ kind: 'zone', direction: 'neutral', weight: 'weak', endTime: candleTime(broken[gone[0]!.brokenAt!]!) });
    expect(drawnLevels(shapes)).toEqual([]);
  });
  it('the list of what is on the chart names each side', () => {
    const r = read(broken), shapes = SIDES.flatMap((s) => toLevelDrawings(levelsFor(r, s, { scope: 'main' }).stand, broken));
    expect(appliedLayerNames(shapes)).toEqual(['Resistance', 'Support']);
  });
});

describe('levels in words', () => {
  it('says where, how often, what was left out, and that it is about the past', () => {
    const said = levelsInWords(read(broken), SIDES, { scope: 'main' });
    expect(said).toMatch(/^Resistance: .* the highest prices on screen \(/);
    expect(said).toContain('Support: ');
    expect(said).toMatch(/was closed through \d+ bars ago, so I left it out\./);
    expect(said).toMatch(/Nobody knows if it turns there again\.$/);
  });
  it('one side says nothing about the other', () => expect(levelsInWords(read(testMarket('range')), ['resistance'], { scope: 'main' })).not.toMatch(/support/i));
  it('fewer than asked for is said', () => expect(levelsInWords(read(testMarket('range')), ['support'], { scope: 'main', count: 3 })).toContain('You asked for 3; this part of the chart has 1.'));
  it('explains with the bars themselves, the last close and what would end it', () => {
    const bars = testMarket('range'), r = read(bars), z = r.zones.find((x) => x.side === 'resistance')!, said = explainLevel(z, bars, r);
    for (const t of z.turns.slice(-4)) expect(said).toContain(price(t.price));
    expect(said).toContain(`because the last close, ${price(bars.at(-1)!.close)}, is below it`);
    expect(said).toContain(`A close above ${price(z.top)} would end it.`);
  });
  it('a drawn zone that broke since then is no longer called resistance', () => {
    const r = read(broken), old = r.broken.find((z) => z.side === 'resistance')!;
    expect(explainLevel(judgeZone(broken, 'resistance', old.top, old.bottom, r), broken, r)).toMatch(/It no longer counts: a bar closed above/);
  });
  it('never tells anybody to trade', () => {
    for (const m of TEST_MARKETS) { const bars = testMarket(m), r = read(bars); expect([levelsInWords(r, SIDES, { scope: 'all' }), ...r.zones.map((z) => explainLevel(z, bars, r))].join(' ')).not.toMatch(/\b(buy|sell|enter|exit|target|stop|long|short|should|will)\b/i); }
  });
});

describe('the studies that stand on the same levels', () => {
  const ask = (id: Parameters<typeof runStudy>[0], candles: typeof broken) => runStudy(id, { candles, lastPrice: candles.at(-1)!.close, drawings: [], fresh: 'closed', now: new Date('2026-12-26T10:00:00Z') });
  it('a breakout is told with its close, and drawn at its bar', () => {
    const r = ask('breakouts', broken);
    expect(r.say).toMatch(/^Breakout \d+ bars ago: a close at [\d.,]+, above the resistance 151, where price had turned 2 times\./);
    expect(r.drawings.some((d) => d.label === 'Breakout')).toBe(true);
    expect(ask('breakouts', testMarket('range') as typeof broken).drawings).toEqual([]);
  });
  it('swing highs alone, swing lows alone, or both', () => {
    const bars = testMarket('up') as typeof broken;
    expect(ask('swing-highs', bars).say).toMatch(/swing highs, the highest/);
    expect(ask('swing-highs', bars).say).not.toMatch(/low/);
    expect(ask('swing-lows', bars).drawings.every((d) => d.direction === 'bullish')).toBe(true);
    expect(ask('swing-points', bars).drawings.some((d) => d.label?.startsWith('HH '))).toBe(true);
    expect(ask('swing-points', bars).drawings.some((d) => d.label?.startsWith('HL '))).toBe(true);
  });
  it('the story of the chart ends with where its edges are', () => expect(ask('explain', testMarket('up') as typeof broken).say).toMatch(/On the part you see, resistance is .* and support is .*\.$/));
});
