import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { candleTime, type ChartDrawing, type ZoneDrawing } from '../drawings';
import { STUDY_IDS } from './catalogue';
import { runStudy, type StudyInput } from './run';
import { barsThrough } from './testBars';

const NOW = new Date('2026-12-21T16:00:00Z');
const input = (candles: Candle[], more: Partial<StudyInput> = {}): StudyInput => ({ candles, lastPrice: candles.at(-1)?.close ?? null, drawings: [], fresh: 'live', now: NOW, ...more });
const zigzag = barsThrough([[0, 100], [10, 120], [20, 105], [30, 125], [40, 118]]);

describe('every study', () => {
  it.each(STUDY_IDS)('%s answers in words on an empty chart, and draws nothing', (id) => {
    const r = runStudy(id, input([]));
    expect(r.drawings).toEqual([]);
    expect(r.say.length).toBeGreaterThan(10);
  });

  it.each(STUDY_IDS)('%s draws only under its own name, on bars that exist', (id) => {
    const drawn: ChartDrawing[] = [{ kind: 'level', id: 'x', tag: 'indicator', source: 'support-resistance', direction: 'bullish', price: 122, fromTime: candleTime(zigzag[30]!) }];
    const times = new Set(zigzag.map(candleTime));
    for (const d of runStudy(id, input(zigzag, { drawings: drawn })).drawings) {
      expect(d).toMatchObject({ tag: 'study', source: id });
      if (d.kind === 'note') expect(times.has(d.time)).toBe(true);
      if (d.kind === 'level') expect(times.has(d.fromTime)).toBe(true);
    }
  });
});

describe('the last swing', () => {
  it('is the newest one with five bars on both sides', () => {
    expect(runStudy('swing-low', input(zigzag)).say).toBe('The last swing low is 104, 20 bars ago.');
    expect(runStudy('swing-high', input(zigzag)).say).toBe('The last swing high is 126, 10 bars ago.');
  });
  it('is not called before five bars confirm it', () => {
    const early = barsThrough([[0, 100], [10, 120], [13, 115]]);
    expect(runStudy('swing-high', input(early))).toMatchObject({ drawings: [], say: expect.stringContaining('no swing high') });
  });
});

describe('the day', () => {
  const twoDays = [...barsThrough([[0, 200], [24, 210]], { start: new Date('2026-12-18T03:45:00Z') }), ...barsThrough([[0, 100], [10, 130], [24, 110]])];
  it('counts only the bars of the newest day, by Indian time', () => {
    const r = runStudy('day-high', input(twoDays));
    expect(r.say).toBe('Today’s high so far is 131.');
    expect(r.drawings).toHaveLength(1);
  });
  it('says when prices have stopped', () => expect(runStudy('day-low', input(twoDays, { fresh: 'late' })).say).toContain('may be old'));
  it('does not call an older day today', () => expect(runStudy('day-high', input(twoDays, { now: new Date('2026-12-24T12:00:00Z') })).say).toBe('The newest day here is 21 December. Its high is 131.'));
});

describe('gaps', () => {
  /** A jump from 100 to 110 between the first and the third bar, then wherever the test wants. */
  const after = (...closes: number[]): Candle[] => {
    const base = barsThrough([[0, 100], [3, 100]]);
    const row = [[100, 112], [112, 114], ...closes.map((c, i) => [i ? closes[i - 1]! : 114, c])] as Array<[number, number]>;
    return [...base, ...row.map(([open, close], i): Candle => ({ timestamp: new Date(base.at(-1)!.timestamp.getTime() + (i + 1) * 900_000), open, close, high: Math.max(open, close) + 0.5, low: Math.min(open, close) - 0.5, volume: 1 }))];
  };
  it('open: nothing came back', () => expect(runStudy('gap-filled', input(after(116, 118))).say).toMatch(/^No\. .*has not come back/));
  it('touched, but not through', () => expect(runStudy('gap-filled', input(after(113, 108))).say).toMatch(/^Not fully\./));
  it('filled, with the bar that did it', () => {
    const r = runStudy('gap-filled', input(after(113, 108, 113, 100)));
    expect(r.say).toMatch(/^Yes\. .*4 bars later\.$/);
    expect(r.drawings.map((d) => d.label)).toEqual([expect.stringContaining('Gap'), 'Filled here']);
  });
  it('a rise leaves no gap of a fall', () => expect(runStudy('gaps-down', input(after(116))).say).toContain('No fall'));
});

