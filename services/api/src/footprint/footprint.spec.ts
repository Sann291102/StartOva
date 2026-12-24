import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { AuthGuard } from '../auth/auth.guard';
import { IntelligenceAccessGuard } from '../workstation/intelligence-access.guard';
import { FootprintGuard, decideFootprint, internalUsers, type FootprintAccessService } from './footprint.access';
import { BarsQuery, CandlesQuery, FootprintController, MAX_CHARTS, readCharts } from './footprint.controller';

const inside = internalUsers({ FOOTPRINT_INTERNAL_USERS: ' Tester@Example.com, second@example.com ' });
const facts = (over = {}) => ({ subscribed: true, email: 'tester@example.com', verified: true, display: true, ...over });

describe('who sees the footprint', () => {
  it('needs the subscription and an internal account, both', () => {
    expect(decideFootprint(facts(), inside)).toEqual({ available: true });
    expect(decideFootprint(facts({ email: 'customer@example.com' }), inside)).toEqual({ available: false, reason: 'not_open' });
    expect(decideFootprint(facts({ subscribed: false }), inside)).toEqual({ available: false, reason: 'subscription' });
    expect(decideFootprint(facts({ subscribed: false, email: 'customer@example.com' }), inside)).toEqual({ available: false, reason: 'subscription' });
  });
  it('is closed for everyone when no list is set', () => {
    expect(decideFootprint(facts(), internalUsers({}))).toEqual({ available: false, reason: 'not_open' });
    expect(decideFootprint(facts({ email: '' }), internalUsers({ FOOTPRINT_INTERNAL_USERS: ' , ' }))).toEqual({ available: false, reason: 'not_open' });
  });
  it('an address nobody has proven does not count, and neither does a server that may not show market data', () => {
    expect(decideFootprint(facts({ verified: false }), inside)).toMatchObject({ available: false });
    expect(decideFootprint(facts({ display: false }), inside)).toMatchObject({ available: false });
  });
  it('the guards stand in front of the data, in this order', () => {
    expect(Reflect.getMetadata('__guards__', FootprintController)).toEqual([AuthGuard, IntelligenceAccessGuard, FootprintGuard]);
  });
  it('the guard refuses with the reason, and refuses a request without a person', async () => {
    const ctx = (user?: { sub: string }) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as unknown as ExecutionContext;
    const guard = (answer: unknown) => new FootprintGuard({ decide: async () => answer } as unknown as FootprintAccessService);
    await expect(guard({ available: true }).canActivate(ctx({ sub: 'a' }))).resolves.toBe(true);
    await expect(guard({ available: false, reason: 'not_open' }).canActivate(ctx({ sub: 'a' }))).rejects.toThrow(ForbiddenException);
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
