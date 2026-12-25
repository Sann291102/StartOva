import { expect, it } from 'vitest';
import { isShareRow, namesBySecurity, shareStoredPrices, stocksWithFutures } from './names-by-security';

it('gives a tick to every name of its security, and never to another segment', () => {
  const m = (symbol: string, securityId: string, exchangeSegment = 'NSE_EQ') => ({ symbol, securityId, exchangeSegment });
  const names = namesBySecurity([m('ETERNAL', '5097'), m('TCS', '11536'), m('ZOMATO', '5097'), m('GOLD', '5097', 'MCX_COMM')]);
  expect(names.get('NSE_EQ:5097')?.map((x) => x.symbol)).toEqual(['ETERNAL', 'ZOMATO']);
  expect(names.get('NSE_EQ:11536')).toHaveLength(1);
  expect(names.get('MCX_COMM:5097')?.map((x) => x.symbol)).toEqual(['GOLD']);
});

it('hands a stored price to the other name of a security, and changes no stored one', () => {
  const list = [{ symbol: 'ETERNAL', securityId: '5097', exchangeSegment: 'NSE_EQ' }, { symbol: 'ZOMATO', securityId: '5097', exchangeSegment: 'NSE_EQ' }, { symbol: 'TCS', securityId: '1', exchangeSegment: 'NSE_EQ' }];
  const key = (m: { symbol: string }) => `stock:${m.symbol}`;
  const file = { version: 1, quotes: { 'stock:ZOMATO': { ltp: 407.15 } } };
  expect(shareStoredPrices(file, list, key)).toEqual({ version: 1, quotes: { 'stock:ZOMATO': { ltp: 407.15 }, 'stock:ETERNAL': { ltp: 407.15 } } });
  const both = { version: 1, quotes: { 'stock:ZOMATO': { ltp: 1 }, 'stock:ETERNAL': { ltp: 2 } } };
  expect(shareStoredPrices(both, list, key)).toEqual(both);
  expect(shareStoredPrices(null, list, key)).toBeNull();
});

it('keeps a named company that Dhan marks "Other", and no bond, test symbol or fund', () => {
  const named = new Set(['BOSCHLTD', 'TCS']);
  const row = (tradingSymbol: string, instrumentType: string, series: string) => isShareRow({ tradingSymbol, instrumentType, series }, named);
  expect([row('TCS', 'ES', 'EQ'), row('SMALLCO', 'ES', 'BE'), row('BOSCHLTD', 'Other', 'EQ')]).toEqual([true, true, true]);
  expect([row('SGBJUN30', 'Other', 'GB'), row('011NSETEST', 'Other', 'EQ'), row('NIFTYBEES', 'ETF', 'EQ')]).toEqual([false, false, false]);
});

it('takes the F&O stocks from the futures listed now: no index, expired contract, option or test symbol', () => {
  const now = Date.parse('2026-12-25T10:00:00Z');
  const row = (tradingSymbol: string, over = {}) => ({ exchangeSegment: 'NSE_FNO', instrument: 'FUTSTK', tradingSymbol, expiryDate: new Date('2026-12-29'), ...over });
  const rows = [row('CUB-Dec2026-FUT'), row('CUB-Jan2027-FUT'), row('BAJAJ-AUTO-Dec2026-FUT'), row('011NSETEST-Dec2026-FUT'), row('GONE-Nov2026-FUT', { expiryDate: new Date('2026-11-24') }), row('NIFTY-Dec2026-FUT', { instrument: 'FUTIDX' }), row('TCS-Dec2026-3000-CE', { instrument: 'OPTSTK' }), row('NODATE-Dec2026-FUT', { expiryDate: null })];
  expect(stocksWithFutures(rows, (s) => s.replace(/-[A-Z][a-z]{2}\d{4}-.*/, ''), now)).toEqual(['BAJAJ-AUTO', 'CUB']);
});
