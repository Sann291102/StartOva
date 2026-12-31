import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../auth/auth.guard';
import { IntelligenceAccessGuard } from '../workstation/intelligence-access.guard';
import type { PrismaService } from '../prisma/prisma.service';
import { FootprintGuard, decideFootprint, type FootprintAccessService } from './footprint.access';
import { CoverageQuery, BarsQuery, CandlesQuery, FootprintAccessController, FootprintController, MAX_CHARTS, readCharts } from './footprint.controller';
import { FootprintRetentionService, footprintRetentionDays } from './footprint-retention.service';
import { FootprintService } from './footprint.service';

describe('who sees the footprint', () => {
  it('everyone with StartOva Intelligence, and nobody without it', () => {
    expect(decideFootprint({ subscribed: true, display: true })).toEqual({ available: true });
    expect(decideFootprint({ subscribed: false, display: true })).toEqual({ available: false, reason: 'subscription' });
  });
  it('a server that may not show market data shows none here either', () => {
    expect(decideFootprint({ subscribed: true, display: false })).toEqual({ available: false, reason: 'display' });
    expect(decideFootprint({ subscribed: false, display: false })).toEqual({ available: false, reason: 'subscription' });
  });
  it('the guards stand in front of the data, in this order', () => {
    expect(Reflect.getMetadata('__guards__', FootprintController)).toEqual([AuthGuard, IntelligenceAccessGuard, FootprintGuard]);
  });
  it('the guard refuses with the reason, and refuses a request without a person', async () => {
    const ctx = (user?: { sub: string }) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as unknown as ExecutionContext;
    const guard = (answer: unknown) => new FootprintGuard({ decide: async () => answer } as unknown as FootprintAccessService);
    await expect(guard({ available: true }).canActivate(ctx({ sub: 'a' }))).resolves.toBe(true);
    await expect(guard({ available: false, reason: 'display' }).canActivate(ctx({ sub: 'a' }))).rejects.toThrow(ForbiddenException);
    await expect(guard({ available: true }).canActivate(ctx())).rejects.toThrow(ForbiddenException);
  });
});

describe('what the routes accept', () => {
  const bad = (cls: new () => object, plain: object) => validateSync(plainToInstance(cls, plain)).length > 0;
  it('one to four charts, each a known exchange and candle length', () => {
    const one = 'NSE:M&M:5';
    expect(bad(BarsQuery, { charts: one })).toBe(false);
    expect(bad(BarsQuery, { charts: Array(MAX_CHARTS).fill('BSE:RELIANCE:15:1798084500000').join(',') })).toBe(false);
    for (const charts of [Array(MAX_CHARTS + 1).fill(one).join(','), 'MCX:GOLD:5', 'NSE:A:3', 'NSE:a:5', "NSE:A';--:5", '', `${one},`]) expect(bad(BarsQuery, { charts })).toBe(true);
    expect(bad(CandlesQuery, { key: 'BSE:TCS', tf: '15' })).toBe(false);
    expect(bad(CandlesQuery, { key: 'NSE_FNO:NIFTY-DEC2026-24000-CE', tf: '5' })).toBe(false);
    expect(bad(BarsQuery, { charts: 'NSE_FNO:NIFTY-DEC2026-24000-CE:5,BSE_FNO:SENSEX-DEC2026-80000-PE:1' })).toBe(false);
    expect(bad(CandlesQuery, { key: 'BSE:TCS/../x', tf: '15' })).toBe(true);
    expect(bad(CandlesQuery, { key: 'BSE:TCS', tf: '60' })).toBe(false);
    expect(bad(CandlesQuery, { key: 'BSE:TCS', tf: '30' })).toBe(true);
    expect(bad(CoverageQuery, { type: 'OPTIDX', underlying: 'NIFTY', state: 'RECORDING', limit: '50', offset: '0' })).toBe(false);
    expect(bad(CoverageQuery, { type: 'INVALID' })).toBe(true);
    expect(bad(CoverageQuery, { limit: '500' })).toBe(true);
  });
  it('reads them', () => {
    expect(readCharts('NSE:A:5,BSE:A:1:1798084500000')).toEqual([{ key: 'NSE:A', timeframe: 5 }, { key: 'BSE:A', timeframe: 1, from: 1798084500000 }]);
  });
});

