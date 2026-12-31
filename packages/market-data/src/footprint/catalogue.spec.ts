import { describe, expect, it } from 'vitest';
import { FootprintCatalogue, footprintWords } from './catalogue';
import type { FootprintInstrument } from './recorder';

const DAY = '2026-12-31';
const share = (symbol: string, exchange: 'NSE' | 'BSE' = 'NSE'): FootprintInstrument => ({ key: `${exchange}:${symbol}`, exchange, symbol, name: `${symbol} Ltd`, tickSize: 0.05, instrumentType: 'EQUITY' });
const future = (underlying: string, expiry: string, type: 'INDEX_FUT' | 'STOCK_FUT' = 'INDEX_FUT'): FootprintInstrument => ({ key: `NSE_FNO:${underlying}-${expiry}-FUT`, exchange: 'NSE_FNO', symbol: `${underlying}-${expiry}-FUT`, name: `${underlying} FUT`, tickSize: 0.05, instrumentType: type, underlying, expiry });
const option = (underlying: string, expiry: string, strike: number, optionType: 'CE' | 'PE'): FootprintInstrument => ({ key: `NSE_FNO:${underlying}-${expiry}-${strike}-${optionType}`, exchange: 'NSE_FNO', symbol: `${underlying}-${expiry}-${strike}-${optionType}`, name: `${underlying} ${strike} ${optionType}`, tickSize: 0.05, instrumentType: 'OPTIDX', underlying, expiry, strike, optionType });
const both = (underlying: string, expiry: string, strikes: number[]) => strikes.flatMap((k) => [option(underlying, expiry, k, 'CE'), option(underlying, expiry, k, 'PE')]);

const catalogue = new FootprintCatalogue([
  share('RELIANCE'), share('RELIANCE', 'BSE'), share('ONLYBSE', 'BSE'), share('M&M'),
  future('BANKNIFTY', '2027-02-23'), future('BANKNIFTY', '2027-01-25'), future('RELIANCE', '2027-01-25', 'STOCK_FUT'), future('OLD', '2026-12-24'),
  ...both('BANKNIFTY', '2027-01-25', [62_200, 62_300, 62_400]), ...both('BANKNIFTY', '2027-02-23', [62_300]), ...both('NIFTY', '2027-01-05', [25_000, 25_050]), ...both('NIFTY', '2027-01-12', [25_000]), option('NIFTY', '2026-12-29', 25_000, 'CE'),
]);
const search = (ask: Partial<Parameters<typeof catalogue.search>[0]>, has: string[] = []) => catalogue.search({ day: DAY, ...ask }, (k) => has.includes(k));

describe('the words of a search', () => {
  it('reads a strike with a comma, a day joined to its month, and a strike joined to its side', () => {
    expect(footprintWords('BANKNIFTY 25 Jan 62,300')).toEqual(['BANKNIFTY', '25', 'JAN', '62300']);
    expect(footprintWords(' nifty, 05jan2027 25000ce ')).toEqual(['NIFTY', '05', 'JAN', '2027', '25000', 'CE']);
    expect(footprintWords('m&m')).toEqual(['M&M']);
    expect(footprintWords('   ')).toEqual([]);
  });
});

