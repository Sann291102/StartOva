import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { Kind } from './quant-bots';
import type { QuantBotsService } from './quant-bots.service';
import type { OrderService } from '../sim/order.service';
import type { SettlementService } from '../sim/settlement.service';

/**
 * The bots on a REAL Postgres with the REAL paper account and price service, and a price feed of this test alone.
 * STUBBED: the lease.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/quant-bots/quant-bots.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('quant-bots.db.spec refuses port 5433 (the shared dev database).');

const EXPIRY = '2027-01-12';
/** Friday, two trading days before the options end; and the Wednesday after the expiry before. */
const FRIDAY = new Date('2027-01-08T15:06:00+05:30'), WEDNESDAY = new Date('2027-01-06T15:06:00+05:30'), MORNING = new Date('2027-01-08T09:30:00+05:30');

// Real orders on a busy computer.
vi.setConfig({ testTimeout: 30_000 });

describe.skipIf(!DATABASE_URL)('the Quant bots (real Postgres, real paper account)', () => {
  let prisma: PrismaService, feed: Server, bots: QuantBotsService, orders: OrderService, settlement: SettlementService, user: string, niftyId: string;
  let spot: number, open: boolean, without: string[], served: string;
  const made: string[] = [];
  const leg = (strike: number, type: 'CE' | 'PE') => {
    if (without.includes(`${strike}${type}`)) return null;
    const ltp = Math.round(20 * (Math.max(type === 'CE' ? spot - strike : strike - spot, 0) + 90 * Math.exp(-(((strike - spot) / 260) ** 2)) + 1)) / 20;
    return { ltp, previousClose: ltp, bid: ltp, ask: ltp, iv: 12, delta: 0.5, gamma: 0.0005, theta: -12, vega: 10 };
  };
  const quote = (symbol: string, ltp: number) => ({ symbol, ltp, bid: ltp, ask: ltp, previousClose: ltp, marketStatus: open ? 'open' : 'closed', session: '2027-01-08', updatedAt: new Date().toISOString() });

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    feed = createServer((req, res) => {
      const url = new URL(req.url!, 'http://x'), q = url.searchParams, symbol = q.get('symbol') ?? '';
      const send = (b: object) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
      if (url.pathname === '/optionchain/expirylist') return send({ expiries: ['2027-01-19', EXPIRY] });
      if (url.pathname === '/optionchain') return send({ spot, resolvedExpiry: served, strikes: Array.from({ length: 41 }, (_, i) => 23_000 + i * 50).map((strike) => ({ strike, ce: leg(strike, 'CE'), pe: leg(strike, 'PE') })) });
      if (url.pathname === '/instrument/option') return send({ instrument: { securityId: randomUUID(), exchangeSegment: 'NSE_FNO', dhanInstrument: 'OPTIDX', lotSize: 65, tickSize: 0.05, tradingSymbol: 'T', displayName: 'T', underlying: 'NIFTY', expiry: q.get('expiry'), strike: Number(q.get('strike')), optionType: q.get('type') } });
      if (url.pathname === '/instrument') return send({ instrument: { displayName: symbol, instrumentType: symbol === 'NIFTY' ? 'INDEX' : 'ETF', exchange: 'NSE', lotSize: 1, tickSize: 0.05, securityId: symbol, exchangeSegment: symbol === 'NIFTY' ? 'IDX_I' : 'NSE_EQ', isin: null, tradingSymbol: symbol } });
      return send({ indices: [quote('NIFTY', spot)], sectors: [], stocks: [], etfs: [quote('NIFTYBEES', 275)], commodities: [] });
    });
    await new Promise<void>((r) => { feed.listen(0, '127.0.0.1', r); });
    vi.stubEnv('DHAN_LIVE_URL', `http://127.0.0.1:${(feed.address() as AddressInfo).port}`);
    const [{ QuantBotsService: Bots }, { QuantMarketService }, { QuantTradesService }, { MarketPriceService }, { OrderService: Orders }, { DisciplineService }, { ExecutionControlService }] = await Promise.all([import('./quant-bots.service'), import('./quant-market.service'), import('./quant-trades.service'), import('../sim/market-price.service'), import('../sim/order.service'), import('../discipline/discipline.service'), import('../paper-execution/execution-control.service')]);
    const [{ HoldingsService }, { SettlementService }] = await Promise.all([import('../sim/holdings.service'), import('../sim/settlement.service')]);
    const prices = new MarketPriceService(prisma);
    const discipline = new DisciplineService(prisma);
    orders = new Orders(prisma, prices, discipline);
    settlement = new SettlementService(prisma, { register: () => undefined, isLeader: () => true } as never);
    bots = new Bots(prisma, { register: () => undefined, isLeader: () => true } as never, new QuantMarketService(prisma), new QuantTradesService(prisma, orders, prices, new HoldingsService(prisma, prices, settlement)), prices, orders, new ExecutionControlService(prisma), discipline);
    niftyId = (await prices.resolveInstrument('NIFTY')).id;
  }, 60_000);

  /** 130 finished trading days up to `last`, rising or falling. */
  const days = async (last: string, way: 1 | -1) => {
    await prisma.candle.deleteMany({ where: { instrumentId: niftyId, timeframe: '1d' } });
    await prisma.candle.createMany({ data: Array.from({ length: 130 }, (_, i) => { const c = 24_000 - way * i * 10; return { instrumentId: niftyId, timeframe: '1d', source: 'dhan', bucketStart: new Date(Date.parse(`${last}T00:00:00Z`) - i * 86_400_000), open: c, high: c, low: c, close: c, volume: 0n }; }) });
  };
  const person = async (isAdmin = true) => { const u = await prisma.user.create({ data: { email: `quant-${randomUUID()}@example.com`, isAdmin } }); made.push(u.id); return u.id; };
  const held = (id = user) => prisma.position.findMany({ where: { userId: id, quantity: { not: 0 } }, include: { instrument: true } });
  const bot = async (kind: Kind, id = user) => { const v = await bots.view(id, FRIDAY); if (!v.allowed) throw new Error('not allowed'); return v.bots.find((b) => b.kind === kind)!; };

  beforeEach(async () => {
    spot = 24_010; open = true; without = []; served = EXPIRY;
    // Only the person of the test has bots.
    await prisma.quantBot.deleteMany({ where: { userId: { in: made } } });
    await prisma.executionControl.deleteMany();
    user = await person();
    await days('2027-01-07', 1);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!prisma) return;
    await prisma.candle.deleteMany({ where: { instrumentId: niftyId, timeframe: '1d' } });
    await prisma.executionControl.deleteMany();
    await prisma.$disconnect();
    feed.close();
  });

  it('the range bot opens four legs once, holds them, and has its result after the options end', async () => {
    await bots.turn(user, 'range', true);
    await bots.pass(FRIDAY);
    await bots.pass(FRIDAY);
    const four = await held();
    expect(four.map((p) => p.quantity).sort((a, b) => a - b)).toEqual([-65, -65, 65, 65]);
    expect(await prisma.order.count({ where: { userId: user } })).toBe(4);
    const t = (await bot('range')).trades[0]!;
    expect(t.state).toBe('open');
    expect(t.result).toBeLessThan(0); // costs alone, at the same prices
    expect((await bot('range')).decisions[0]).toMatchObject({ day: '2027-01-08', act: 'trade' });
    // The account itself closes what has ended. NIFTY ended inside, so nothing is left of any option.
    for (const p of four) await orders.settleExpiredPosition(user, p.instrumentId, p.productType, 0);
    await bots.pass(new Date('2027-01-12T16:00:00+05:30'));
    const end = (await bot('range')).trades[0]!, paid = four.reduce((a, p) => a - p.quantity * Number(p.avgPrice), 0);
    expect(end.state).toBe('closed');
    expect(end.result!).toBeLessThan(paid); expect(end.result!).toBeGreaterThan(paid - 60);
  });

  it('a leg that is refused takes the others back, and the decision says why', async () => {
    await bots.turn(user, 'range', true);
    const place = orders.placeOrder.bind(orders);
    const spy = vi.spyOn(orders, 'placeOrder').mockImplementation(async (u, o) => { if (o.side === 'SELL' && !o.reduceOnly) throw new ConflictException('Not enough free paper money'); return place(u, o); });
    await bots.pass(FRIDAY);
    spy.mockRestore();
    expect(await held()).toEqual([]);
    const b = await bot('range');
    expect(b.trades[0]).toMatchObject({ state: 'closed' });
    expect(b.decisions[0]).toMatchObject({ act: 'wait', why: expect.stringContaining('Not enough free paper money') });
  });

  it('a technical fault is told in plain words, never in its own', async () => {
    await bots.turn(user, 'range', true);
    const spy = vi.spyOn(orders, 'placeOrder').mockRejectedValue(new Error('Invalid `tx.position.create()` invocation in D:\\secret'));
    await bots.pass(FRIDAY);
    spy.mockRestore();
    const b = await bot('range');
    expect(JSON.stringify(b)).not.toMatch(/secret|invocation/);
    expect(b.decisions[0]!.why).toContain('technical fault');
  });

  it('a trade cut off after the first leg is completed once, and an old one is taken back', async () => {
    await bots.turn(user, 'range', true);
    const place = orders.placeOrder.bind(orders);
    let n = 0;
    const spy = vi.spyOn(orders, 'placeOrder').mockImplementation((u, o) => (++n > 1 ? new Promise(() => undefined) : place(u, o)));
    void bots.pass(FRIDAY);
    await vi.waitFor(() => expect(n).toBe(2), { timeout: 8_000 });
    spy.mockRestore();
    const cut = await prisma.quantBotTrade.findFirstOrThrow({ where: { bot: { userId: user } } });
    await bots.pass(new Date(cut.openedAt.getTime() + 60_000));
    expect((await held()).length).toBe(4);
    expect(await prisma.order.count({ where: { userId: user } })).toBe(4);
    await prisma.quantBotTrade.update({ where: { id: cut.id }, data: { state: 'opening' } });
    await bots.pass(new Date(cut.openedAt.getTime() + 600_000));
    expect(await held()).toEqual([]);
  });

  it('asks the person’s own limit before the first leg, not after the third', async () => {
    const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    await prisma.disciplineSession.create({ data: { userId: user, tradingDate: day, maxMinutes: 600, maxTrades: 3, maxLoss: 10_000 } });
    await bots.turn(user, 'range', true);
    await bots.pass(FRIDAY);
    expect(await prisma.order.count({ where: { userId: user } })).toBe(0);
    expect((await bot('range')).decisions[0]).toMatchObject({ act: 'wait', why: expect.stringContaining('leaves 3 trades for today, and this needs 4') });
  });

  it('does not sell an option the account holds, because the two would cancel out', async () => {
    await bots.turn(user, 'range', true);
    await bots.pass(FRIDAY);
    const sold = (await held()).find((p) => p.quantity < 0)!.instrument.symbol, second = await person();
    await orders.placeOrder(second, { symbol: sold, side: 'BUY', type: 'MARKET', quantity: 65, productType: 'NRML' });
    await bots.turn(second, 'range', true);
    await bots.pass(FRIDAY);
    expect(await prisma.order.count({ where: { userId: second } })).toBe(1);
    expect((await bot('range', second)).decisions[0]).toMatchObject({ act: 'wait', why: expect.stringContaining('other side') });
  });

  it('the spread follows the trend on the day after an expiry', async () => {
    await days('2027-01-05', -1);
    await bots.turn(user, 'spread', true);
    await bots.pass(WEDNESDAY);
    const two = await held();
    expect(two.map((p) => [p.instrument.optionType, p.quantity]).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([['PE', -65], ['PE', 65]]);
  });

  it('the trend bot buys the fund with a tenth, and sells it when the trend ends', async () => {
    await bots.turn(user, 'trend', true);
    await bots.pass(MORNING);
    expect((await held()).map((p) => [p.instrument.symbol, p.quantity])).toEqual([['NIFTYBEES', Math.floor(100_000 / 275)]]);
    await days('2027-01-08', -1);
    await bots.turn(user, 'trend', false); // switched off, and still looked after
    await bots.pass(new Date('2027-01-11T09:30:00+05:30'));
    expect(await held()).toEqual([]);
    expect((await bot('trend')).trades[0]).toMatchObject({ state: 'closed' });
  });

  it('a fund that has become a holding overnight is still the bot’s, and is sold as one', async () => {
    await bots.turn(user, 'trend', true);
    await bots.pass(MORNING);
    const units = (await held())[0]!.quantity;
    await prisma.position.updateMany({ where: { userId: user }, data: { settlesAt: new Date(Date.now() - 1_000) } });
    await settlement.settleUser(user);
    expect(await held()).toEqual([]);
    expect((await prisma.holding.findFirstOrThrow({ where: { userId: user } })).quantity).toBe(units);
    await days('2027-01-08', 1);
    await bots.pass(new Date('2027-01-11T09:30:00+05:30'));
    expect((await bot('trend')).trades).toMatchObject([{ state: 'open', legs: [{ quantity: units }] }]);
    expect((await bot('trend')).decisions[0]).toMatchObject({ day: '2027-01-11', act: 'hold' });
    await days('2027-01-11', -1);
    await bots.pass(new Date('2027-01-12T09:30:00+05:30'));
    expect(await prisma.holding.count({ where: { userId: user } })).toBe(0);
    const t = (await bot('trend')).trades[0]!;
    expect(t.state).toBe('closed');
    expect(t.result!).toBeLessThan(0); expect(t.result!).toBeGreaterThan(-100); // costs alone
    expect(await prisma.order.count({ where: { userId: user } })).toBe(2);
  });

  it('opens nothing: stopped for all, no admin, market shut, old days, another series', async () => {
    const quiet = async (what: string) => { await bots.pass(MORNING); await bots.pass(FRIDAY); expect(await prisma.order.count({ where: { userId: user } }), what).toBe(0); };
    await bots.turn(user, 'range', true); await bots.turn(user, 'trend', true);
    const fresh = () => new Promise((r) => setTimeout(r, 2_100)); // the price service keeps its prices for two seconds
    open = false; await fresh(); await quiet('market shut'); open = true; await fresh();
    await days('2027-01-06', 1); await quiet('the newest day is missing'); await days('2027-01-07', 1);
    served = '2027-01-19';
    await bots.pass(FRIDAY); expect(await prisma.order.count({ where: { userId: user } })).toBe(0); served = EXPIRY;
    await prisma.user.update({ where: { id: user }, data: { isAdmin: false } }); await quiet('no admin');
    await prisma.user.update({ where: { id: user }, data: { isAdmin: true } });
    await prisma.executionControl.create({ data: { id: 'global', entriesHalted: true } }); await quiet('stopped for all');
    expect((await bot('trend')).decisions[0]!.why).toContain('stopped');
  });

  it('never more than three trades for all bots together', async () => {
    for (const k of ['trend', 'dip', 'steady', 'range'] as const) await bots.turn(user, k, true);
    for (const b of await prisma.quantBot.findMany({ where: { userId: user, kind: { not: 'range' } } })) {
      const t = await prisma.quantBotTrade.create({ data: { botId: b.id, state: 'open', plan: [] } });
      await orders.placeOrder(user, { symbol: 'NIFTYBEES', side: 'BUY', type: 'MARKET', quantity: 1, productType: 'CNC', idempotencyKey: `quant:${t.id}:in0` });
    }
    await bots.pass(FRIDAY);
    expect((await bot('range')).decisions[0]).toMatchObject({ act: 'wait', why: expect.stringContaining('3 trades are open') });
  });

  it('one person never sees or closes the trade of another, and a customer sees nothing', async () => {
    await bots.turn(user, 'trend', true);
    await bots.pass(MORNING);
    const other = await person(), customer = await person(false);
    await expect(bots.end(other, 'trend')).rejects.toThrow('no open trade');
    expect((await bot('trend', other)).trades).toEqual([]);
    expect(await bots.view(customer)).toEqual({ allowed: false });
    await expect(bots.turn(customer, 'trend', true)).rejects.toThrow('not open to this account');
    expect(await bots.end(user, 'trend')).toEqual({ closed: true });
    expect(await held()).toEqual([]);
  });

  it('the sheet shows the sums on the chain as it is', async () => {
    const v = await bots.view(user, FRIDAY);
    if (!v.allowed) throw new Error('not allowed');
    expect(v.sums).toMatchObject({ expiry: EXPIRY, daysLeft: 2, strike: 24_000 });
    expect(v.sums!.lines.length).toBe(7);
  });
});
