import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOARD_SIZE,
  computeMarketIntel,
  pctChange,
  percentiles,
  rangePosition,
  type FeedQuote,
  type MarketIntelOk,
} from './market-intel';
import { marketDisplayEnabled } from './market-intel.service';

/*
 * TEST DATA. Every price below is a hand-made fixture for these unit tests and
 * describes no real instrument's real session.
 */

const SESSION = '2026-12-18';
const NOW = new Date('2026-12-18T07:00:00.000Z'); // 12:30 IST

let nextId = 1;
function stock(symbol: string, p: { prev: number; open: number; high: number; low: number; ltp: number }, extra: Partial<FeedQuote> = {}): FeedQuote {
  return {
    instrumentId: String(nextId++),
    symbol,
    displayName: `${symbol} TEST`,
    previousClose: p.prev,
    open: p.open,
    high: p.high,
    low: p.low,
    ltp: p.ltp,
    volume: 1000,
    session: SESSION,
    updatedAt: '2026-12-18T06:59:50.000Z',
    ...extra,
  };
}

const nifty = (change: number): FeedQuote => ({
  instrumentId: '13',
  symbol: 'NIFTY',
  displayName: 'Nifty 50',
  previousClose: 100,
  open: 100,
  high: 100 + Math.max(change, 0) + 0.5,
  low: 100 + Math.min(change, 0) - 0.5,
  ltp: 100 + change,
  session: SESSION,
  updatedAt: '2026-12-18T06:59:58.000Z',
});

function ok(r: ReturnType<typeof computeMarketIntel>): MarketIntelOk {
  if (r.status !== 'ok') throw new Error(`expected ok, got ${r.status}`);
  return r;
}

describe('helpers', () => {
  it('computes change and range position, and refuses to guess', () => {
    expect(pctChange(110, 100)).toBeCloseTo(10);
    expect(pctChange(null, 100)).toBeNull();
    expect(rangePosition(105, 110, 100)).toBeCloseTo(0.5);
    expect(rangePosition(100, 100, 100)).toBeNull(); // flat range
    expect(rangePosition(120, 110, 100)).toBe(1); // clamped
  });

  it('gives tied values the same mid-rank percentile, whatever the input order', () => {
    expect(percentiles([1, 2, 3, 4])).toEqual([12.5, 37.5, 62.5, 87.5]);
    expect(percentiles([5, 5, 1])).toEqual([66.66666666666666, 66.66666666666666, 16.666666666666664]);
    expect(percentiles([])).toEqual([]);
  });
});

