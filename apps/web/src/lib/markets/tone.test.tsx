import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { mapFill } from '@startova/ui';
import { byIndustry, SectorList } from '@/components/markets/SectorList';
import { mapSectors, mapStocks } from '@/components/markets/MarketsMap';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { SHORT_SECTORS } from './shortSectors';
import { sectorMoves } from './stocks';
import { OLD_AFTER_MS, counts, newestOf, sectorTone, stockTone, type Moment } from './tone';

/** The sector map: one colour rule, old and missing prices, the sector figure, and every stock drawn. TEST DATA. */
const NOW = Date.parse('2026-12-24T05:00:00Z');
const at = (ms: number) => new Date(ms).toISOString();
const quote = (symbol: string, over: Partial<DhanLiveQuote> = {}) => ({ instrumentId: symbol, symbol, displayName: `Test ${symbol}`, ltp: 100, changePct: 1.5, volume: 1_000_000, priceSource: 'live', session: '2026-12-24', updatedAt: at(NOW), marketStatus: 'open', ...over }) as DhanLiveQuote;
const live: Moment = { open: true, preOpen: false, stalled: false, session: '2026-12-24', newest: NOW, lastSession: false };
const shut: Moment = { ...live, open: false };

describe('the colour of a stock', () => {
  it('follows the change, stronger for a larger one', () => {
    const step = (changePct: number) => stockTone(quote('A', { changePct }), live).step!;
    expect([step(-3), step(-0.2), step(0), step(0.2), step(3)]).toEqual([0, 2, 3, 4, 6]);
  });
  it('is grey while the exchange is shut, and that of the last session when asked', () => {
    expect(stockTone(quote('A'), shut)).toEqual({ why: 'closed', step: null });
    expect(stockTone(quote('A'), { ...shut, lastSession: true })).toEqual({ why: 'live', step: 5 });
  });
  it.each([
    ['of an earlier day', quote('A', { session: '2026-12-22' }), live],
    ['of an earlier day, exchange shut, last colours asked', quote('A', { session: '2026-12-22' }), { ...shut, lastSession: true }],
    ['carried over from the close before', quote('A', { priceSource: 'previous-close' }), live],
    ['much older than the newest', quote('A', { updatedAt: at(NOW - OLD_AFTER_MS - 1) }), live],
    ['in a feed that stands still', quote('A'), { ...live, stalled: true }],
  ] as Array<[string, DhanLiveQuote, Moment]>)('is old: a price %s', (_, q, m) => expect(stockTone(q, m)).toEqual({ why: 'stale', step: null }));
  it('is grey without a price or a known change, never neutral', () => {
    for (const q of [undefined, quote('A', { ltp: null }), quote('A', { changePct: null }), quote('A', { changePct: Number.NaN })]) expect(stockTone(q, live)).toEqual({ why: 'none', step: null });
  });
  it('takes the newest day and time from priced stocks only', () => {
    expect(newestOf([quote('A', { updatedAt: at(NOW - 5) }), quote('B'), quote('C', { ltp: null, session: '2026-12-25', updatedAt: at(NOW + 9) }), quote('D', { session: null, updatedAt: null })])).toEqual({ session: '2026-12-24', newest: NOW });
  });
});

describe('the change of a sector', () => {
  const of = { BIG: 'Banks', SMALL: 'Banks', LOST: 'Banks' };
  const two = [quote('BIG', { changePct: 1 }), quote('SMALL', { changePct: -3 })];
  it('weighs each stock by its market value', () => {
    expect(sectorMoves(two, of, { BIG: 900, SMALL: 100 })[0]).toMatchObject({ changePct: 0.6, basis: 'value', up: 1, down: 1 });
  });
  it('is the plain average, and says so, when a value is missing', () => {
    expect(sectorMoves(two, of, { BIG: 900 })[0]).toMatchObject({ changePct: -1, basis: 'plain' });
  });
  it('leaves out old and missing prices and still counts the stock', () => {
    const all = [...two, quote('LOST', { changePct: 50, session: '2026-12-01' })];
    expect(sectorMoves(all, of, { BIG: 900, SMALL: 100, LOST: 9000 }, (q) => counts(q, live))[0]).toMatchObject({ stocks: 3, changePct: 0.6, basis: 'value' });
    expect(sectorMoves([quote('LOST', { ltp: null, changePct: null })], of, {}, (q) => counts(q, live))[0]).toMatchObject({ stocks: 1, changePct: null, basis: null });
  });
  it('keeps the last figure when the feed stands still, in grey', () => {
    const stalled = { ...live, stalled: true };
    expect(sectorMoves(two, of, {}, (q) => counts(q, stalled))[0]!.changePct).toBe(-1);
    expect(sectorTone(-1, stalled)).toEqual({ why: 'stale', step: null });
  });
});

