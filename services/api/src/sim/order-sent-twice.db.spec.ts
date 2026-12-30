import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Instrument } from '@prisma/client';
import type { LeaderElectionService } from '../common/leader-election';
import { DisciplineService } from '../discipline/discipline.service';
import type { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { HoldingsService } from './holdings.service';
import type { LivePrice, MarketPriceService } from './market-price.service';
import { OrderService, type PlaceOrderInput } from './order.service';
import { SettlementService } from './settlement.service';

/**
 * An order whose answer was lost on the way back is sent again by the person.
 * With the same `idempotencyKey` it stays ONE order, against a REAL Postgres.
 *
 * STUBBED: only the price source. Every price is TEST DATA.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/sim/order-sent-twice.db.spec.ts
 */

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('order-sent-twice.db.spec refuses port 5433 (the shared dev database).');
}
const RUN = Date.now().toString(36).toUpperCase();
const SYMBOL = `TESTTWICE${RUN}`;

describe.skipIf(!DATABASE_URL)('the same order sent twice (real Postgres)', () => {
  let prisma: PrismaService;
  let orders: OrderService;
  let holdings: HoldingsService;
  let discipline: DisciplineService;
  let instrument: Instrument;
  let userId = '';
  let bridgeDown = false;
  const users: string[] = [];

  const newUser = async () => {
    const user = await prisma.user.create({ data: { email: `twice-${RUN.toLowerCase()}-${users.length}@example.com` } });
    users.push(user.id);
    return user.id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.DISCIPLINE_OVERRIDE_SECRET ??= 'order-sent-twice-spec-secret-not-a-real-one';
    prisma = new PrismaService();
    await prisma.$connect();
    await Promise.all(Array.from({ length: 10 }, () => prisma.$queryRaw`SELECT 1 FROM pg_sleep(0.05)`));
    instrument = await prisma.instrument.create({
      data: { symbol: SYMBOL, displayName: `${SYMBOL} (TEST DATA)`, exchange: 'NSE', type: 'EQUITY', lotSize: 1 },
    });
    const prices = {
      resolveInstrument: async () => instrument,
      getPrice: async (): Promise<LivePrice> => {
        if (bridgeDown) throw new ServiceUnavailableException('no price now');
        return { ltp: 100, bid: 100, ask: 100, previousClose: 100, marketOpen: true };
      },
    } as unknown as MarketPriceService;
    const notifications = { create: async () => undefined } as unknown as NotificationService;
    const leader = { register: () => undefined, isLeader: () => true } as unknown as LeaderElectionService;
    discipline = new DisciplineService(prisma);
    orders = new OrderService(prisma, prices, discipline, notifications);
    holdings = new HoldingsService(prisma, prices, new SettlementService(prisma, leader, notifications));
  }, 60_000);

  beforeEach(async () => {
    bridgeDown = false;
    userId = await newUser();
  });

  afterAll(async () => {
    if (!prisma) return;
    const mine = { where: { userId: { in: users } } };
    await prisma.trade.deleteMany(mine);
    await prisma.position.deleteMany(mine);
    await prisma.holding.deleteMany(mine);
    await prisma.order.deleteMany(mine);
    await prisma.paperWallet.deleteMany(mine);
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.instrument.delete({ where: { id: instrument.id } });
    await prisma.$disconnect();
  }, 60_000);

  const buy = (idempotencyKey: string | undefined, over: Partial<PlaceOrderInput> = {}, who = userId) =>
    orders.placeOrder(who, { symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: 10, productType: 'CNC', idempotencyKey, ...over });
  const book = async (who = userId) => ({
    orders: await prisma.order.count({ where: { userId: who } }),
    trades: await prisma.trade.count({ where: { userId: who } }),
    held: (await prisma.position.findFirst({ where: { userId: who } }))?.quantity ?? 0,
    margin: Number((await prisma.paperWallet.findUnique({ where: { userId: who } }))?.marginUsed ?? 0),
  });
  const status = (error: unknown) => (error as { getStatus?: () => number }).getStatus?.() ?? 500;

  it('is placed once, and the second answer is the first order', async () => {
    const key = randomUUID();
    const first = await buy(key);
    const again = await buy(key);
    expect(again.id).toBe(first.id);
    expect(await book()).toEqual({ orders: 1, trades: 1, held: 10, margin: 1000 });
  });

  it('says so in the second answer only', async () => {
    const key = randomUUID();
    expect(await buy(key)).not.toHaveProperty('alreadyPlaced');
    expect(await buy(key)).toHaveProperty('alreadyPlaced', true);
  });

  it('is placed once when ten arrive at the same moment', async () => {
    const key = randomUUID();
    const answers = await Promise.all(Array.from({ length: 10 }, () => buy(key)));
    expect(new Set(answers.map((o) => o.id)).size).toBe(1);
    expect(await book()).toEqual({ orders: 1, trades: 1, held: 10, margin: 1000 });
  });

  it('answers with the first order while there is no price', async () => {
    const key = randomUUID();
    const first = await buy(key);
    bridgeDown = true;
    expect((await buy(key)).id).toBe(first.id);
  });

  it('does not ask for a reason when the first one used up the trades of the day', async () => {
    // `startSession` opens the day at any hour, so the test does not wait for the market.
    await discipline.startSession(userId, { maxMinutes: 240, maxTrades: 1, maxLoss: 10_000 });
    const key = randomUUID();
    const first = await buy(key);
    expect((await buy(key)).id).toBe(first.id);
    // Another order still meets the limit.
    expect(status(await buy(randomUUID()).catch((e: unknown) => e))).toBe(409);
  });

  it('keeps a refused order refused, once, also at the same moment', async () => {
    const key = randomUUID();
    const answers = await Promise.all(Array.from({ length: 5 }, () => buy(key, { quantity: 1_000_000 })));
    expect(answers.map((o) => o.status)).toEqual(Array(5).fill('REJECTED'));
    expect(new Set(answers.map((o) => o.id)).size).toBe(1);
    expect((await book()).orders).toBe(1);
  });

  it('holds the money of a waiting order back once, also after the order was changed', async () => {
    const key = randomUUID();
    const waiting = { type: 'LIMIT', price: 90 } as const;
    const first = await buy(key, waiting);
    expect((await buy(key, waiting)).id).toBe(first.id);
    expect(await book()).toEqual({ orders: 1, trades: 0, held: 0, margin: 900 });
    await orders.modifyOrder(userId, first.id, { quantity: 5 });
    expect((await buy(key, waiting)).id).toBe(first.id);
    expect((await book()).orders).toBe(1);
  });

  it('refuses another order under the same key', async () => {
    const key = randomUUID();
    await buy(key);
    for (const other of [{ quantity: 20 }, { side: 'SELL' }, { symbol: 'TESTOTHER' }, { productType: 'MIS' }, { type: 'LIMIT', price: 90 }] as const) {
      expect(status(await buy(key, other).catch((e: unknown) => e))).toBe(409);
    }
    expect((await book()).orders).toBe(1);
  });

  it('never shows one person the order of another', async () => {
    const key = randomUUID();
    const mine = await buy(key);
    const other = await newUser();
    const theirs = await buy(key, {}, other);
    expect(theirs.id).not.toBe(mine.id);
    expect(theirs.userId).toBe(other);
    expect((await book(other)).orders).toBe(1);
  });

  it('two orders with their own keys, or without one, stay two orders', async () => {
    await buy(randomUUID());
    await buy(randomUUID());
    await buy(undefined);
    await buy(undefined);
    expect(await book()).toEqual({ orders: 4, trades: 4, held: 40, margin: 4000 });
  });

  it('closes a part of a position once', async () => {
    await buy(undefined);
    const key = randomUUID();
    const close = (quantity: number, k: string) => orders.exitPosition(userId, instrument.id, 'CNC', quantity, k);
    const first = await close(4, key);
    expect((await close(4, key)).id).toBe(first.id);
    expect((await book()).held).toBe(6);
    // The last part: the position is gone when the second one arrives.
    const last = randomUUID();
    const answers = await Promise.all([close(6, last), close(6, last)]);
    expect(answers[0].id).toBe(answers[1].id);
    expect((await close(6, last)).id).toBe(answers[0].id);
    expect(await book()).toMatchObject({ held: 0, orders: 3 });
  });

  it('sells settled shares once', async () => {
    await prisma.paperWallet.create({ data: { userId } });
    await prisma.holding.create({ data: { userId, instrumentId: instrument.id, quantity: 10, avgCost: 90 } });
    const left = async () => (await prisma.holding.findFirst({ where: { userId } }))?.quantity ?? 0;
    const key = randomUUID();
    const sell = (quantity: number, k?: string) => holdings.sell(userId, instrument.id, quantity, k);
    expect((await sell(4, key))?.quantity).toBe(6);
    expect(await sell(4, key)).toMatchObject({ quantity: 6, alreadyPlaced: true });
    expect(await left()).toBe(6);
    // The last ones: nothing is left when the second one arrives.
    const last = randomUUID();
    expect(await Promise.all([sell(6, last), sell(6, last)])).toEqual([null, null]);
    expect(await sell(6, last)).toBeNull();
    expect(await book()).toMatchObject({ orders: 2, trades: 2 });
    expect(status(await sell(1, last).catch((e: unknown) => e))).toBe(409);
  });
});
