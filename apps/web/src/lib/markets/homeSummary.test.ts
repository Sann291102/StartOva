import { describe, expect, it } from 'vitest';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { breadthOf, fmtAsOfIst, latestUpdate, rankMovers, rankSectors } from './homeSummary';

function q(symbol: string, over: Partial<DhanLiveQuote> = {}): DhanLiveQuote {
  return {
    instrumentId: symbol,
    symbol,
    displayName: symbol,
    ltp: 100,
    previousClose: 100,
    change: 0,
    changePct: 0,
    open: null,
    high: null,
    low: null,
    close: null,
    bid: null,
    ask: null,
    volume: null,
    priceSource: 'live',
    session: '2026-12-22',
    marketStatus: 'closed',
    updatedAt: null,
    source: 'dhan',
    ...over,
  };
}

describe('breadthOf', () => {
  it('counts up, down and unchanged, and leaves unknown moves out of the count', () => {
    const b = breadthOf([
      q('A', { changePct: 1.2 }),
      q('B', { changePct: -0.4 }),
      q('C', { changePct: 0 }),
      q('D', { changePct: null }),
      q('E', { changePct: Number.NaN }),
    ]);
    expect(b).toEqual({ up: 1, down: 1, unchanged: 1, counted: 3, total: 5 });
  });

  it('is null with no stocks or no known move, rather than 0 up / 0 down', () => {
    expect(breadthOf(null)).toBeNull();
    expect(breadthOf([])).toBeNull();
    expect(breadthOf([q('A', { changePct: null })])).toBeNull();
  });
});

describe('rankSectors', () => {
  const sectors = [
    q('NIFTYIT', { displayName: 'Nifty IT', changePct: 0.09 }),
    q('NIFTY MEDIA', { displayName: 'NIFTY Media', changePct: -2.4 }),
    q('NIFTY PSU BANK', { displayName: 'NIFTY PSU Bank', changePct: 0.01 }),
    q('NIFTY FMCG', { displayName: 'NIFTY FMCG', changePct: null }),
  ];

  it('prefers the NSE sectoral indices, best first, unknown last', () => {
    const r = rankSectors(sectors, null);
    expect(r.basis).toBe('index');
    expect(r.rows.map((x) => [x.name, x.changePct])).toEqual([
      ['IT', 0.09],
      ['PSU Bank', 0.01],
      ['Media', -2.4],
      ['FMCG', null],
    ]);
  });

  it('links an index to its Markets sector, or to the indices list when no stocks are tracked for it', () => {
    const r = rankSectors(sectors, null);
    expect(r.rows.find((x) => x.name === 'IT')?.href).toBe('/markets?sector=it');
    expect(r.rows.find((x) => x.name === 'Media')?.href).toBe('/markets?cat=indices');
  });

  it('falls back to the average of tracked constituents and says so', () => {
    const r = rankSectors(null, [q('TCS', { changePct: 1 }), q('INFY', { changePct: 2 })]);
    expect(r.basis).toBe('constituents');
    const it = r.rows.find((x) => x.key === 'it');
    expect(it?.changePct).toBe(1.5);
    expect(r.rows[0].key).toBe('it');
    // Sectors with no live constituent have no value, never 0.
    expect(r.rows.find((x) => x.key === 'bank')?.changePct).toBeNull();
  });

  it('lists every sector with no value when nothing is live', () => {
    const r = rankSectors(null, null);
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every((x) => x.changePct === null)).toBe(true);
  });
});

describe('rankMovers', () => {
  const stocks = [
    q('A', { changePct: 3, volume: 10 }),
    q('B', { changePct: -2, volume: 500 }),
    q('C', { changePct: 1, volume: null }),
    q('D', { changePct: null, volume: 900 }),
    q('E', { changePct: 0, volume: 0 }),
  ];

  it('ranks gainers and losers by real move only', () => {
    expect(rankMovers(stocks, 'gainers').map((x) => x.symbol)).toEqual(['A', 'C']);
    expect(rankMovers(stocks, 'losers').map((x) => x.symbol)).toEqual(['B']);
  });

  it('ranks most traded by volume, leaving out unknown or zero volume', () => {
    expect(rankMovers(stocks, 'active').map((x) => x.symbol)).toEqual(['D', 'B', 'A']);
  });

  it('honours the limit', () => {
    expect(rankMovers(stocks, 'active', 1).map((x) => x.symbol)).toEqual(['D']);
  });
});

describe('latestUpdate and fmtAsOfIst', () => {
  it('takes the newest timestamp and ignores missing or bad ones', () => {
    const d = latestUpdate([
      q('A', { updatedAt: '2026-12-22T11:30:00.000Z' }),
      q('B', { updatedAt: '2026-12-22T12:51:28.000Z' }),
      q('C', { updatedAt: null }),
      q('D', { updatedAt: 'not a date' }),
    ]);
    expect(d?.toISOString()).toBe('2026-12-22T12:51:28.000Z');
    expect(latestUpdate([q('A')])).toBeNull();
    expect(latestUpdate(null)).toBeNull();
  });

  it('formats in IST', () => {
    expect(fmtAsOfIst(new Date('2026-12-22T12:51:28.000Z'))).toBe('22 Dec, 18:21 IST');
  });
});
