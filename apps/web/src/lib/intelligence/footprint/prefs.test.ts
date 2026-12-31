import { describe, expect, it } from 'vitest';
import { chartsFor, chartsToShow, readPrefs } from './prefs';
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

describe('charts of futures and options', () => {
  const option = { key: 'NSE_FNO:NIFTY-05JAN2027-25000-CE', minutes: 60 };
  it('are still there after the page is loaded again', () => {
    expect(readPrefs(JSON.stringify({ charts: [option, { key: 'BSE_FNO:SENSEX-JAN2027-FUT', minutes: 5 }, { key: 'MCX:GOLD', minutes: 5 }] })).charts).toEqual([option, { key: 'BSE_FNO:SENSEX-JAN2027-FUT', minutes: 5 }]);
  });
  it('the nearest future of each index comes first, where futures are recorded', () => {
    const future = (u: string, expiry: string) => ({ ...ins(`NSE_FNO:${u}-${expiry}-FUT`), exchange: 'NSE_FNO' as const, instrumentType: 'INDEX_FUT' as const, underlying: u, expiry });
    const list = [future('NIFTY', '2027-02-23'), future('NIFTY', '2027-01-25'), future('BANKNIFTY', '2027-01-25'), { ...ins('NSE_FNO:X'), exchange: 'NSE_FNO' as const, instrumentType: 'OPTIDX' as const }, ...all];
    expect(chartsToShow([], list).map((c) => c.key)).toEqual(['NSE_FNO:NIFTY-2027-01-25-FUT', 'NSE_FNO:BANKNIFTY-2027-01-25-FUT', 'NSE:A', 'BSE:A']);
  });
});

describe('the charts of one stock pressed on the stage', () => {
  const s = (symbol: string, sector: string | null, volumeRatio: number | null = 1) => ({ symbol, sector, volumeRatio });
  const stocks = [s('A', 'Banks'), s('B', 'Metals', 9), s('C', 'Banks', 0.5), s('D', 'Banks', 3), s('E', 'Banks', 5), s('F', 'Banks', null), s('X', null)];
  const keys = (symbol: string, list = all) => chartsFor(symbol, stocks, list).map((c) => c.key);

  it('are the stock first, then its sector: recorded ones, then the busiest', () => expect(keys('A')).toEqual(['NSE:A', 'NSE:C', 'NSE:E', 'NSE:D']));
  it('begin with the stock also when it is not recorded', () => expect(keys('E')).toEqual(['NSE:E', 'NSE:A', 'NSE:C', 'NSE:D']));
  it('never borrow from another sector', () => {
    expect(keys('B')).toEqual(['NSE:B']);
    expect(keys('X')).toEqual(['NSE:X']);
    expect(keys('GONE')).toEqual(['NSE:GONE']);
  });
  it('use the other exchange when only that one is recorded', () => expect(keys('A', [ins('BSE:A')])[0]).toBe('BSE:A'));
});

describe('the four charts', () => {
  it('begin with one company on both exchanges', () => expect(chartsToShow([], all).map((c) => c.key)).toEqual(['NSE:A', 'BSE:A', 'NSE:B', 'NSE:C']));
  it('keep the choice, and replace a stock that is no longer recorded', () => {
    expect(chartsToShow([{ key: 'BSE:C', minutes: 1 }, { key: 'NSE:GONE', minutes: 5 }], all)).toEqual([{ key: 'BSE:C', minutes: 1 }, { key: 'NSE:A', minutes: 5 }, { key: 'BSE:A', minutes: 5 }, { key: 'NSE:B', minutes: 5 }]);
  });
  it('are fewer when fewer are recorded', () => expect(chartsToShow([], all.slice(0, 2))).toHaveLength(2));
});