describe('computeMarketIntel', () => {
  it('counts breadth from the ranked universe only', () => {
    const r = ok(
      computeMarketIntel(
        {
          marketOpen: true,
          indices: [nifty(0.5)],
          stocks: [
            stock('AAA', { prev: 100, open: 101, high: 104, low: 100, ltp: 103.9 }), // up, near high
            stock('BBB', { prev: 100, open: 99, high: 100, low: 96, ltp: 96.1 }), // down, near low
            stock('CCC', { prev: 100, open: 100, high: 101, low: 99, ltp: 100 }), // unchanged
            stock('DDD', { prev: 100, open: 100, high: 103, low: 99, ltp: 102 }), // up
          ],
        },
        NOW,
        SESSION,
      ),
    );
    expect(r.universe).toMatchObject({ total: 4, ranked: 4 });
    expect(r.breadth).toMatchObject({ advancing: 2, declining: 1, unchanged: 1, adRatio: 2, nearHigh: 1, nearLow: 1 });
    expect(r.breadth.distribution).toHaveLength(20);
    expect(r.breadth.distribution.reduce((a, b) => a + b.count, 0)).toBe(4);
    expect(r.session).toBe(SESSION);
    expect(r.sessionLive).toBe(true);
  });

  it('excludes, and counts, every row it cannot rank, instead of estimating it', () => {
    const r = ok(
      computeMarketIntel(
        {
          indices: [nifty(0)],
          stocks: [
            stock('GOOD', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }, { instrumentId: 'same-security' }),
            stock('NOPRICE', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }, { ltp: null }),
            stock('NOPREV', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }, { previousClose: null }),
            stock('NORANGE', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }, { high: null }),
            stock('OLD', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }, { session: '2026-12-17' }),
            stock('ZOMATO', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }),
            stock('DUPE', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }, { instrumentId: 'same-security' }),
            { symbol: '<script>', ltp: 5 }, // not a symbol: dropped before it is counted
            'not an object',
          ] as FeedQuote[],
        },
        NOW,
        SESSION,
      ),
    );
    expect(r.universe.ranked).toBe(1);
    expect(r.universe.excluded).toEqual({
      no_price: 1,
      no_previous_close: 1,
      incomplete_day_range: 1,
      older_session: 1,
      legacy_alias: 1,
      duplicate: 1,
    });
    expect(r.boards.bull.rows.map((x) => x.symbol)).toEqual(['GOOD']);
  });

  it('ranks by evidence count, then the composite, with the inputs attached', () => {
    const r = ok(
      computeMarketIntel(
        {
          indices: [nifty(1)],
          stocks: [
            // Up 3 %, above open, at the high: all four bull checks.
            stock('LEAD', { prev: 100, open: 101, high: 103, low: 100.5, ltp: 103 }),
            // Up 0.5 %: under NIFTY's 1 %, so the relative check fails.
            stock('LAG', { prev: 100, open: 100, high: 101.5, low: 99.5, ltp: 100.5 }),
            // Up 2 % but faded below its open, in the lower part of its range.
            stock('FADE', { prev: 100, open: 104, high: 105, low: 101, ltp: 102 }),
            stock('DOWN', { prev: 100, open: 99, high: 99.5, low: 96, ltp: 96 }),
          ],
        },
        NOW,
        SESSION,
      ),
    );
    const bull = r.boards.bull;
    expect(bull.candidates).toBe(3);
    expect(bull.rows[0].symbol).toBe('LEAD');
    expect(bull.rows[0].evidenceMet).toBe(4);
    expect(bull.rows[0].state).toEqual({ key: 'near-high', label: 'Near day high' });
    expect(bull.rows[0].inputs).toMatchObject({ previousClose: 100, open: 101, high: 103, low: 100.5, ltp: 103, session: SESSION });
    expect(bull.rows[0].changePct).toBe(3);
    expect(bull.rows[0].relativePct).toBe(2);
    const fade = bull.rows.find((x) => x.symbol === 'FADE')!;
    expect(fade.state.key).toBe('below-open');
    expect(fade.evidence.find((e) => e.key === 'open')!.met).toBe(false);
    const lag = bull.rows.find((x) => x.symbol === 'LAG')!;
    expect(lag.evidence.find((e) => e.key === 'relative')!.met).toBe(false);
    expect(bull.fullEvidence).toBe(1);

    expect(r.boards.bear.rows.map((x) => x.symbol)).toEqual(['DOWN']);
    expect(r.boards.bear.rows[0].state.key).toBe('near-low');
    expect(r.stages).toEqual({ scanned: 4, bullCandidates: 3, bearCandidates: 1, fullEvidenceBull: 1, fullEvidenceBear: 1 });
  });

  it('never returns a level, quantity or instruction on a board row', () => {
    const r = ok(
      computeMarketIntel(
        { indices: [nifty(0)], stocks: [stock('AAA', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 })] },
        NOW,
        SESSION,
      ),
    );
    const keys = JSON.stringify(r.boards).toLowerCase();
    for (const word of ['entry', 'stop', 'target', 'quantity', 'qty', '"buy', '"sell']) expect(keys).not.toContain(word);
  });

  it('marks the relative check unknown when NIFTY 50 is from another session', () => {
    const r = ok(
      computeMarketIntel(
        {
          indices: [{ ...nifty(1), session: '2026-12-17' }],
          stocks: [stock('AAA', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 })],
        },
        NOW,
        SESSION,
      ),
    );
    const row = r.boards.bull.rows[0];
    expect(row.relativePct).toBeNull();
    expect(row.evidence.find((e) => e.key === 'relative')!.met).toBeNull();
    expect(row.evidenceTotal).toBe(4);
  });

  it('cuts each board to BOARD_SIZE but keeps the full candidate count', () => {
    const stocks = Array.from({ length: BOARD_SIZE + 10 }, (_, i) =>
      stock(`UP${i}`, { prev: 100, open: 100, high: 110, low: 99, ltp: 100 + (i % 9) + 1 }),
    );
    const r = ok(computeMarketIntel({ indices: [nifty(0)], stocks }, NOW, SESSION));
    expect(r.boards.bull.rows).toHaveLength(BOARD_SIZE);
    expect(r.boards.bull.candidates).toBe(BOARD_SIZE + 10);
    expect(r.boards.bull.rows.map((x) => x.rank)).toEqual(Array.from({ length: BOARD_SIZE }, (_, i) => i + 1));
  });

  it('labels a closed session as not live and flags a frozen feed while the market is open', () => {
    const closed = ok(
      computeMarketIntel({ marketOpen: false, indices: [nifty(0)], stocks: [stock('AAA', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 })] }, NOW, '2026-12-19'),
    );
    expect(closed.sessionLive).toBe(false);
    expect(closed.stale).toBe(false);

    const frozen = ok(
      computeMarketIntel(
        {
          marketOpen: true,
          indices: [nifty(0)],
          stocks: [stock('AAA', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }, { updatedAt: '2026-12-18T06:50:00.000Z' })],
        },
        NOW,
        SESSION,
      ),
    );
    expect(frozen.stale).toBe(true);
  });

  it('reports no ranked universe rather than an empty board when nothing can be ranked', () => {
    const r = computeMarketIntel({ stocks: [stock('AAA', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 }, { ltp: null })] }, NOW, SESSION);
    expect(r).toMatchObject({ status: 'unavailable', reason: 'no_ranked_universe' });
    expect(computeMarketIntel({}, NOW, SESSION)).toMatchObject({ status: 'unavailable' });
  });

  it('orders sectors by their move and reports each against NIFTY 50', () => {
    const sector = (symbol: string, ltp: number): FeedQuote => ({ symbol, displayName: symbol, previousClose: 100, open: 100, high: 103, low: 97, ltp, session: SESSION });
    const r = ok(
      computeMarketIntel(
        {
          indices: [nifty(1)],
          sectors: [sector('NIFTY METAL', 98), sector('NIFTYIT', 102.5), sector('NIFTY FMCG', 100.5)],
          stocks: [stock('AAA', { prev: 100, open: 100, high: 102, low: 99, ltp: 101 })],
        },
        NOW,
        SESSION,
      ),
    );
    expect(r.sectors.map((s) => s.symbol)).toEqual(['NIFTYIT', 'NIFTY FMCG', 'NIFTY METAL']);
    expect(r.sectors[0]).toMatchObject({ changePct: 2.5, relativePct: 1.5 });
    expect(r.indices.map((i) => i.symbol)).toEqual(['NIFTY']);
    expect(r.unavailable.length).toBeGreaterThan(0);
  });
});

