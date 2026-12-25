import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../auth/auth.guard';
import { IntelligenceAccessGuard } from '../workstation/intelligence-access.guard';
import type { PrismaService } from '../prisma/prisma.service';
import { FootprintGuard, decideFootprint, type FootprintAccessService } from './footprint.access';
import { BarsQuery, CandlesQuery, FootprintAccessController, FootprintController, MAX_CHARTS, readCharts } from './footprint.controller';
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
    expect(bad(CandlesQuery, { key: 'BSE:TCS/../x', tf: '15' })).toBe(true);
    expect(bad(CandlesQuery, { key: 'BSE:TCS', tf: '60' })).toBe(true);
  });
  it('reads them', () => {
    expect(readCharts('NSE:A:5,BSE:A:1:1798084500000')).toEqual([{ key: 'NSE:A', timeframe: 5 }, { key: 'BSE:A', timeframe: 1, from: 1798084500000 }]);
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