describe('read-only footprint summary (PR 3)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('computes estimated buy/sell, delta, POC and F&O OI with explicit provenance', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ source: 'dhan', testData: false, now: Date.parse('2026-12-29T10:10:00Z'), marketOpen: true, feed: { state: 'connected', since: null, reason: null }, storage: { ok: true, reason: null }, instruments: [] }), { status: 200 })),
    );
    const prisma = {
      footprintMinute: {
        findMany: vi.fn().mockResolvedValue([
          {
            minute: new Date('2026-12-29T10:05:00Z'),
            open: 120, high: 122, low: 119, close: 121,
            levels: [{ price: 120, sellVolume: 100, buyVolume: 200 }, { price: 121, sellVolume: 50, buyVolume: 75 }],
            sideMethod: 'ESTIMATED_TICK_RULE',
            dataKind: 'REALTIME_RECORDED',
            openInterest: 450000,
            oiDelta: 1500,
          },
        ]),
      },
    } as unknown as PrismaService;

    const out = await new FootprintService(prisma).summary('NSE_FNO:NIFTY-DEC2026-24000-CE', 5, Date.parse('2026-12-29T10:10:00Z'));
    expect(out.available).toBe(true);
    if (!out.available) return;
    expect(out).toMatchObject({
      key: 'NSE_FNO:NIFTY-DEC2026-24000-CE',
      exchange: 'NSE_FNO',
      symbol: 'NIFTY-DEC2026-24000-CE',
      sideMethod: 'ESTIMATED_TICK_RULE',
      dataKind: 'REALTIME_RECORDED',
      totalVolume: 425,
      estimatedBuyVolume: 275,
      estimatedSellVolume: 150,
      estimatedDelta: 125,
      pocPrice: 120,
      openInterest: 450000,
      oiDelta: 1500,
    });
    expect(out.note).toMatch(/estimated via the tick rule/i);
  });

  it('reports unavailable plainly without inventing data when no rows exist', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ source: 'dhan', testData: false, now: Date.parse('2026-12-29T10:10:00Z'), marketOpen: true, feed: { state: 'connected', since: null, reason: null }, storage: { ok: true, reason: null }, instruments: [] }), { status: 200 })),
    );
    const prisma = { footprintMinute: { findMany: vi.fn().mockResolvedValue([]) } } as unknown as PrismaService;
    const out = await new FootprintService(prisma).summary('NSE:UNKNOWN', 5);
    expect(out.available).toBe(false);
    if (out.available) return;
    expect(out.reason).toContain('NSE:UNKNOWN');
  });

  it('downgrades mixed provenance to UNKNOWN, labels TEST DATA, and skips malformed levels', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ source: 'demo', testData: true, now: Date.parse('2026-12-29T10:10:00Z'), marketOpen: false, feed: { state: 'connected', since: null, reason: null }, storage: { ok: true, reason: null }, instruments: [] }), { status: 200 })),
    );
    const prisma = {
      footprintMinute: {
        findMany: vi.fn().mockResolvedValue([
          {
            minute: new Date('2026-12-29T10:04:00Z'),
            open: 100, high: 101, low: 99, close: 100,
            levels: [null, { price: 'bad', buyVolume: 5, sellVolume: 5 }, { price: 100, sellVolume: 10, buyVolume: 20 }],
            sideMethod: 'ESTIMATED_TICK_RULE',
            dataKind: 'UNKNOWN',
            openInterest: null,
            oiDelta: null,
          },
          {
            minute: new Date('2026-12-29T10:05:00Z'),
            open: 100, high: 102, low: 100, close: 102,
            levels: 'not-an-array',
            sideMethod: 'EXCHANGE_REPORTED',
            dataKind: 'REALTIME_RECORDED',
            openInterest: null,
            oiDelta: null,
          },
        ]),
      },
    } as unknown as PrismaService;

    const out = await new FootprintService(prisma).summary('NSE:RELIANCE', 5, Date.parse('2026-12-29T10:10:00Z'));
    expect(out.available).toBe(true);
    if (!out.available) return;
    expect(out.dataKind).toBe('UNKNOWN');
    expect(out.sideMethod).toBe('ESTIMATED_TICK_RULE');
    expect(out.testData).toBe(true);
    expect(out.marketOpen).toBe(false);
    expect(out.totalVolume).toBe(30);
    expect(out.note).toMatch(/^TEST DATA:/);
  });
});

