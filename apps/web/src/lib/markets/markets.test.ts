import { describe, expect, it } from 'vitest';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { toCsv } from '@/lib/csv';
import { ticks } from '@/components/markets/Bubbles';
import { mapStocks } from '@/components/markets/MarketsMap';
import { groupCandles, withToday } from './candles';
import { contractHref, contractName, contractText } from './contracts';
import { addDays, exchangeDay, isDay, move, weeks } from './days';
import { READY, readConditions, writeConditions } from './scans';
import { eachOnce, namesIn, onList, sectorMoves, valueCr } from './stocks';
import { freshnessOf } from './useFreshness';

const quote = (symbol: string, over: Partial<DhanLiveQuote> = {}) => ({ instrumentId: symbol, symbol, displayName: symbol, ltp: 100, changePct: 1, volume: 1_000_000, ...over }) as DhanLiveQuote;

describe('figures from the feed', () => {
  it('counts an instrument with two names once', () => {
    expect(eachOnce([quote('LTIM'), quote('LTM', { instrumentId: 'LTIM' }), quote('TCS')]).map((q) => q.symbol)).toEqual(['LTIM', 'TCS']);
    expect(eachOnce(null)).toEqual([]);
  });
  it('finds a stock of a list under both of its names', () => {
    const feed = [quote('ETERNAL', { instrumentId: '5097' }), quote('ZOMATO', { instrumentId: '5097' }), quote('TCS')];
    expect(Array.from(onList(feed, new Set(['ZOMATO'])))).toEqual(['5097']);
  });
  it('calls a price live only when that price is', () => {
    const at = new Date('2026-12-24T05:00:00Z');
    const of = (state: 'live' | 'closed' | 'none', priceSource: 'live' | 'previous-close', ltp: number | null = 100) => freshnessOf({ state, at }, { ltp, priceSource, updatedAt: at.toISOString() }).state;
    expect([of('live', 'live'), of('live', 'previous-close'), of('closed', 'previous-close'), of('live', 'live', null), of('none', 'live')]).toEqual(['live', 'late', 'closed', 'none', 'none']);
  });
  it('knows no value without a price or a volume', () => {
    expect(valueCr(quote('A'))).toBe(10);
    expect(valueCr(quote('A', { volume: null }))).toBeNull();
    expect(valueCr(quote('A', { ltp: null }))).toBeNull();
  });
  it('averages a sector over known moves only, best first', () => {
    const of = { A: 'Metals', B: 'Metals', C: 'Metals', D: 'Banks', E: 'Energy' };
    const rows = sectorMoves([quote('A', { changePct: 3 }), quote('B', { changePct: -1 }), quote('C', { changePct: null }), quote('D', { changePct: 0 }), quote('E', { changePct: null }), quote('F')], of);
    expect(rows).toEqual([
      { sector: 'Metals', stocks: 3, up: 1, unchanged: 0, down: 1, changePct: 1, basis: 'plain' },
      { sector: 'Banks', stocks: 1, up: 0, unchanged: 1, down: 0, changePct: 0, basis: 'plain' },
      { sector: 'Energy', stocks: 1, up: 0, unchanged: 0, down: 0, changePct: null, basis: null },
    ]);
  });
  it('draws every stock, an unpriced one without a move', () => {
    const tiles = mapStocks([quote('A'), quote('B', { ltp: null, changePct: 5, volume: null })], { A: 'Metals' }, { open: true, preOpen: false, stalled: false, session: null, newest: null });
    expect(tiles).toMatchObject([{ symbol: 'A', sector: 'Metals', changePct: 1, size: 10 }, { symbol: 'B', sector: null, changePct: null }]);
    expect(tiles[1]!.size).toBeGreaterThan(0);
  });
  it('marks an axis with a few round steps that cover the figures', () => {
    expect(ticks(-3.1, 3.2)).toEqual([-4, -2, 0, 2, 4]);
    expect(ticks(0, 0)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });
});

describe('stocks a headline names', () => {
  const stocks = [['RELIANCE', 'Reliance Industries'], ['TITAN', 'Titan Company'], ['INFY', 'Infosys'], ['INDIANB', 'Indian Bank'], ['SAIL', 'Steel Authority of India'], ['TATAMOTORS', 'Tata Motors'], ['M&M', 'Mahindra & Mahindra'], ['BANKINDIA', 'Bank of India'], ['SBIN', 'State Bank of India'], ['BANKBARODA', 'Bank of Baroda']].map(([symbol, displayName]) => ({ symbol: symbol!, displayName: displayName! }));
  it.each([
    ['Reliance Industries posts higher profit', ['RELIANCE']],
    ['Infosys, Tata Motors in focus today', ['INFY', 'TATAMOTORS']],
    ['Mahindra & Mahindra launches a tractor', ['M&M']],
    ['RELIANCE hits a new high', ['RELIANCE']],
    ['Titans of industry meet in Mumbai', []],
    ['Indian Bank deposits grow across lenders', []],
    ['Ships set sail as trade resumes', []],
    ['Subinfosystems opens an office', []],
    ['Bank of England cuts rates', []],
    ['Reserve Bank of India holds repo rate', []],
    ['State Bank of India raises deposit rates', ['SBIN']],
    ['Bank of Baroda Q3 profit up, Bank of India flat', ['BANKBARODA', 'BANKINDIA']],
  ])('%s', (headline, named) => expect(namesIn(stocks)(headline)).toEqual(named));
});

describe('a scan in the address', () => {
  const read = (query: string) => readConditions(new URLSearchParams(query));
  it('comes back as it was written', () => {
    const c = { sector: 'Metals', changeMin: 0, changeMax: 2.5, rangeMax: 20 };
    const address = writeConditions(c);
    expect(address).toMatchObject({ sector: 'Metals', change: '0:2.5', range: ':20', price: null, list: null });
    expect(read(new URLSearchParams(Object.entries(address).filter((e): e is [string, string] => !!e[1])).toString())).toEqual(c);
  });
  it('drops what is not a condition', () => expect(read('change=abc&price=1&gap=:&value=1e9:')).toEqual({}));
  it('has ready scans that are complete and only describe', () => {
    for (const r of READY) {
      expect(Object.keys(read(new URLSearchParams(r.is as Record<string, string>).toString())).length).toBe(Object.keys(r.is).length);
      expect(r.name).not.toMatch(/buy|sell|best|strong|weak|bull|bear/i);
    }
  });
});

describe('days', () => {
  it('moves by day, week and month', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(move('2027-01-31', 'month', 1)).toBe('2027-02-01');
    expect(move('2026-12-24', 'week', -1)).toBe('2026-12-17');
  });
  it('covers whole weeks, so a meeting on a Saturday is asked for', () => {
    expect(weeks('2026-12-27', 'week')).toEqual([['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']]);
    const december = weeks('2026-12-24', 'month');
    expect([december.length, december[0]![0], december[4]![6]]).toEqual([5, '2026-11-30', '2027-01-03']);
    // 1 August 2026 is a Saturday, and its week belongs to the month.
    expect(weeks('2026-08-10', 'month')[0]![0]).toBe('2026-07-27');
  });
  it('reads only real days', () => {
    expect([isDay('2026-02-30'), isDay('2026-02-28'), isDay('x'), isDay(null)]).toEqual([false, true, false, false]);
    expect([exchangeDay('4-Jan-2027'), exchangeDay('24-DEC-2026'), exchangeDay('24-Anf-2026'), exchangeDay(null)]).toEqual(['2027-01-04', '2026-12-24', null, null]);
  });
});