describe('with an indicator of the chart', () => {
  const n = zigzag.length;
  /** A line that is `before` until bar `k` and `after` from there on. */
  const step = (k: number, before: number, after: number) => Array.from({ length: n }, (_, i) => (i < 5 ? null : i < k ? before : after));

  it('finds the bar where one average went over the other', () => {
    const r = runStudy('average-cross', input(zigzag, { lines: { fast: { EMA: step(30, 100, 110) }, slow: { EMA: step(5, 105, 105) } } }));
    expect(r.say).toBe('The last cross was 10 bars ago: EMA 9 went above EMA 21.');
    expect(r.drawings).toMatchObject([{ kind: 'ring', direction: 'bullish', fromTime: candleTime(zigzag[28]!), toTime: candleTime(zigzag[32]!) }]);
  });
  it('averages that never met have no cross', () => expect(runStudy('average-cross', input(zigzag, { lines: { fast: { EMA: step(5, 1, 1) }, slow: { EMA: step(5, 2, 2) } } })).say).toContain('have not crossed'));
  it('counts every cross of MACD and marks the last two', () => {
    const wave = Array.from({ length: n }, (_, i) => (Math.floor(i / 10) % 2 ? 1 : -1));
    const r = runStudy('macd-cross', input(zigzag, { lines: { macd: { MACD: wave, Signal: Array.from({ length: n }, () => 0) } } }));
    expect(r.say).toBe('4 crosses on this chart. The last was 0 bars ago.');
    expect(r.drawings.map((d) => d.label)).toEqual(['Crossed up', 'Crossed down']);
  });
  it('marks only the newest stretch of RSI above 70, and counts all of them', () => {
    const rsi = Array.from({ length: n }, (_, i) => ([7, 8, 20, 21, 22].includes(i) ? 75 : 50));
    const r = runStudy('rsi-high', input(zigzag, { lines: { rsi: { RSI: rsi } } }));
    expect(r.say).toMatch(/^5 of these 41 bars/);
    expect(r.drawings).toMatchObject([{ startTime: candleTime(zigzag[20]!), endTime: candleTime(zigzag[22]!) }]);
  });
  it('finds the narrowest bands', () => {
    const upper = Array.from({ length: n }, (_, i) => 200 + Math.abs(i - 25)), lower = upper.map(() => 190);
    expect(runStudy('squeeze', input(zigzag, { lines: { bands: { Upper: upper, Lower: lower } } })).say).toMatch(/narrowest 15 bars ago, 10 apart/);
  });
  it('says which way the slope goes, and what ADX is', () => expect(runStudy('trend-strength', input(barsThrough([[0, 200], [40, 100]]), { lines: { adx: { ADX: [31.4] } } })).say).toMatch(/is down. ADX is 31.4..*above it.$/));
});

describe('is the level still good', () => {
  const support = (price: number): ZoneDrawing => ({ kind: 'zone', id: 's', tag: 'indicator', source: 'support-resistance@support', direction: 'bullish', bottom: price, top: price + 3, startTime: candleTime(zigzag[0]!), endTime: null });
  it('asks for a level first', () => expect(runStudy('support-check', input(zigzag)).say).toContain('have not drawn a support'));
  it('holds while no finished bar closed under it', () => {
    const r = runStudy('support-check', input(zigzag, { drawings: [support(110)] }));
    expect(r).toMatchObject({ drawings: [], say: 'Yes, so far. The last finished bar did not close below 110.' });
  });
  it('is broken at the first close under it, and keeps the line', () => {
    const r = runStudy('support-check', input(zigzag, { drawings: [support(122)], fresh: 'closed' }));
    expect(r.say).toMatch(/^No\. A bar closed below 122/);
    expect(r.drawings).toMatchObject([{ kind: 'note', label: 'Broken here', time: candleTime(zigzag[35]!) }]);
  });
  it('does not count the bar that still moves', () => {
    const falling = [...zigzag.slice(0, 36)];
    expect(runStudy('support-check', input(falling, { drawings: [support(122)], now: new Date(falling.at(-1)!.timestamp.getTime() + 60_000) })).say).toMatch(/^Yes/);
  });
});
