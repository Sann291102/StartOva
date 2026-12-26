import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import type { DailyHistoryService } from './daily-history.service';

/**
 * The daily history job against a REAL Postgres and a bridge of its own on this machine (TEST DATA, the shapes of the
 * live-feed bridge). STUBBED: the lease and the waiting between two reads.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/daily-history/daily-history.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('daily-history.db.spec refuses port 5433 (the shared dev database).');

const DAY = 86_400_000;
const P = `HIST${randomUUID().slice(0, 4).toUpperCase()}`;
const [A, B, C] = [`${P}A`, `${P}B`, `${P}C`];
// A Saturday: the market is shut, and Christmas was the day before. The last finished session is Thursday the 24th.
const NOW = new Date('2026-12-26T12:00:00+05:30');

describe.skipIf(!DATABASE_URL)('the daily history job (real Postgres)', () => {
  let prisma: PrismaService;
  let bridge: Server;
  let asked: string[];
  let answer: (symbol: string, days: number) => object;
  let leads: boolean;
  /** Daily candles at 09:15 IST, up to and with the day after the last session, which must not be kept. */
  const candles = (days: number, close = 100) => Array.from({ length: days }, (_, i) => {
    const timestamp = Date.parse('2026-12-25T09:15:00+05:30') - (days - 1 - i) * DAY;
    return { timestamp, open: close, high: close + 2, low: close - 2, close, volume: 5000 };
  });
  let make: () => DailyHistoryService;
  const pass = (s = make()) => s.pass(NOW, async () => undefined, () => clock);
  /** The time of the exchange while a pass runs: Saturday, unless a test says otherwise. */
  let clock = NOW;
  const state = (symbol: string) => prisma.dailyHistoryState.findUnique({ where: { symbol } });
  const mine = { instrument: { symbol: { startsWith: P } } };

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    bridge = createServer((req, res) => {
      const url = new URL(req.url!, 'http://x');
      const symbol = url.searchParams.get('symbol') ?? '';
      const send = (body: object) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
      if (url.pathname === '/quotes') return send({ stocks: [A, B, C].map((s) => ({ symbol: s, instrumentId: s, ltp: 100 })), indices: [] });
      if (url.pathname === '/instrument') return send({ instrument: { displayName: symbol, instrumentType: 'EQUITY', exchange: 'NSE', lotSize: 1, tickSize: 0.05, securityId: symbol, exchangeSegment: 'NSE_EQ', isin: null, tradingSymbol: symbol } });
      asked.push(`${symbol} ${url.searchParams.get('days')}`);
      return send(answer(symbol, Number(url.searchParams.get('days'))));
    });
    await new Promise<void>((r) => { bridge.listen(0, '127.0.0.1', r); });
    vi.stubEnv('DHAN_LIVE_URL', `http://127.0.0.1:${(bridge.address() as AddressInfo).port}`);
    // Read after the address is known: the price service takes it when it is loaded.
    const [{ DailyHistoryService: Job }, { MarketPriceService }] = await Promise.all([import('./daily-history.service'), import('../sim/market-price.service')]);
    make = () => new Job(prisma, { register: () => undefined, isLeader: () => leads } as never, new MarketPriceService(prisma), { keep: async () => 0 } as never);
  }, 60_000);

  const clean = async () => {
    await prisma.candle.deleteMany({ where: mine });
    await prisma.dailyHistoryState.deleteMany();
  };
  beforeEach(async () => {
    await clean();
    asked = [];
    leads = true;
    answer = (_, days) => ({ source: 'dhan', candles: candles(Math.min(days, 400)) });
    // The headline indices are not part of this test.
    await prisma.dailyHistoryState.createMany({ data: ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'].map((symbol) => ({ symbol, readFor: '2026-12-24' })) });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!prisma) return;
    await clean();
    await prisma.instrument.deleteMany({ where: { symbol: { startsWith: P } } });
    await prisma.$disconnect();
    bridge.close();
  });

  it('reads three years once, then a month, and keeps no day that is not finished', async () => {
    expect(await pass()).toEqual({ read: 3, bars: 3 * 399, failed: 0 });
    expect(asked).toEqual([`${A} 1095`, `${B} 1095`, `${C} 1095`]);
    expect(await state(A)).toMatchObject({ readFor: '2026-12-24', bars: 399, reason: null, lastBar: new Date('2026-12-24T00:00:00Z') });
    // Nothing is due any more, also for a new process.
    expect(await pass()).toEqual({ read: 0, bars: 0, failed: 0 });
    // The day before was the last one: a month is read, and no row is there twice.
    await prisma.dailyHistoryState.update({ where: { symbol: A }, data: { readFor: '2026-12-23' } });
    await pass();
    expect(asked.at(-1)).toBe(`${A} 30`);
    expect(await prisma.candle.count({ where: { instrument: { symbol: A } } })).toBe(399);
    expect((await make().forScreens()).names[A]).toMatchObject({ day: '2026-12-24', before: { w1: 100, y1: 100 }, high52: 102, volume20: 5000 });
  });

  it('stops at the first rate-limit answer and goes on from there', async () => {
    const good = answer;
    answer = (symbol, days) => (symbol === B ? { source: 'error', candles: [], fault: 'rate-limit', error: 'Too many requests' } : good(symbol, days));
    expect(await pass()).toEqual({ read: 1, bars: 399, failed: 0 });
    expect(asked).toEqual([`${A} 1095`, `${B} 1095`]);
    answer = good;
    expect((await pass()).read).toBe(2);
    expect(asked.slice(2)).toEqual([`${B} 1095`, `${C} 1095`]);
  });

  it('writes down why a name has no rows, and gives up on a fault after three tries that day', async () => {
    const good = answer;
    answer = (symbol, days) => (symbol === A ? { source: 'dhan', candles: [] } : symbol === B ? { source: 'error', candles: [], fault: 'upstream', error: 'Dhan is unwell' } : good(symbol, days));
    const service = make();
    for (let i = 0; i < 5; i++) await pass(service);
    expect(await state(A)).toMatchObject({ bars: 0, readFor: '2026-12-24', reason: 'Dhan has no daily candles for this name' });
    expect(await state(B)).toMatchObject({ bars: 0, reason: 'Dhan is unwell' });
    expect(asked.filter((a) => a.startsWith(B))).toHaveLength(3);
    expect((await make().forScreens()).names).not.toHaveProperty(A);
  });

  it('reads the whole past again after a split', async () => {
    await pass();
    await prisma.dailyHistoryState.update({ where: { symbol: A }, data: { readFor: '2026-12-23' } });
    answer = (_, days) => ({ source: 'dhan', candles: candles(Math.min(days, 400), 20) });
    asked = [];
    await pass();
    expect(asked).toEqual([`${A} 30`, `${A} 1095`]);
    expect(await prisma.candle.count({ where: { instrument: { symbol: A }, close: 20 } })).toBe(399);
    expect(await prisma.candle.count({ where: { instrument: { symbol: A }, close: 100 } })).toBe(0);
  });

  it('leaves Dhan to the live prices as soon as the pre-open begins', async () => {
    clock = new Date('2026-12-28T09:01:00+05:30');
    expect(await pass()).toEqual({ read: 0, bars: 0, failed: 0 });
    clock = new Date('2026-12-28T09:16:00+05:30');
    expect(await pass()).toEqual({ read: 0, bars: 0, failed: 0 });
    clock = NOW;
    expect(asked).toEqual([]);
  });

  it('a process that lost the lease reads nothing', async () => {
    leads = false;
    expect(await pass()).toEqual({ read: 0, bars: 0, failed: 0 });
    expect(asked).toEqual([]);
  });
});