it('puts days together to weeks and months', () => {
  const candle = (day: string, open: number, close: number) => ({ timestamp: new Date(`${day}T00:00:00+05:30`), open, close, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, volume: 10 }) as never;
  const days = [candle('2026-12-24', 10, 12), candle('2026-12-28', 12, 9), candle('2027-01-01', 9, 15)];
  expect(groupCandles(days, 'week')).toMatchObject([{ open: 10, close: 12 }, { open: 12, close: 15, high: 16, low: 8, volume: 20 }]);
  expect(groupCandles(days, 'month')).toMatchObject([{ open: 10, close: 9 }, { open: 9, close: 15 }]);
});

describe('the small daily chart of an index', () => {
  // NIFTY on 1 January 2027 at 11:55 in India, as the bridge sent it: the card said -0.08% beside
  // a chart that ended on the green candle of the day before.
  const noon = Date.parse('2027-01-01T11:55:00+05:30');
  const days = [
    { timestamp: Date.parse('2026-12-30T00:00:00+05:30'), open: 25322.3, high: 25496.3, low: 25027.25, close: 25078.65, volume: 371363332 },
    { timestamp: Date.parse('2026-12-31T00:00:00+05:30'), open: 25113.45, high: 25309.9, low: 25045.1, close: 25309.9, volume: 202000653 },
  ];
  const nifty = quote('NIFTY', { ltp: 25289.65, open: 25206.3, high: 25316.4, low: 25138.8, marketStatus: 'open' });

  it('ends with the candle of today, at the price written above it', () => {
    const shown = withToday(days, nifty, noon);
    expect(shown).toHaveLength(3);
    expect(shown[2]).toMatchObject({ timestamp: new Date('2027-01-01T00:00:00+05:30'), open: 25206.3, high: 25316.4, low: 25138.8, close: 25289.65 });
    expect(shown[1]).toMatchObject({ open: 25113.45, high: 25309.9, low: 25045.1, close: 25309.9 });
  });
  it('adds no candle without a price, or while the exchange is closed', () => {
    for (const q of [undefined, quote('NIFTY', { ltp: null }), { ...nifty, marketStatus: 'closed' as const }]) expect(withToday(days, q, noon)).toHaveLength(2);
    expect(withToday([], nifty, noon)).toEqual([]);
  });
});

it('writes an option contract, and reads what older browsers kept', () => {
  const text = contractText({ strike: 24000, optionType: 'CE', expiry: '2026-12-30' });
  expect(contractName('NIFTY', text)).toBe('NIFTY 24,000 Call, 30 Dec 2026');
  expect(contractHref('NIFTY', text)).toBe('/trade?symbol=NIFTY&strike=24000&type=CE&expiry=2026-12-30');
  const old = contractText({ strike: 100.5, optionType: 'PE', expiry: '30 Dec <W>' });
  expect([old, contractName('X', old), contractHref('X', old)]).toEqual(['100.5 PE 30 Dec W', 'X 100.5 Put, 30 Dec W', '/trade?symbol=X']);
});

it('writes a file a spreadsheet cannot run', () => {
  expect(toCsv(['Name', 'Price'], [['=1+1', 5], ['A, "B"', null], ['-', -2.5]])).toBe('Name,Price\r\n\'=1+1,5\r\n"A, ""B""",\r\n\'-,-2.5');
});