describe('the pictures', () => {
  const sectorOf = Object.fromEntries(Array.from({ length: 225 }, (_, i) => [`S${i}`, `Sector ${i % 15}`]));
  const stocks = Array.from({ length: 225 }, (_, i) => quote(`S${i}`, i === 7 ? { ltp: null, changePct: null } : { changePct: ((i * 37) % 80) / 10 - 4, ...(i === 8 ? { session: '2026-12-01' } : {}) }));
  const draw = (moment: Moment, open: string | null, list = stocks) => renderToStaticMarkup(<SectorList moves={sectorMoves(list, sectorOf, {}, (q) => counts(q, moment))} stocks={list} sectorOf={sectorOf} industryOf={{}} moment={moment} open={open} onOpen={() => {}} onStock={() => {}} />);

  it('draw every stock once, in the sector it belongs to', () => {
    const tiles = mapStocks(stocks, sectorOf, live);
    expect(new Set(tiles.map((t) => t.symbol)).size).toBe(225);
    for (const s of Array.from(new Set(Object.values(sectorOf)))) {
      const drawn = Array.from(draw(live, s).matchAll(/data-stock="([^"]+)"/g), (m) => m[1]!);
      expect(drawn.sort()).toEqual(Object.keys(sectorOf).filter((k) => sectorOf[k] === s).sort());
      expect(tiles.filter((t) => t.sector === s)).toHaveLength(drawn.length);
    }
  });
  it('give a stock the same colour on the map and in the list, in every state', () => {
    for (const moment of [live, shut, { ...shut, lastSession: true }, { ...live, stalled: true }]) {
      const tiles = new Map(mapStocks(stocks, sectorOf, moment).map((t) => [t.symbol, t]));
      const html = draw(moment, 'Sector 7') + draw(moment, 'Sector 8');
      expect(html.match(/data-stock=/g)).toHaveLength(30);
      for (const m of Array.from(html.matchAll(/data-stock="([^"]+)" data-tone="([^"]+)"[^>]*style="background:([^"]+)"/g))) {
        const t = tiles.get(m[1]!)!;
        expect([m[1], m[2]]).toEqual([t.symbol, t.changePct === null ? 'none' : (t.grey ?? 'live')]);
        expect(m[3]).toBe(mapFill(stockTone(stocks.find((q) => q.symbol === t.symbol), moment).step, t.grey === 'stale'));
      }
    }
  });
  it('change the colour with the next price', () => {
    const before = mapStocks([quote('S1', { changePct: 2.5 })], sectorOf, live)[0]!;
    const html = (changePct: number) => draw(live, 'Sector 1', [quote('S1', { changePct })]);
    expect([before.changePct, html(2.5).includes('--map-6'), html(-2.5).includes('--map-0'), html(-2.5).includes('--map-6')]).toEqual([2.5, true, true, false]);
  });
  it('say in the head how many stocks a sector has and how it moved', () => {
    expect(mapSectors(sectorMoves([quote('S1')], sectorOf), live)).toEqual({ 'Sector 1': { text: '1 stock, +1.50%', background: 'var(--map-5)' } });
  });
  it('show a stock without a sector as not classified', () => expect(draw(live, 'Not classified', [quote('NEWONE')])).toContain('data-stock="NEWONE"'));
  it('put the stocks of a sector under their industries, the strongest first', () => {
    expect(byIndustry([quote('A', { changePct: 1 }), quote('B', { changePct: 2 }), quote('C')], { A: 'Banks', B: 'Banks' }).map(([n, l]) => [n, l.map((q) => q.symbol)])).toEqual([['Banks', ['B', 'A']], ['Other', ['C']]]);
  });
});

it('the short sector names of older links mean every stock there, not five picked ones', () => {
  const is = (key: string, symbol: string, sector: string, industry: string) => SHORT_SECTORS[key]!({ symbol, sector, industry });
  expect([is('bank', 'CUB', 'Financial Services', 'Banks'), is('bank', 'BSE', 'Financial Services', 'Capital Markets')]).toEqual([true, false]);
  expect([is('psu', 'SBIN', 'Financial Services', 'Banks'), is('psu', 'HDFCBANK', 'Financial Services', 'Banks')]).toEqual([true, false]);
  expect([is('auto', 'MOTHERSON', 'Consumer Discretionary', 'Auto Components'), is('auto', 'TITAN', 'Consumer Discretionary', 'Consumer Durables')]).toEqual([true, false]);
  expect(SHORT_SECTORS.it!({ symbol: 'X', sector: undefined, industry: undefined })).toBe(false);
});