describe('finding a contract by words', () => {
  it('finds the contract of the owner\'s own search, both sides of it and nothing else', () => {
    const out = search({ kind: 'OPTION', words: 'BANKNIFTY 25 Jan 62,300' });
    expect(out.items.map((i) => i.key)).toEqual(['NSE_FNO:BANKNIFTY-2027-01-25-62300-CE', 'NSE_FNO:BANKNIFTY-2027-01-25-62300-PE']);
    expect(search({ kind: 'OPTION', words: 'banknifty 62300 put jan' }).items.map((i) => i.optionType)).toEqual(['PE']);
  });
  it('puts what is met exactly before what only begins with it', () => {
    // "25" is the day of one contract and the beginning of the strike of others.
    expect(search({ kind: 'OPTION', words: '25' }).items[0]!.underlying).toBe('BANKNIFTY');
    expect(search({ kind: 'OPTION', words: '25' }).matched).toBeGreaterThan(6);
  });
  it('finds what is not collected, and lists collected ones first', () => {
    const second = 'NSE_FNO:NIFTY-2027-01-12-25000-PE';
    expect(search({ kind: 'OPTION', words: 'NIFTY 25000' }, [second]).items[0]!.key).toBe(second);
  });
  it('without a word or a choice it lists only what is collected', () => {
    expect(search({ kind: 'OPTION' }).items).toEqual([]);
    expect(search({ kind: 'SHARE' }, ['NSE:RELIANCE']).items.map((i) => i.key)).toEqual(['NSE:RELIANCE']);
  });
  it('a word that names an underlying stays with it, and one that only begins like it finds the others', () => {
    expect(new Set(search({ kind: 'OPTION', words: 'NIFTY' }).items.map((i) => i.underlying))).toEqual(new Set(['NIFTY']));
    expect(new Set(search({ kind: 'OPTION', words: 'N' }).items.map((i) => i.underlying))).toEqual(new Set(['NIFTY']));
    expect(search({ kind: 'OPTION', words: 'B 62300' }).items[0]!.underlying).toBe('BANKNIFTY');
    // A share may have the name of another one in its own.
    expect(search({ kind: 'SHARE', words: 'LTD' }).matched).toBe(4);
  });
  it('never finds a contract that has ended', () => {
    expect(search({ kind: 'FUTURE', words: 'OLD' }).items).toEqual([]);
    expect(search({ kind: 'OPTION', underlying: 'NIFTY' }).expiries).toEqual(['2027-01-05', '2027-01-12']);
  });
  it('offers the next choice: underlyings, then expiries, then strikes', () => {
    expect(search({ kind: 'OPTION' }).underlyings).toEqual(['BANKNIFTY', 'NIFTY']);
    expect(search({ kind: 'OPTION', underlying: 'BANKNIFTY' }).expiries).toEqual(['2027-01-25', '2027-02-23']);
    expect(search({ kind: 'OPTION', underlying: 'BANKNIFTY', expiry: '2027-01-25' }).strikes).toEqual([62_200, 62_300, 62_400]);
  });
});

describe('finding the instrument of a chart', () => {
  it('a share is itself, on NSE first, and names its future', () => {
    const f = catalogue.find({ symbol: 'reliance' }, DAY);
    expect(f).toMatchObject({ ok: true, insteadOfIndex: false, item: { key: 'NSE:RELIANCE' }, future: { key: 'NSE_FNO:RELIANCE-2027-01-25-FUT' } });
    expect(catalogue.find({ symbol: 'ONLYBSE' }, DAY)).toMatchObject({ ok: true, item: { key: 'BSE:ONLYBSE' }, future: null });
  });
  it('an index has no trades, so it is its nearest future, and that is said', () => {
    expect(catalogue.find({ symbol: 'BANKNIFTY' }, DAY)).toMatchObject({ ok: true, insteadOfIndex: true, item: { expiry: '2027-01-25' } });
    expect(catalogue.find({ symbol: 'BANKNIFTY' }, '2027-01-26')).toMatchObject({ ok: true, item: { expiry: '2027-02-23' } });
  });
  it('an option is exactly the one on the chart, and never a neighbour', () => {
    const ask = { symbol: 'BANKNIFTY', expiry: '2027-01-25', strike: 62_300, side: 'PE' as const };
    expect(catalogue.find(ask, DAY)).toMatchObject({ ok: true, item: { strike: 62_300, optionType: 'PE', expiry: '2027-01-25' }, future: { instrumentType: 'INDEX_FUT' } });
    expect(catalogue.find({ ...ask, strike: 62_350 }, DAY)).toEqual({ ok: false, reason: 'no-contract' });
    expect(catalogue.find({ ...ask, side: undefined }, DAY)).toEqual({ ok: false, reason: 'no-contract' });
  });
  it('says when a contract has ended, and when nothing is known', () => {
    expect(catalogue.find({ key: 'NSE_FNO:NIFTY-2026-12-29-25000-CE' }, DAY)).toEqual({ ok: false, reason: 'expired' });
    expect(catalogue.find({ symbol: 'GOLD' }, DAY)).toEqual({ ok: false, reason: 'unknown' });
    expect(catalogue.find({}, DAY)).toEqual({ ok: false, reason: 'unknown' });
  });
});
