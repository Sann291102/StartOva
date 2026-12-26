import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dateWindows, futureStocks, joinCandles, loadStock, saveStock, savedStocks } from './history';

const HEAD =
  'SEM_EXM_EXCH_ID,SEM_SEGMENT,SEM_SMST_SECURITY_ID,SEM_INSTRUMENT_NAME,SEM_EXPIRY_CODE,SEM_TRADING_SYMBOL,SEM_LOT_UNITS,SEM_CUSTOM_SYMBOL,SEM_EXPIRY_DATE,SEM_STRIKE_PRICE,SEM_OPTION_TYPE,SEM_TICK_SIZE,SEM_EXPIRY_FLAG,SEM_EXCH_INSTRUMENT_TYPE,SEM_SERIES,SM_SYMBOL_NAME';
const future = (exchange: string, symbol: string) => `${exchange},D,9,FUTSTK,0,${symbol},1,x,2026-12-31,0,,5,M,FUTSTK,,x`;
const share = (exchange: string, id: string, symbol: string, series: string) => `${exchange},E,${id},EQUITY,0,${symbol},1,x,,,,5,NA,ES,${series},x`;

describe('stocks of the study', () => {
  it('keeps NSE shares with a future, once each, with the id of the share', () => {
    const csv = [
      HEAD,
      future('NSE', 'RELIANCE-Dec2026-FUT'),
      future('NSE', 'RELIANCE-Jan2027-FUT'),
      future('NSE', 'BAJAJ-AUTO-Dec2026-FUT'),
      future('NSE', 'NOSHARE-Dec2026-FUT'),
      future('BSE', 'ONLYBSE-Dec2026-FUT'),
      future('NSE', '011NSETEST-Dec2026-FUT'),
      share('NSE', '3', '011NSETEST', 'EQ'),
      share('NSE', '2885', 'RELIANCE', 'EQ'),
      share('BSE', '500325', 'RELIANCE', 'A'),
      share('NSE', '16669', 'BAJAJ-AUTO', 'EQ'),
      share('NSE', '1', 'ONLYBSE', 'EQ'),
      share('NSE', '2', 'NOFUTURE', 'EQ'),
    ].join('\r\n');
    expect(futureStocks(csv)).toEqual([
      { symbol: 'BAJAJ-AUTO', securityId: '16669' },
      { symbol: 'RELIANCE', securityId: '2885' },
    ]);
  });

  it('refuses a list whose columns have changed', () => {
    expect(() => futureStocks('A,B\n1,2')).toThrow('SEM_EXM_EXCH_ID');
  });
});

describe('candles of the study', () => {
  it('covers the whole period in calls of at most 90 days, without a hole', () => {
    const w = dateWindows(200, new Date('2026-12-25T00:00:00Z'));
    expect(w).toEqual([
      { fromDate: '2026-06-08', toDate: '2026-09-06' },
      { fromDate: '2026-09-06', toDate: '2026-12-05' },
      // Dhan leaves out the end date, so the last call ends tomorrow.
      { fromDate: '2026-12-05', toDate: '2026-12-26' },
    ]);
  });

  it('joins overlapping answers in order and drops placeholders and candles still forming', () => {
    const at = Date.UTC(2026, 11, 24, 3, 45) / 1000;
    const answer = (ts: number[], volume = 5) => ({
      timestamp: ts,
      open: ts.map(() => 10),
      high: ts.map(() => (volume ? 11 : 10)),
      low: ts.map(() => 10),
      close: ts.map(() => 10),
      volume: ts.map(() => volume),
    });
    const got = joinCandles([answer([at + 300, at + 600]), answer([at, at + 300]), answer([at + 900], 0), answer([at + 1200])], (at + 1300) * 1000);
    expect(got.map((c) => c.t / 1000 - at)).toEqual([0, 300, 600]);
  });

  it('gives back exactly what it saved', () => {
    const folder = mkdtempSync(join(tmpdir(), 'structure-history-'));
    try {
      const candles = [{ t: 1_700_000_000_000, o: 1.05, h: 2.1, l: 0.35, c: 1.15, v: 7 }];
      saveStock(folder, 'M&M', candles);
      expect(savedStocks(folder)).toEqual(['M&M']);
      expect(loadStock(folder, 'M&M')).toEqual(candles);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});
