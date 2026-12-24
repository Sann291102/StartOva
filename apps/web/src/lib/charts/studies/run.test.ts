import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { candleTime, type ChartDrawing, type LevelDrawing } from '../drawings';
import { STUDY_IDS } from './catalogue';
import { runStudy, type StudyInput } from './run';
import { barsThrough } from './testBars';

const NOW = new Date('2026-12-21T12:00:00Z');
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

describe('is the level still good', () => {
  const support = (price: number): LevelDrawing => ({ kind: 'level', id: 's', tag: 'indicator', source: 'support-resistance', direction: 'bullish', price, fromTime: candleTime(zigzag[0]!) });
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
    expect(runStudy('support-check', input(falling, { drawings: [support(122)], fresh: 'live' })).say).toMatch(/^Yes/);
  });
});
