import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LADDER_STRIKES_EACH_SIDE,
  chainDescribesClose,
  computePositioning,
  decodeLadder,
  maxPain,
  parseBridgeChain,
  pickSeries,
  type PositioningStrike,
} from './options-positioning';
import { OptionsPositioningSnapshotService, positioningSnapshotEnabled, snapshotSession } from './options-positioning-snapshot.service';
import { ResearchOptionsService } from './research-options.service';

/**
 * Options positioning (Task 3D-2). Every chain here is TEST DATA built in the
 * test; no number is a real market value.
 */

const leg = (oi: number, previousOi = 0, volume = 0) => ({ oi, previousOi, volume, ltp: 1 });

function chainBody(over: Record<string, unknown> = {}) {
  return {
    spot: 102,
    resolvedExpiry: '2026-12-29',
    chainAt: '2026-12-22T10:20:00.000Z',
    strikes: [
      { strike: 100, ce: leg(100, 80, 10), pe: leg(300, 250, 30) },
      { strike: 105, ce: leg(200, 150, 20), pe: leg(100, 120, 10) },
      { strike: 110, ce: leg(400, 300, 40), pe: leg(50, 50, 5) },
    ],
    ...over,
  };
}

describe('parseBridgeChain', () => {
  it('reads strikes, spot, series and chainAt; drops malformed rows', () => {
    const c = parseBridgeChain({
      ...chainBody(),
      strikes: [
        ...chainBody().strikes,
        { strike: 'x', ce: leg(1) },
        { strike: 120, ce: { oi: -5 }, pe: null },
        { strike: 100, ce: leg(999) },
        null,
      ],
    });
    expect(c.spot).toBe(102);
    expect(c.resolvedExpiry).toBe('2026-12-29');
    expect(c.chainAt?.toISOString()).toBe('2026-12-22T10:20:00.000Z');
    expect(c.strikes.map((s) => s.strike)).toEqual([100, 105, 110]);
    expect(c.strikes[0].call?.oi).toBe(100);
  });

  it('treats a zero or missing spot and a bad chainAt as missing, and keeps the fault', () => {
    const c = parseBridgeChain({ spot: 0, strikes: [], chainAt: 'nope', fault: 'rate-limit' });
    expect(c.spot).toBeNull();
    expect(c.chainAt).toBeNull();
    expect(c.resolvedExpiry).toBeNull();
    expect(c.fault).toBe('rate-limit');
  });
});

describe('computePositioning', () => {
  it('computes totals, PCR, max pain and the heaviest strikes over the whole chain', () => {
    const p = computePositioning(parseBridgeChain(chainBody()));
    expect(p.totalCallOi).toBe(700);
    expect(p.totalPutOi).toBe(450);
    expect(p.prevCallOi).toBe(530);
    expect(p.prevPutOi).toBe(420);
    expect(p.callVolume).toBe(70);
    expect(p.putVolume).toBe(45);
    expect(p.pcrOi).toBe(0.6429);
    expect(p.pcrVolume).toBe(0.6429);
    expect(p.maxCallOiStrike).toBe(110);
    expect(p.maxPutOiStrike).toBe(100);
    expect(p.strikeCount).toBe(3);
    // K=100: puts 100·(5)+50·(10)=1000; K=105: calls 100·5 + puts 50·5 = 750; K=110: calls 100·10+200·5=2000.
    expect(p.maxPain).toBe(105);
    expect(p.strikes[0]).toEqual([100, 100, 80, 10, 300, 250, 30]);
  });

  it('stores previous OI as null when the feed published none, so no change is shown', () => {
    const body = chainBody({
      strikes: [
        { strike: 100, ce: leg(100), pe: leg(300) },
        { strike: 105, ce: leg(200), pe: leg(100) },
      ],
    });
    const p = computePositioning(parseBridgeChain(body));
    expect(p.prevCallOi).toBeNull();
    expect(p.prevPutOi).toBeNull();
    expect(p.strikes.every((r) => r[2] === null && r[5] === null)).toBe(true);
    expect(decodeLadder(p.strikes).every((s) => s.callOiChange === null && s.putOiChange === null)).toBe(true);
  });

  it('gives null ratios and no max pain for a chain with no open interest or volume', () => {
    const p = computePositioning(parseBridgeChain(chainBody({ strikes: [{ strike: 100, ce: leg(0), pe: leg(0) }] })));
    expect(p.pcrOi).toBeNull();
    expect(p.pcrVolume).toBeNull();
    expect(p.maxPain).toBeNull();
    expect(p.maxCallOiStrike).toBeNull();
    expect(p.maxPutOiStrike).toBeNull();
  });

  it('keeps the ladder to a window of strikes around spot', () => {
    const strikes = Array.from({ length: 101 }, (_, i) => ({ strike: 1000 + i * 50, ce: leg(10 + i), pe: leg(200 - i) }));
    const p = computePositioning(parseBridgeChain(chainBody({ spot: 3510, strikes })));
    expect(p.strikeCount).toBe(101);
    expect(p.strikes).toHaveLength(2 * LADDER_STRIKES_EACH_SIDE + 1);
    expect(p.strikes[LADDER_STRIKES_EACH_SIDE][0]).toBe(3500);
  });

  it('centres the ladder on max pain when the chain carries no spot', () => {
    const p = computePositioning(parseBridgeChain(chainBody({ spot: null })), 0);
    expect(p.spot).toBeNull();
    expect(p.strikes.map((r) => r[0])).toEqual([105]);
  });
});

