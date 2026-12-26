import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { FIRST_CHARTS, dayOf, lineNow, placeOfDay, readCharts, readNotes, weekly, withNote, withSymbol, withTime } from './charts';

const day = (d: string, over: Partial<Candle> = {}) => ({ timestamp: new Date(`${d}T00:00:00+05:30`), open: 100, high: 110, low: 90, close: 105, volume: 10, ...over }) as Candle;

describe('weekly candles', () => {
  it('begin on Monday in India and hold the first open and the last close', () => {
    const weeks = weekly([day('2026-12-17', { open: 1 }), day('2026-12-18', { close: 7, high: 200 }), day('2026-12-21', { open: 9, low: 3 }), day('2026-12-24', { close: 8 })]);
    expect(weeks.map((w) => [dayOf(new Date(w.timestamp).getTime()), w.open, w.high, w.low, w.close, w.volume])).toEqual([['2026-12-17', 1, 200, 90, 7, 20], ['2026-12-21', 9, 110, 3, 8, 20]]);
  });
});

describe('a line at the newest candle', () => {
  const times = [1, 2, 3, 6, 7].map((d) => d * 86_400_000);
  const line = (type: string, ...anchors: Array<[number, number]>) => ({ id: 'x', type, anchors: anchors.map(([d, price]) => ({ time: d * 86_400_000, price })) });
  it('is carried on by candles, not by days, so a weekend takes no room', () => {
    expect(lineNow(line('trendline', [1, 100], [3, 104]), times)).toEqual({ value: 108, step: 2, from: times[4] });
    expect(lineNow(line('ray', [3, 104], [1, 100]), times)).toMatchObject({ value: 108, step: 2 });
  });
  it('a level line stays where it is', () => { expect(lineNow(line('hline', [2, 55.555]), times)).toEqual({ value: 55.56, step: 0, from: times[4] }); });
  it('says nothing for an upright line, an end off the candles, a line below zero or another drawing', () => {
    expect([lineNow(line('trendline', [2, 1], [2, 9]), times), lineNow(line('trendline', [0, 1], [2, 9]), times), lineNow(line('trendline', [1, 1], [30, 9]), times), lineNow(line('trendline', [1, 100], [3, 1]), times), lineNow(line('box', [1, 1], [2, 2]), times)]).toEqual([null, null, null, null, null]);
  });
});

describe('replay', () => {
  it('finds the last candle of a day, or of the day before it', () => {
    const times = ['2026-12-23T09:15', '2026-12-23T15:15', '2026-12-24T09:15'].map((t) => Date.parse(`${t}:00+05:30`));
    expect(['2026-01-01', '2026-12-23', '2026-12-24', '2026-12-27'].map((d) => placeOfDay(times, d))).toEqual([0, 1, 2, 2]);
  });
  it('keeps one note for a chart, takes an empty one away and never drops another silently', () => {
    const note = (symbol: string, text: string) => ({ symbol, time: '1D', text, at: '2026-12-26T00:00:00Z' });
    const one = withNote([], note('A', ' first '))!;
    expect(withNote(withNote(one, note('B', 'b'))!, note('A', 'second'))!.map((n) => [n.symbol, n.text])).toEqual([['A', 'second'], ['B', 'b']]);
    expect(withNote(one, note('A', '  '))).toEqual([]);
    const full = Array.from({ length: 11 }, (_, i) => note(`S${i}`, 'x'.repeat(600)));
    expect(withNote(full, note('NEW', 'y'.repeat(600)))).toBeNull();
    expect(readNotes([{ symbol: 'A' }, note('B', 'b'), 5])).toHaveLength(1);
  });
});

describe('several charts', () => {
  it('reads what was kept and repairs what is wrong', () => {
    expect(readCharts(null)).toEqual(FIRST_CHARTS);
    const read = readCharts({ count: 3, charts: [{ symbol: 'TCS', time: '15m' }, { symbol: '<b>', time: '9m' }], together: { symbol: true, time: 'x' } });
    expect([read.count, read.charts.length, read.charts[0], read.charts[1], read.together]).toEqual([4, 8, { symbol: 'TCS', time: '15m' }, FIRST_CHARTS.charts[1], { time: true, pointer: true, symbol: true }]);
  });
  it('changes one chart, or all when they move together', () => {
    expect(withSymbol(FIRST_CHARTS, 1, 'TCS').charts.filter((c) => c.symbol === 'TCS')).toHaveLength(2);
    expect(new Set(withSymbol({ ...FIRST_CHARTS, together: { ...FIRST_CHARTS.together, symbol: true } }, 1, 'TCS').charts.map((c) => c.symbol))).toEqual(new Set(['TCS']));
    expect(withTime({ ...FIRST_CHARTS, together: { ...FIRST_CHARTS.together, time: false } }, 2, '5m').charts.map((c) => c.time).filter((t) => t === '5m')).toHaveLength(1);
  });
});
