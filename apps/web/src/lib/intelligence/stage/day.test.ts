import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHECK_ORDER, CHECK_WORDS, QUESTIONS, marksOf } from './checks';
import { dayOf, leaders, move, nth } from './day';
import { DESK, SLOTS, barY, candlePaths, gridSteps, linePath, scaleOf } from './draw';
import type { StageStock } from './model';
import { headline, marketStory, sectorMiddles, stockStory, turnOf } from './story';

const s = (symbol: string, path: (number | null)[] | null, pct: number, sector: string | null = null) => ({ symbol, name: symbol, path, pct, sector, ltp: 100 + pct, previousClose: 100, low: null, high: null, bars: null, profile: null, state: null, checks: null, open: null }) as StageStock;
const label = (k: number) => `m${k}`;

describe('one day of the stage', () => {
  const day = dayOf([s('A', [1, 2, 3], 3), s('B', [-1, null, -2], -2), s('C', null, 0.5), s('D', [0, 0, 0], 0)], false);

  it('counts only what is known, and places the best first', () => {
    // C has no candles, so it is counted at the last moment alone.
    expect(day.moment(0)).toMatchObject({ up: 1, down: 1, same: 1, middle: 0 });
    expect(day.moment(0).place[2]).toBe(-1);
    expect(day.moment(2)).toMatchObject({ up: 2, down: 1, same: 1, middle: 0.25 });
    expect(day.moment(2).order.map((i) => day.stocks[i]!.symbol)).toEqual(['A', 'C', 'D', 'B']);
  });

  it('keeps the last known move over a missing candle, and leaves the gap in the line', () => {
    expect(day.at(1, 1)).toBe(-1);
    const scale = scaleOf(day, DESK);
    expect(linePath(day, 1, scale, DESK).match(/M/g)!.length).toBeGreaterThan(linePath(day, 0, scale, DESK).match(/M/g)!.length);
  });

  it('adds the latest price as one more moment only while the market is open', () => {
    const live = dayOf([s('A', [1, 2], 5)], true);
    expect([live.last, live.label(1), live.label(2), live.at(0, 2)]).toEqual([2, '09:25', 'Now', 5]);
    expect([day.last, day.label(2)]).toEqual([2, '09:30']);
    expect(dayOf([s('A', null, 1)], false)).toMatchObject({ slots: 0 });
  });

  it('fills the panels inside a filter, and says places and moves in words', () => {
    expect(leaders(day, null).bull.map((x) => x.symbol)).toEqual(['A', 'C']);
    expect(leaders(day, new Set(['C', 'B']))).toMatchObject({ bull: [{ symbol: 'C' }], bear: [{ symbol: 'B' }] });
    expect([1, 2, 3, 11, 21, 112].map(nth)).toEqual(['1st', '2nd', '3rd', '11th', '21st', '112th']);
    expect([move(1.2), move(-0.4), move(0.001), move(null)]).toEqual(['+1.20%', '−0.40%', '0.00%', 'not known']);
  });
});

describe('the story of a day', () => {
  it('finds the turn and names what followed', () => {
    expect(turnOf([0.5, -1, -0.2])).toMatchObject({ at: 1, way: 'down', after: 'part' });
    expect(turnOf([0, 1, 2])).toMatchObject({ way: 'up', after: 'on' });
    expect(turnOf([0, 0.01, 0.02])).toMatchObject({ way: 'flat' });
    expect(turnOf([null, 1])).toBeNull();
    expect(headline(turnOf([0.5, -1, -0.2])!, label, false)).toBe('It opened higher, slid until m1, then won part back');
    expect(headline(turnOf([-0.5, 1, -0.6])!, label, false)).toBe('It opened lower, climbed until m1, then gave it back and more');
    expect(headline(turnOf([0, 1, 2])!, label, true)).toBe('It opened flat and climbed until now');
  });

  it('never tells anybody what to do or what comes next', () => {
    const day = dayOf([s('A', [1, -1, 0.5], 0.5, 'X'), s('B', [1, -1, 0.6], 0.6, 'X'), s('C', [1, 0.5, 2], 2, 'X'), s('D', [0, -2, -1], -1, 'Y'), s('E', [0, -2, -1], -1, 'Y'), s('F', [0, -2, -1.5], -1.5, 'Y')], false);
    const steps = marketStory(day);
    expect(steps.map((x) => x.name)).toEqual(['The start', 'The slide', 'The recovery', 'The exceptions', 'The sectors', 'Your turn']);
    expect(steps.find((x) => x.stocks)!.stocks).toEqual(['C']);
    expect(sectorMiddles(day)[0]).toEqual({ sector: 'X', count: 3, middle: 0.6 });
    const words = [...steps, ...stockStory([1, 2, 1.5], 1.5, false, '1st of 6', label)].map((x) => `${x.title} ${x.text}`).join(' ');
    expect(words).not.toMatch(/\b(buy|sell|should|will|expect|target|entry|stop loss|likely)\b/i);
  });

  it('tells a stock’s own day', () => {
    expect(stockStory([1, 2, 1.5], 1.5, false, '1st of 6', label).pop()!.title).toBe('Above yesterday’s close all day, and 1st of 6 at the end');
    expect(stockStory([1], 1, false, null, label)).toHaveLength(1);
  });
});

describe('the drawing', () => {
  it('has three cards and sixteen tiles on each side, and the bar fits everybody', () => {
    expect(SLOTS.filter((x) => x.side === 'bull' && x.kind === 'tile')).toHaveLength(16);
    expect(SLOTS.filter((x) => x.side === 'bear' && x.kind !== 'tile')).toHaveLength(3);
    expect(barY(DESK, 0, 208)).toBeGreaterThan(DESK.top);
    expect(barY(DESK, 207, 208)).toBeLessThan(DESK.bottom);
    expect(gridSteps(4.3)).toEqual([1, 2, 3, 4]);
  });

  it('draws no candle after the chosen moment', () => {
    const bars = [0, 1, 2].map((t) => ({ t, o: 1, h: 3, l: 0.5, c: 2, v: 1 }));
    const box = { x: 0, y: 0, w: 75, h: 10 };
    const all = candlePaths(bars, (t) => t, 2, box, 0, 4).up;
    expect(candlePaths(bars, (t) => t, 0, box, 0, 4).up.length).toBeLessThan(all.length / 2);
  });
});

describe('the ten checks', () => {
  it('are those of the server, in its order, each in one question', () => {
    const server = readFileSync(fileURLToPath(new URL('../../../../../../services/api/src/workstation/evidence-record.ts', import.meta.url)), 'utf8');
    const keys = Array.from(/CHECK_KEYS = \[([\s\S]*?)\]/.exec(server)![1]!.matchAll(/'(\w+)'/g), (m) => m[1]);
    expect([...CHECK_ORDER]).toEqual(keys);
    expect(QUESTIONS.flatMap((q) => q.keys).sort()).toEqual([...CHECK_ORDER].sort());
    expect(Object.keys(CHECK_WORDS).sort()).toEqual([...CHECK_ORDER].sort());
  });

  it('reads the marks of a card, and nothing from a text of another length', () => {
    expect(marksOf('1101-00111')).toEqual([['pass', 'pass', 'fail', 'pass'], ['pass', 'pass'], ['pass', 'fail', 'not_assessed', 'fail']]);
    expect(marksOf('111')).toBeNull();
    expect(marksOf(null)).toBeNull();
  });
});