describe('footprint retention policy', () => {
  it('defaults to 30 days, accepts 0 to disable, and ignores invalid values', () => {
    expect(footprintRetentionDays(undefined)).toBe(30);
    expect(footprintRetentionDays('')).toBe(30);
    expect(footprintRetentionDays('0')).toBe(0);
    expect(footprintRetentionDays('14')).toBe(14);
    expect(footprintRetentionDays('-5')).toBe(30);
    expect(footprintRetentionDays('abc')).toBe(30);
  });

  it('prunes only when running on the leader replica', async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 12 });
    const prisma = { footprintMinute: { deleteMany } } as unknown as PrismaService;
    const follower = new FootprintRetentionService(prisma, { isLeader: () => false, register: vi.fn() } as never);
    expect(await follower.pruneOnce(Date.parse('2026-12-29T00:00:00Z'))).toBe(0);
    expect(deleteMany).not.toHaveBeenCalled();

    const leader = new FootprintRetentionService(prisma, { isLeader: () => true, register: vi.fn() } as never);
    expect(await leader.pruneOnce(Date.parse('2026-12-29T00:00:00Z'))).toBe(12);
    expect(deleteMany).toHaveBeenCalledOnce();
  });
});

describe('whether there is a view to open', () => {
  afterEach(() => vi.unstubAllGlobals());
  const mine = (decision: unknown, host: () => Promise<Response>) => {
    vi.stubGlobal('fetch', vi.fn(host));
    const service = new FootprintService({} as PrismaService);
    return new FootprintAccessController({ decide: async () => decision } as unknown as FootprintAccessService, service).mine({ user: { sub: 'a' } });
  };
  const answer = (status: number, body: object = {}) => async () => new Response(JSON.stringify(body), { status });

  it('none where nothing is recorded; a recorder that is down for a moment keeps it', async () => {
    await expect(mine({ available: true }, answer(200, { instruments: [] }))).resolves.toEqual({ available: true });
    await expect(mine({ available: true }, answer(503))).resolves.toEqual({ available: false, reason: 'off' });
    await expect(mine({ available: true }, answer(500))).resolves.toEqual({ available: true });
    await expect(mine({ available: true }, async () => { throw new Error('connection refused'); })).resolves.toEqual({ available: true });
  });
  it('without the subscription the reason stays the subscription', async () => {
    await expect(mine({ available: false, reason: 'subscription' }, answer(503))).resolves.toEqual({ available: false, reason: 'subscription' });
  });

  describe('before somebody buys', () => {
    afterEach(() => vi.unstubAllEnvs());
    const offered = (display: string, host: () => Promise<Response>) => {
      vi.stubEnv('WORKSTATION_MARKET_DISPLAY', display);
      vi.stubGlobal('fetch', vi.fn(host));
      return new FootprintAccessController({} as FootprintAccessService, new FootprintService({} as PrismaService)).offered();
    };
    it('promises the view only where it is recorded and may be shown', async () => {
      await expect(offered('on', answer(200, { instruments: [] }))).resolves.toEqual({ offered: true });
      await expect(offered('on', answer(503))).resolves.toEqual({ offered: false });
      await expect(offered('off', answer(200, { instruments: [] }))).resolves.toEqual({ offered: false });
    });
    it('asks for a signed-in person, like every other route here', () => {
      expect(Reflect.getMetadata('__guards__', FootprintAccessController)).toEqual([AuthGuard]);
    });
  });
});
