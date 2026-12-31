import 'reflect-metadata';
import { BadGatewayException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminFootprintController, FootprintSettingsDto } from '../admin/admin-footprint.controller';
import { RIGHT_KEY, mayDo } from '../admin/operator/operator-rights';
import type { PrismaService } from '../prisma/prisma.service';
import { OpenBody, SearchQuery, StandQuery } from './footprint.controller';
import { FootprintService, OPEN_MOST } from './footprint.service';

const KEY = 'NSE_FNO:BANKNIFTY-JAN2027-62300-CE';
const NOW = Date.parse('2026-12-31T11:00:00+05:30');
const stand = (more: object = {}) => ({
  key: KEY, exchange: 'NSE_FNO', symbol: KEY.split(':')[1], name: 'BANKNIFTY 25 JAN 62300 CALL', instrumentType: 'OPTIDX', underlying: 'BANKNIFTY', expiry: '2027-01-25', strike: 62300, optionType: 'CE', priorityTier: null, tickSize: 0.05,
  collected: false, canStart: true, coverageState: 'NOT_COLLECTED', coverageReason: 'It is not collected now. Opening it here starts it.', lastTradeAt: null, lastPacketAt: null, volume: { exchange: null, recorded: 0, missed: 0 }, ...more,
});
const STATUS = { source: 'dhan', testData: false, now: NOW, marketOpen: true, feed: { state: 'connected', since: null, reason: null }, storage: { ok: true, reason: null }, version: 7 };

/** The recorder's host, answering as services/market-data/scripts/footprint/routes.ts does; opening is what `refresh` makes of it. */
function host(over: { find?: () => Response | Promise<Response>; collected?: boolean } = {}) {
  let collected = over.collected ?? false;
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.split('/footprint/')[1]!;
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (path.startsWith('find')) return over.find ? over.find() : json({ ok: true, item: stand(collected ? { collected: true, canStart: false, coverageState: 'SUBSCRIBED_NO_TICKS', coverageReason: 'It is asked for.' } : {}), insteadOfIndex: false, future: { key: 'NSE_FNO:BANKNIFTY-JAN2027-FUT', name: 'BANKNIFTY JAN FUT' } });
    if (path === 'refresh') { collected = true; return json({ version: 8 }); }
    if (path === 'status?list=0') return json(STATUS);
    if (path === 'status') return json({ ...STATUS, instruments: [{ key: KEY, exchange: 'NSE_FNO', symbol: KEY.split(':')[1], name: 'x', tickSize: 0.05 }] });
    return json({}, 404);
  }));
  return calls;
}
function database(own: Array<{ exchange: string; symbol: string; requestedAt: Date }> = []) {
  const upsert = vi.fn(async () => ({}));
  const prisma = {
    footprintRequest: { findMany: vi.fn(async () => own), upsert },
    footprintMinute: { aggregate: vi.fn(async () => ({ _count: { _all: 0 }, _min: { minute: null }, _max: { minute: null } })), findMany: vi.fn(async () => []) },
  } as unknown as PrismaService;
  return { prisma, upsert };
}
afterEach(() => vi.unstubAllGlobals());

describe('opening the instrument of a chart in Footprints', () => {
  it('asks for a contract that is not collected, in the name of the person, and says that it began', async () => {
    const calls = host(), { prisma, upsert } = database();
    const out = await new FootprintService(prisma).open('u1', { symbol: 'BANKNIFTY', expiry: '2027-01-25', strike: 62300, side: 'CE' }, '15m', NOW);
    expect(upsert).toHaveBeenCalledOnce();
    expect(upsert.mock.calls[0]).toMatchObject([{ where: { userId_exchange_symbol: { userId: 'u1', exchange: 'NSE_FNO', symbol: 'BANKNIFTY-JAN2027-62300-CE' } } }]);
    expect(out).toMatchObject({ key: KEY, minutes: 15, shorterThanChart: false, started: true, collected: true, saved: null, future: { key: 'NSE_FNO:BANKNIFTY-JAN2027-FUT' } });
    expect(calls.filter((c) => c.startsWith('POST'))).toEqual(['POST refresh']);
  });

  it('starts nothing when it is collected already', async () => {
    const calls = host({ collected: true }), { prisma, upsert } = database();
    expect(await new FootprintService(prisma).open('u1', { key: KEY }, '5m', NOW)).toMatchObject({ started: false, collected: true });
    expect(upsert).not.toHaveBeenCalled();
    expect(calls.some((c) => c.startsWith('POST'))).toBe(false);
  });

  it('a look at how it stands never starts it', async () => {
    host(); const { prisma, upsert } = database();
    expect(await new FootprintService(prisma).stand(KEY, '5m')).toMatchObject({ started: false, collected: false, canStart: true });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('keeps the time of the chart, and says when its candle is shorter', async () => {
    host({ collected: true }); const s = new FootprintService(database().prisma);
    const minutes = async (t: '1m' | '5m' | '15m' | '1H' | '1D' | '1W') => { const o = await s.stand(KEY, t); return [o.minutes, o.shorterThanChart]; };
    expect(await Promise.all((['1m', '5m', '15m', '1H', '1D', '1W'] as const).map(minutes))).toEqual([[1, false], [5, false], [15, false], [60, false], [60, true], [60, true]]);
  });

  it('one person cannot fill the connection, and yesterday\'s contracts do not count', async () => {
    const many = (at: string) => Array.from({ length: OPEN_MOST }, (_, i) => ({ exchange: 'NSE_FNO', symbol: `X${i}`, requestedAt: new Date(`${at}+05:30`) }));
    host(); let d = database(many('2026-12-31T10:00:00'));
    expect(await new FootprintService(d.prisma).open('u1', { key: KEY }, '5m', NOW)).toMatchObject({ started: false, canStart: false, coverageReason: expect.stringContaining('20 contracts') });
    expect(d.upsert).not.toHaveBeenCalled();
    host(); d = database(many('2026-12-30T10:00:00'));
    expect(await new FootprintService(d.prisma).open('u1', { key: KEY }, '5m', NOW)).toMatchObject({ started: true });
  });

  it('with a delayed display neither a search nor an opened instrument says what traded just now', async () => {
    vi.stubEnv('MARKET_DATA_DISPLAY_DELAY_MIN', '15');
    const item = stand({ collected: true, canStart: false, lastTradeAt: NOW, volume: { exchange: 900, recorded: 800, missed: 0 } });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('/search') ? { matched: 1, items: [item] } : url.includes('/find') ? { ok: true, item, insteadOfIndex: false, future: null } : { ...STATUS, instruments: [] }))));
    const s = new FootprintService(database().prisma), hidden = { volume: { exchange: null, recorded: 0, missed: 0 }, lastTradeAt: null };
    vi.unstubAllEnvs();
    expect((await s.search({ kind: 'OPTION' })).items[0]).toMatchObject(hidden);
    expect(await s.stand(KEY, '5m')).toMatchObject(hidden);
  });

  it('says in plain words what is wrong, and which fault may be tried again', async () => {
    const open = (find: () => Response | Promise<Response>) => { host({ find }); return new FootprintService(database().prisma).open('u1', { symbol: 'GOLD' }, '5m', NOW); };
    const none = (reason: string) => () => new Response(JSON.stringify({ ok: false, reason }), { status: 404 });
    await expect(open(none('unknown'))).rejects.toThrow(/no footprint of GOLD/);
    await expect(open(none('unknown'))).rejects.toBeInstanceOf(NotFoundException);
    await expect(open(none('expired'))).rejects.toThrow(/has ended/);
    await expect(open(() => new Response('{}', { status: 503 }))).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(open(() => { throw new Error('connect ECONNREFUSED 127.0.0.1:4600'); })).rejects.toBeInstanceOf(BadGatewayException);
    await expect(open(() => { throw new Error('connect ECONNREFUSED 127.0.0.1:4600'); })).rejects.not.toThrow(/4600/);
  });
});

