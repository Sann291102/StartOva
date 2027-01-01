import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Instrument } from '@prisma/client';
import type { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import type { LivePrice, MarketPriceService } from '../sim/market-price.service';
import { OrderService, type PlaceOrderInput } from '../sim/order.service';
import { DisciplineService } from './discipline.service';
import { istDateKey } from './market-calendar';

/**
 * The pause after a losing trade, through the real order engine and a REAL
 * Postgres.
 *
 * STUBBED: only the price source. Every price is TEST DATA.
 *
 * The order engine works with the time of now, and now may be a Sunday. So the
 * day is opened here as the rules would open it on a trading day; that opening
 * itself is tested with fixed days further down.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/discipline/discipline-pause.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('discipline-pause.db.spec refuses port 5433 (the shared dev database).');

const RUN = Date.now().toString(36).toUpperCase();
const RULES = { maxMinutes: 1440, maxTrades: 100, maxLoss: 1_000_000, targetProfit: null };
const ist = (day: string, time: string) => new Date(`2026-12-${day}T${time}:00+05:30`);

describe.skipIf(!DATABASE_URL)('the pause after a losing trade (real Postgres)', { timeout: 30_000 }, () => {
  let prisma: PrismaService;
  let discipline: DisciplineService;
  let orders: OrderService;
  let instrument: Instrument;
  let me = '';
  let price = 100;
  const users: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.DISCIPLINE_OVERRIDE_SECRET ??= 'discipline-pause-spec-secret-not-a-real-one';
    prisma = new PrismaService();
    await prisma.$connect();
    instrument = await prisma.instrument.create({ data: { symbol: `TESTPAUSE${RUN}`, displayName: 'TEST DATA', exchange: 'NSE', type: 'EQUITY', lotSize: 1 } });
    const prices = {
      resolveInstrument: async () => instrument,
      getPrice: async (): Promise<LivePrice> => ({ ltp: price, bid: price, ask: price, previousClose: 100, marketOpen: true }),
    } as unknown as MarketPriceService;
    discipline = new DisciplineService(prisma);
    orders = new OrderService(prisma, prices, discipline, { create: async () => undefined } as unknown as NotificationService);
  }, 60_000);
  beforeEach(async () => {
    price = 100;
    me = (await prisma.user.create({ data: { email: `pause-${randomUUID()}@example.com` } })).id;
    users.push(me);
  });
  afterAll(async () => {
    if (!prisma) return;
    const mine = { where: { userId: { in: users } } };
    await prisma.trade.deleteMany(mine);
    await prisma.position.deleteMany(mine);
    await prisma.order.deleteMany(mine);
    await prisma.paperWallet.deleteMany(mine);
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.instrument.delete({ where: { id: instrument.id } });
    await prisma.$disconnect();
  }, 60_000);

  /** A day under way with this pause. */
  const day = (pauseMinutes: number, over = {}) => prisma.disciplineSession.create({ data: { ...RULES, ...over, userId: me, tradingDate: istDateKey(new Date()), pauseMinutes } });
  const order = (side: 'BUY' | 'SELL', quantity = 10, over: Partial<PlaceOrderInput> = {}) =>
    orders.placeOrder(me, { symbol: instrument.symbol, side, type: 'MARKET', quantity, productType: 'CNC', ...over });
  const held = async () => (await prisma.position.findFirst({ where: { userId: me } }))?.quantity ?? 0;
  const count = () => prisma.order.count({ where: { userId: me } });
  const PAUSED = { status: 409, response: { error: 'discipline_pause' } };
  /** Buys at 100 and sells at 90. */
  const lose = async () => { await order('BUY'); price = 90; await order('SELL'); };

  it('after a loss nothing new is opened, and no order is left behind', async () => {
    await day(15);
    await lose();
    await expect(order('BUY')).rejects.toMatchObject(PAUSED);
    await expect(order('BUY', 1, { type: 'LIMIT', price: 80 })).rejects.toMatchObject(PAUSED);
    await expect(order('SELL', 1, { type: 'SL_M', triggerPrice: 80 })).rejects.toMatchObject(PAUSED);
    expect([await held(), await count()]).toEqual([0, 2]);
  });

  it('a typed reason does not get around it', async () => {
    await day(15, { maxTrades: 1 });
    await lose();
    // The trade limit is reached as well. It would ask for a reason; the pause comes first and asks nothing.
    const refused = await order('BUY').catch((e) => e.getResponse());
    expect(refused).toMatchObject({ error: 'discipline_pause' });
    expect(refused).not.toHaveProperty('overrideToken');
    await expect(order('BUY', 10, { overrideToken: 'any', overrideReason: 'I am calm again and I know exactly what I am doing here' })).rejects.toMatchObject(PAUSED);
  });

  it('a position that is still open can be closed, in parts and with a stop', async () => {
    await day(15);
    await order('BUY', 20);
    price = 90;
    await order('SELL', 5);
    await expect(order('BUY', 1)).rejects.toMatchObject(PAUSED);
    await order('SELL', 5);
    expect((await order('SELL', 10, { type: 'SL_M', triggerPrice: 80 })).status).toBe('TRIGGER_PENDING');
    await order('SELL', 10);
    expect(await held()).toBe(0);
  });

  it('a gain starts no pause, and neither does a trade closed at its own price', async () => {
    await day(15);
    await order('BUY');
    await order('SELL');
    await order('BUY');
    price = 110;
    await order('SELL');
    await order('BUY');
    expect(await held()).toBe(10);
  });

  it('without a pause everything stays as it was', async () => {
    await day(0);
    await lose();
    await order('BUY');
    expect(await held()).toBe(10);
  });

  it('a loss taken by a stop starts it too', async () => {
    await day(15);
    await order('BUY');
    const stop = await order('SELL', 10, { type: 'SL_M', triggerPrice: 95 });
    // As the matching engine fills a stop that was reached.
    await prisma.$transaction(async (tx) => orders.executeFill(tx, await tx.order.findUniqueOrThrow({ where: { id: stop.id } }), instrument, 94, 10, 94, 100));
    await expect(order('BUY')).rejects.toMatchObject(PAUSED);
  });

  it('ends by itself', async () => {
    await day(15);
    await lose();
    await prisma.trade.updateMany({ where: { userId: me }, data: { executedAt: new Date(Date.now() - 15 * 60_000 - 1000) } });
    await order('BUY');
    expect(await held()).toBe(10);
  });

  it('closing at a loss and turning round in one order is refused whole', async () => {
    await day(15);
    await order('BUY');
    price = 90;
    await expect(order('SELL', 20)).rejects.toMatchObject({ status: 409, response: { error: 'discipline_pause', pausedUntil: null, message: expect.stringContaining('Close it first') } });
    expect([await held(), await count()]).toEqual([10, 1]);
    expect(Number((await prisma.paperWallet.findUniqueOrThrow({ where: { userId: me } })).realizedPnl)).toBe(0);
    // With a gain it may turn.
    price = 110;
    await order('SELL', 20);
    expect(await held()).toBe(-10);
  });

  it('an order sent while the losing close is still on its way does not slip in', async () => {
    await day(15);
    await order('BUY');
    price = 90;
    const [closed, again] = await Promise.allSettled([order('SELL'), order('BUY', 3)]);
    expect(closed.status).toBe('fulfilled');
    // Whoever is first: bought more before the loss, or refused after it. Never a new position after the loss.
    const trades = await prisma.trade.findMany({ where: { userId: me }, orderBy: { executedAt: 'asc' } });
    const loss = trades.findIndex((t) => Number(t.realizedPnl) < 0);
    expect(trades.slice(loss + 1)).toEqual([]);
    if (again.status === 'rejected') expect(again.reason).toMatchObject(PAUSED);
  });

  it('an entry that waited from before stays, and cannot be changed into a new one', async () => {
    await day(15);
    const waiting = await order('BUY', 5, { type: 'LIMIT', price: 70 });
    await lose();
    await expect(orders.modifyOrder(me, waiting.id, { price: 90 })).rejects.toMatchObject(PAUSED);
    await expect(orders.modifyOrder(me, waiting.id, { quantity: 50 })).rejects.toMatchObject(PAUSED);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ status: 'OPEN', quantity: 5 });
    await orders.cancelOrder(me, waiting.id);
  });

  it('a stop on an open position can be moved during the pause', async () => {
    await day(15);
    await order('BUY', 20);
    price = 90;
    await order('SELL', 10);
    const stop = await order('SELL', 10, { type: 'SL_M', triggerPrice: 80 });
    expect(Number((await orders.modifyOrder(me, stop.id, { triggerPrice: 85 })).triggerPrice)).toBe(85);
  });

  it('holds for an agent in that account as well, and never for another person', async () => {
    await day(15);
    await order('BUY', 10, { placedByAgent: 'test-agent' });
    price = 90;
    await order('SELL', 10, { placedByAgent: 'test-agent' });
    await expect(order('BUY', 10, { placedByAgent: 'test-agent' })).rejects.toMatchObject(PAUSED);
    me = (await prisma.user.create({ data: { email: `pause-${randomUUID()}@example.com` } })).id;
    users.push(me);
    await day(15);
    await order('BUY');
    expect(await held()).toBe(10);
  });

  describe('in the rules', () => {
    /** One closing trade of this day, booked as the order engine books it. */
    const booked = async (executedAt: Date, realizedPnl: number) => {
      const o = await prisma.order.create({ data: { userId: me, instrumentId: instrument.id, side: 'SELL', quantity: 1 } });
      await prisma.trade.create({ data: { orderId: o.id, userId: me, instrumentId: instrument.id, side: 'SELL', quantity: 1, fillPrice: 90, charges: 0, realizedPnl, executedAt } });
    };

    it('a loss before the day was opened counts: closed first thing, bought again at once', async () => {
      await discipline.saveRules(me, { ...RULES, pauseMinutes: 15 }, ist('23', '10:00'));
      await booked(ist('24', '09:16'), -750);
      await expect(discipline.evaluatePlacement(me, 'open', {}, ist('24', '09:17'))).rejects.toMatchObject(PAUSED);
      await expect(discipline.evaluatePlacement(me, 'reduce', {}, ist('24', '09:17'))).resolves.toBeTruthy();
      await expect(discipline.evaluatePlacement(me, 'open', {}, ist('24', '09:31'))).resolves.toBeTruthy();
    });

    it('the newest loss counts, and the day says until when', async () => {
      await discipline.saveRules(me, { ...RULES, pauseMinutes: 15 }, ist('24', '10:00'));
      expect((await discipline.today(me, ist('24', '10:01'))).session).toMatchObject({ pauseMinutes: 15, pausedUntil: null });
      await booked(ist('24', '11:00'), -10);
      await booked(ist('24', '11:10'), -10);
      await booked(ist('24', '11:12'), 500);
      expect((await discipline.today(me, ist('24', '11:16'))).session).toMatchObject({ pausedUntil: ist('24', '11:25').toISOString() });
      expect((await discipline.today(me, ist('24', '11:25'))).session).toMatchObject({ pausedUntil: null });
    });

    it('made longer while it runs, it runs longer; made shorter, it stays today', async () => {
      await discipline.saveRules(me, { ...RULES, pauseMinutes: 15 }, ist('24', '10:00'));
      await booked(ist('24', '11:00'), -10);
      await discipline.saveRules(me, { ...RULES, pauseMinutes: 30 }, ist('24', '11:05'));
      expect((await discipline.today(me, ist('24', '11:06'))).session).toMatchObject({ pausedUntil: ist('24', '11:30').toISOString() });
      const answer = await discipline.saveRules(me, { ...RULES, pauseMinutes: 0 }, ist('24', '11:07'));
      expect(answer).toMatchObject({ rules: { pauseMinutes: 30 }, next: { from: '2026-12-28', pauseMinutes: 0 } });
      await expect(discipline.evaluatePlacement(me, 'open', {}, ist('24', '11:08'))).rejects.toMatchObject(PAUSED);
      expect((await discipline.today(me, ist('28', '10:00'))).session).toMatchObject({ pauseMinutes: 0 });
    });

    it('a page that does not know the pause leaves it as it is, also one that waits', async () => {
      await discipline.saveRules(me, { ...RULES, pauseMinutes: 15 }, ist('24', '10:00'));
      expect(await discipline.saveRules(me, { ...RULES, maxTrades: 50 }, ist('24', '10:05'))).toMatchObject({ rules: { maxTrades: 50, pauseMinutes: 15 }, next: null });
      await discipline.saveRules(me, { ...RULES, maxTrades: 50, pauseMinutes: 5 }, ist('24', '10:06'));
      expect(await discipline.saveRules(me, { ...RULES, maxTrades: 40 }, ist('24', '10:07'))).toMatchObject({ rules: { maxTrades: 40, pauseMinutes: 15 }, next: { maxTrades: 40, pauseMinutes: 5 } });
    });

    it('nobody has one before they choose it', async () => {
      await discipline.saveRules(me, RULES, ist('24', '10:00'));
      expect((await discipline.rules(me, ist('24', '10:01'))).rules).toMatchObject({ pauseMinutes: 0 });
    });
  });
});