describe('maxPain', () => {
  it('is null without open interest, and picks the lower strike on a tie', () => {
    const s: PositioningStrike[] = [
      { strike: 100, call: { oi: 0, prevOi: 0, volume: 0 }, put: null },
      { strike: 110, call: null, put: { oi: 0, prevOi: 0, volume: 0 } },
    ];
    expect(maxPain(s)).toBeNull();
    // K=100 pays the 110 puts 10·10 = 100; K=110 pays the 100 calls 10·10 = 100.
    s[0].call!.oi = 10;
    s[1].put!.oi = 10;
    expect(maxPain(s)).toBe(100);
  });
});

describe('pickSeries and chainDescribesClose', () => {
  it('picks the nearest expiry strictly after the trading date', () => {
    expect(pickSeries(['2026-12-22', '2026-12-29', '2027-01-05', 'bad'], '2026-12-22')).toBe('2026-12-29');
    expect(pickSeries(['2026-12-22'], '2026-12-22')).toBeNull();
    expect(pickSeries([], '2026-12-22')).toBeNull();
  });

  it('accepts only a chain fetched after the 15:30 IST close and before the next 09:00 IST pre-open', () => {
    expect(chainDescribesClose(new Date('2026-12-22T09:59:00Z'), '2026-12-22')).toBe(false);
    expect(chainDescribesClose(new Date('2026-12-22T10:00:00Z'), '2026-12-22')).toBe(true);
    expect(chainDescribesClose(new Date('2026-12-22T20:00:00Z'), '2026-12-22')).toBe(true);
    expect(chainDescribesClose(new Date('2026-12-23T03:29:00Z'), '2026-12-22')).toBe(true);
    expect(chainDescribesClose(new Date('2026-12-23T03:30:00Z'), '2026-12-22')).toBe(false);
    // Thursday 2026-12-24: Christmas and the weekend follow, so its close holds until Monday's pre-open.
    expect(chainDescribesClose(new Date('2026-12-26T12:00:00Z'), '2026-12-24')).toBe(true);
    expect(chainDescribesClose(new Date('2026-12-28T03:30:00Z'), '2026-12-24')).toBe(false);
    expect(chainDescribesClose(null, '2026-12-22')).toBe(false);
  });

  it('snapshots a session from 15:45 IST until 15 minutes before the next pre-open, catching up over holidays', () => {
    expect(snapshotSession(new Date('2026-12-22T10:14:00Z'))).toBeNull();
    expect(snapshotSession(new Date('2026-12-22T10:15:00Z'))).toBe('2026-12-22');
    expect(snapshotSession(new Date('2026-12-22T18:45:00Z'))).toBe('2026-12-22');
    expect(snapshotSession(new Date('2026-12-23T03:14:00Z'))).toBe('2026-12-22');
    expect(snapshotSession(new Date('2026-12-23T03:15:00Z'))).toBeNull();
    // Christmas (Friday) and the weekend after Thursday 2026-12-24.
    expect(snapshotSession(new Date('2026-12-25T12:00:00Z'))).toBe('2026-12-24');
    expect(snapshotSession(new Date('2026-12-27T12:00:00Z'))).toBe('2026-12-24');
    expect(snapshotSession(new Date('2026-12-28T05:00:00Z'))).toBeNull();
  });

  it('is off unless OPTIONS_POSITIONING_SNAPSHOT=on', () => {
    expect(positioningSnapshotEnabled({})).toBe(false);
    expect(positioningSnapshotEnabled({ OPTIONS_POSITIONING_SNAPSHOT: 'ON' })).toBe(true);
    expect(positioningSnapshotEnabled({ OPTIONS_POSITIONING_SNAPSHOT: 'yes' })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The daily job, against a stubbed bridge and an in-memory table.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown> & { symbol: string; tradingDate: string };

function fakePrisma(rows: Row[] = []) {
  return {
    rows,
    optionPositioningSnapshot: {
      findMany: vi.fn(async ({ where }: { where: { tradingDate?: string; symbol?: string } }) =>
        rows.filter((r) => (!where.tradingDate || r.tradingDate === where.tradingDate) && (!where.symbol || r.symbol === where.symbol)),
      ),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        let count = 0;
        for (const d of data) {
          if (rows.some((r) => r.symbol === d.symbol && r.tradingDate === d.tradingDate)) continue;
          rows.push(d);
          count++;
        }
        return { count };
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
  };
}

const QUOTES = {
  marketOpen: false,
  indices: [{ symbol: 'NIFTY', ltp: 100 }],
  stocks: [
    { symbol: 'AAA', ltp: 10, instrumentId: 'a' },
    { symbol: 'BBB', ltp: 20, instrumentId: 'b' },
  ],
};

function bridge(routes: Record<string, unknown | ((url: URL) => unknown)>) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: { headers?: Record<string, string> }) => {
      const url = new URL(input);
      calls.push(`${url.pathname}${url.search}`);
      expect(init?.headers?.['x-startova-caller']).toBe('research-options');
      if (url.pathname === '/optionchain') expect(url.searchParams.get('stream')).toBe('0');
      const key = url.pathname === '/quotes' ? '/quotes' : `${url.pathname}?${url.searchParams.get('symbol')}`;
      const r = routes[key];
      if (r === undefined) return new Response('{}', { status: 404 });
      const body = typeof r === 'function' ? (r as (u: URL) => unknown)(url) : r;
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  return calls;
}

function service(prisma = fakePrisma()) {
  const leader = { isLeader: () => true, register: vi.fn() };
  const svc = new OptionsPositioningSnapshotService(prisma as never, leader as never);
  const waits: number[] = [];
  svc.gapMs = 10_000;
  svc.sleep = async (ms) => {
    waits.push(ms);
  };
  return { svc, prisma, waits };
}

describe('OptionsPositioningSnapshotService', () => {
  afterEach(() => vi.unstubAllGlobals());

  const DATE = '2026-12-22';
  const expiries = { expiries: ['2026-12-29', '2027-01-05'] };

  it('stores one row per symbol with listed options, and remembers symbols without', async () => {
    const calls = bridge({
      '/quotes': QUOTES,
      '/optionchain/expirylist?NIFTY': expiries,
      '/optionchain/expirylist?AAA': expiries,
      '/optionchain/expirylist?BBB': { expiries: [] },
      '/optionchain?NIFTY': chainBody(),
      '/optionchain?AAA': chainBody(),
      // What the bridge answers for a symbol with no live series.
      '/optionchain?BBB': { spot: null, strikes: [], resolvedExpiry: null },
    });
    const { svc, prisma, waits } = service();
    const r = await svc.pass(DATE);
    expect(r).toEqual({ stored: 2, pending: 0, stoppedOn: null });
    expect(prisma.rows.map((x) => x.symbol).sort()).toEqual(['AAA', 'NIFTY']);
    const nifty = prisma.rows.find((x) => x.symbol === 'NIFTY')!;
    expect(nifty).toMatchObject({ tradingDate: DATE, expiry: '2026-12-29', pcrOi: 0.6429, maxPain: 105, ruleVersion: 'options-positioning-v1' });
    expect(calls).toContain('/optionchain?symbol=NIFTY&expiry=2026-12-29&stream=0');
    expect(prisma.optionPositioningSnapshot.deleteMany).toHaveBeenCalledTimes(1);
    // Every chain call after the first waited for the gap.
    const chainCalls = calls.filter((c) => c.startsWith('/optionchain')).length;
    expect(waits).toHaveLength(chainCalls - 1);
    expect(waits.every((w) => w > 9_000 && w <= 10_000)).toBe(true);
  });

  it('skips symbols already stored for the day', async () => {
    const calls = bridge({
      '/quotes': QUOTES,
      '/optionchain/expirylist?BBB': expiries,
      '/optionchain?BBB': chainBody(),
    });
    const { svc, prisma } = service(fakePrisma([{ symbol: 'NIFTY', tradingDate: DATE }, { symbol: 'AAA', tradingDate: DATE }]));
    const r = await svc.pass(DATE);
    expect(r.stored).toBe(1);
    expect(calls.filter((c) => c.includes('NIFTY') || c.includes('AAA'))).toEqual([]);
    expect(prisma.rows).toHaveLength(3);
  });

  it('refuses a chain fetched during the session, a rolled series, or a faulted read, and leaves them pending', async () => {
    bridge({
      '/quotes': QUOTES,
      '/optionchain/expirylist?NIFTY': expiries,
      '/optionchain/expirylist?AAA': expiries,
      '/optionchain/expirylist?BBB': { expiries: [], fault: 'rate-limit' },
      '/optionchain?NIFTY': chainBody({ chainAt: '2026-12-22T09:50:00.000Z' }),
      '/optionchain?AAA': chainBody({ resolvedExpiry: '2027-01-05' }),
    });
    const { svc, prisma } = service();
    const r = await svc.pass(DATE);
    expect(r.stored).toBe(0);
    expect(r.pending).toBe(3);
    expect(prisma.rows).toHaveLength(0);
    expect(prisma.optionPositioningSnapshot.deleteMany).not.toHaveBeenCalled();
  });

  it('gives up on a symbol after three failed attempts in a day', async () => {
    bridge({
      '/quotes': { ...QUOTES, indices: [], stocks: [QUOTES.stocks[0]] },
      '/optionchain/expirylist?AAA': expiries,
      '/optionchain?AAA': chainBody({ chainAt: null }),
    });
    const { svc } = service();
    expect((await svc.pass(DATE)).pending).toBe(1);
    expect((await svc.pass(DATE)).pending).toBe(1);
    expect((await svc.pass(DATE)).pending).toBe(0);
  });

  it('stops the pass on a Dhan credential fault without using up attempts', async () => {
    const calls = bridge({
      '/quotes': QUOTES,
      '/optionchain/expirylist?NIFTY': { expiries: [], fault: 'auth', needsOperator: true },
    });
    const { svc, prisma } = service();
    const r = await svc.pass(DATE);
    expect(r.stoppedOn).toBe('credential');
    expect(calls.filter((c) => c.startsWith('/optionchain'))).toHaveLength(1);
    expect(prisma.rows).toHaveLength(0);
    expect(r.pending).toBe(3);
  });

  it('reuses the previous stock\'s series, reading a stock\'s own list only when that series is not listed for it', async () => {
    const calls = bridge({
      '/quotes': { ...QUOTES, indices: [], stocks: [...QUOTES.stocks, { symbol: 'CCC', ltp: 5, instrumentId: 'c' }] },
      '/optionchain/expirylist?AAA': expiries,
      '/optionchain/expirylist?CCC': { expiries: ['2027-01-05'] },
      '/optionchain?AAA': chainBody(),
      '/optionchain?BBB': chainBody(),
      // CCC lists only the later series, so the bridge rolls the shared one to it.
      '/optionchain?CCC': chainBody({ resolvedExpiry: '2027-01-05' }),
    });
    const { svc, prisma } = service();
    const r = await svc.pass(DATE);
    expect(r.stored).toBe(3);
    expect(calls.filter((c) => c.includes('expirylist'))).toEqual(['/optionchain/expirylist?symbol=AAA', '/optionchain/expirylist?symbol=CCC']);
    expect(prisma.rows.find((x) => x.symbol === 'CCC')?.expiry).toBe('2027-01-05');
  });

  it('stops the pass on a rate-limit answer, including a retained chain served after a refused refresh', async () => {
    for (const limited of [{ spot: null, strikes: [], fault: 'rate-limit', error: 'x' }, chainBody({ chainAt: '2026-12-22T09:00:00.000Z', refreshFault: 'rate-limit' })]) {
      const calls = bridge({
        '/quotes': QUOTES,
        '/optionchain/expirylist?NIFTY': expiries,
        '/optionchain?NIFTY': limited,
      });
      const { svc, prisma } = service();
      const r = await svc.pass(DATE);
      expect(r.stoppedOn).toBe('rate-limit');
      expect(r.pending).toBe(3);
      expect(calls.filter((c) => c.includes('AAA') || c.includes('BBB'))).toEqual([]);
      expect(prisma.rows).toHaveLength(0);
      vi.unstubAllGlobals();
    }
  });

  it('does nothing outside the window or when not the leader', async () => {
    const calls = bridge({ '/quotes': QUOTES });
    const prisma = fakePrisma();
    const notLeader = new OptionsPositioningSnapshotService(prisma as never, { isLeader: () => false, register: vi.fn() } as never);
    await notLeader.tick(new Date('2026-12-22T11:00:00Z'));
    const { svc } = service(prisma);
    await svc.tick(new Date('2026-12-22T08:00:00Z'));
    expect(calls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The read route's service.
// ---------------------------------------------------------------------------

describe('ResearchOptionsService', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  function stored(tradingDate: string, pcrOi: number | null) {
    return {
      symbol: 'NIFTY',
      tradingDate,
      expiry: '2026-12-29',
      chainAt: new Date(`${tradingDate}T10:20:00.000Z`),
      spot: 102,
      totalCallOi: 700,
      totalPutOi: 450,
      prevCallOi: null,
      prevPutOi: null,
      callVolume: 70,
      putVolume: 45,
      pcrOi,
      pcrVolume: null,
      maxPain: 105,
      maxCallOiStrike: 110,
      maxPutOiStrike: 100,
      strikeCount: 3,
      strikes: [[100, 100, null, 10, 300, null, 30], 'junk'],
      ruleVersion: 'options-positioning-v1',
    };
  }

  function svcWith(rows: unknown[]) {
    const prisma = { optionPositioningSnapshot: { findMany: vi.fn(async () => rows) } };
    return { svc: new ResearchOptionsService(prisma as never), prisma };
  }

  it('is unavailable, without reading the table, when market display is off', async () => {
    process.env.WORKSTATION_MARKET_DISPLAY = 'off';
    const { svc, prisma } = svcWith([stored('2026-12-22', 0.64)]);
    const r = await svc.positioning('NIFTY');
    expect(r.available).toBe(false);
    expect(prisma.optionPositioningSnapshot.findMany).not.toHaveBeenCalled();
  });

  it('says why when nothing is stored', async () => {
    process.env.WORKSTATION_MARKET_DISPLAY = 'on';
    const r = await svcWith([]).svc.positioning('ZZZ');
    expect(r).toEqual({ available: false, reason: expect.stringContaining('No options positioning is stored for ZZZ') });
  });

  it('returns the latest session with its ladder and the history oldest first, nulls kept', async () => {
    process.env.WORKSTATION_MARKET_DISPLAY = 'on';
    const r = await svcWith([stored('2026-12-22', 0.64), stored('2026-12-21', null)]).svc.positioning('NIFTY');
    if (!r.available) throw new Error('expected data');
    expect(r.data.latest.tradingDate).toBe('2026-12-22');
    expect(r.data.latest.strikes).toEqual([
      { strike: 100, callOi: 100, putOi: 300, callOiChange: null, putOiChange: null, callVolume: 10, putVolume: 30 },
    ]);
    expect(r.data.history.map((h) => [h.tradingDate, h.pcrOi])).toEqual([
      ['2026-12-21', null],
      ['2026-12-22', 0.64],
    ]);
    expect(r.provenance.source).toBe('dhan');
    expect(JSON.stringify(r)).not.toMatch(/\b(buy|sell|bullish|bearish|target)\b/i);
  });
});