describe('the long list of instruments', () => {
  it('is asked for once while it stays the same, and never goes with the candles', async () => {
    const calls = host(), s = new FootprintService(database().prisma);
    const first = await s.status(1_000); await s.status(3_000); await s.status(5_000);
    expect(first.instruments).toHaveLength(1);
    expect(calls).toEqual(['GET status?list=0', 'GET status', 'GET status?list=0', 'GET status?list=0']);
    expect((await s.bars([{ key: KEY, timeframe: 5 }])).status).not.toHaveProperty('instruments');
  });
});

describe('what the new routes accept', () => {
  const bad = (cls: new () => object, plain: object) => validateSync(plainToInstance(cls, plain), { whitelist: true, forbidNonWhitelisted: true }).length > 0;
  it('a chart by its key or by what it shows, and never an id of the provider', () => {
    expect(bad(OpenBody, { symbol: 'NIFTY', time: '5m' })).toBe(false);
    expect(bad(OpenBody, { symbol: 'M&M', expiry: '2027-01-25', strike: 3025.5, side: 'PE', time: '1W' })).toBe(false);
    expect(bad(OpenBody, { key: KEY, time: '1H' })).toBe(false);
    for (const b of [{ time: '5m' }, { symbol: 'NIFTY' }, { symbol: 'NIFTY', time: '3m' }, { symbol: '<b>', time: '5m' }, { key: 'MCX:GOLD', time: '5m' }, { symbol: 'NIFTY', time: '5m', side: 'BUY' }, { symbol: 'NIFTY', time: '5m', strike: -1 }, { symbol: 'NIFTY', time: '5m', expiry: '25 Jan' }, { symbol: 'NIFTY', time: '5m', securityId: '13' }]) expect(bad(OpenBody, b), JSON.stringify(b)).toBe(true);
  });
  it('one candle length and one kind', () => {
    expect(bad(StandQuery, { key: KEY, time: '5m' })).toBe(false);
    expect(bad(StandQuery, { key: `${KEY}/../x`, time: '5m' })).toBe(true);
    expect(bad(SearchQuery, { kind: 'OPTION', q: 'BANKNIFTY 25 Jan 62,300', strike: '62300' })).toBe(false);
    expect(bad(SearchQuery, { q: 'x' })).toBe(true);
    expect(bad(SearchQuery, { kind: 'OPTION', q: 'x'.repeat(81) })).toBe(true);
  });
});

describe('who may set what is collected', () => {
  const right = (name: keyof AdminFootprintController) => Reflect.getMetadata(RIGHT_KEY, AdminFootprintController.prototype[name]);
  it('every operator sees it, and only the owner changes it', () => {
    expect([right('overview'), right('instruments')]).toEqual(['look', 'look']);
    expect([right('change'), right('add'), right('remove')]).toEqual(['collect', 'collect', 'collect']);
    expect(['support', 'billing', 'agents', 'owner'].filter((role) => mayDo(role, 'collect'))).toEqual(['owner']);
  });
  it('within the limits of the plan', () => {
    const bad = (o: object) => validateSync(plainToInstance(FootprintSettingsDto, { reason: 'a test', ...o })).length > 0;
    expect(bad({ options: false, indexStrikes: 12 })).toBe(false);
    for (const o of [{ indexStrikes: 0 }, { indexStrikes: 61 }, { indexExpiries: 7 }, { stockStrikes: 2.5 }, { shares: 'no' }]) expect(bad(o), JSON.stringify(o)).toBe(true);
  });
});