describe('marketDisplayEnabled (blueprint D14)', () => {
  it('is on outside production and off in production unless set', () => {
    expect(marketDisplayEnabled({ NODE_ENV: 'development' })).toBe(true);
    expect(marketDisplayEnabled({ NODE_ENV: 'production' })).toBe(false);
    expect(marketDisplayEnabled({ NODE_ENV: 'production', WORKSTATION_MARKET_DISPLAY: 'on' })).toBe(true);
    expect(marketDisplayEnabled({ NODE_ENV: 'development', WORKSTATION_MARKET_DISPLAY: 'off' })).toBe(false);
  });
});

describe('MarketIntelService bridge grace', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('serves the last good snapshot through a short bridge stall, then reports unavailable', async () => {
    const { MarketIntelService, SNAPSHOT_GRACE_MS } = await import('./market-intel.service');
    vi.useFakeTimers();
    const good = { marketOpen: true, stocks: [] };
    const fetch = vi.fn(async () => ({ ok: true, json: async () => good }));
    vi.stubGlobal('fetch', fetch);
    const svc = new MarketIntelService({} as never);
    expect(await svc.feed()).toBe(good);
    const live = await svc.feedMark();
    expect(live.state).toBe('live');
    expect(live.fingerprint).toMatch(/^[0-9a-f]{16}$/);

    fetch.mockImplementation(async () => {
      throw new Error('The operation was aborted due to timeout');
    });
    vi.advanceTimersByTime(10_000);
    expect(await svc.feed()).toBe(good);
    // The live stream says the screen is showing the last good snapshot, not live data.
    expect(await svc.feedMark()).toMatchObject({ state: 'stale', fingerprint: live.fingerprint, asOf: live.asOf });

    vi.advanceTimersByTime(SNAPSHOT_GRACE_MS);
    await expect(svc.feed()).rejects.toThrow('timeout');
    expect(await svc.feedMark()).toMatchObject({ state: 'unavailable', fingerprint: null });
  });

  it('gives the same content the same fingerprint, changed stocks a new one, and ignores commodities', async () => {
    const { MarketIntelService } = await import('./market-intel.service');
    vi.useFakeTimers();
    let body: Record<string, unknown> = { marketOpen: true, stocks: [{ symbol: 'A' }], commodities: [{ ltp: 1 }] };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => body })));
    const svc = new MarketIntelService({} as never);
    const a = await svc.feedMark();
    vi.advanceTimersByTime(5_000);
    expect((await svc.feedMark()).fingerprint).toBe(a.fingerprint);
    // MCX ticks in the evening; the boards do not read commodities, so nothing to announce.
    body = { ...body, commodities: [{ ltp: 2 }] };
    vi.advanceTimersByTime(5_000);
    expect((await svc.feedMark()).fingerprint).toBe(a.fingerprint);
    body = { marketOpen: true, stocks: [{ symbol: 'B' }] };
    vi.advanceTimersByTime(5_000);
    expect((await svc.feedMark()).fingerprint).not.toBe(a.fingerprint);
  });
});
