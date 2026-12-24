import { describe, expect, it } from 'vitest';
import { chartsToShow, readPrefs } from './prefs';
import type { FootprintStatus } from './api';

const ins = (key: string): FootprintStatus['instruments'][number] => ({ key, exchange: key.slice(0, 3) as 'NSE', symbol: key.slice(4), name: key, tickSize: 0.05, lastTradeAt: null });
const all = ['NSE:A', 'BSE:A', 'NSE:B', 'BSE:B', 'NSE:C', 'BSE:C'].map(ins);

describe('footprint settings kept in the browser', () => {
  it('starts automatic, at three times', () => expect(readPrefs(null)).toEqual({ charts: [], steps: null, ratio: 3 }));
  it('ignores what it does not know', () => {
    expect(readPrefs('not json')).toEqual({ charts: [], steps: null, ratio: 3 });
    expect(readPrefs(JSON.stringify({ charts: [{ key: 'NSE:A', minutes: 7 }, { key: '<b>', minutes: 5 }, null, { key: 'BSE:A', minutes: 15 }], steps: 3, ratio: 99 }))).toEqual({ charts: [{ key: 'BSE:A', minutes: 15 }], steps: null, ratio: 3 });
  });
});

describe('the four charts', () => {
  it('begin with one company on both exchanges', () => expect(chartsToShow([], all).map((c) => c.key)).toEqual(['NSE:A', 'BSE:A', 'NSE:B', 'NSE:C']));
  it('keep the choice, and replace a stock that is no longer recorded', () => {
    expect(chartsToShow([{ key: 'BSE:C', minutes: 1 }, { key: 'NSE:GONE', minutes: 5 }], all)).toEqual([{ key: 'BSE:C', minutes: 1 }, { key: 'NSE:A', minutes: 5 }, { key: 'BSE:A', minutes: 5 }, { key: 'NSE:B', minutes: 5 }]);
  });
  it('are fewer when fewer are recorded', () => expect(chartsToShow([], all.slice(0, 2))).toHaveLength(2));
});
