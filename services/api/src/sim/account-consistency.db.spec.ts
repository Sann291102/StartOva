import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Instrument } from '@prisma/client';
import type { LeaderElectionService } from '../common/leader-election';
import { DisciplineService } from '../discipline/discipline.service';
import { PrismaService } from '../prisma/prisma.service';
import { HoldingsService } from './holdings.service';
import type { LivePrice, MarketPriceService } from './market-price.service';
import { MatchingEngineService } from './matching-engine.service';
import { OrderService } from './order.service';
import type { NotificationService } from '../notification/notification.service';
import { PositionService } from './position.service';
import { SettlementService } from './settlement.service';
import { WalletResetService } from './wallet-reset.service';

/**
 * One paper account, several things happening at the same moment, against a REAL
 * Postgres. Every case here lost or created paper money before the account lock
 * (`account-lock.ts`) existed.
 *
 * After each case the account has to add up:
 *   cash   = starting balance + realised P&L − margin − charges − cost of settled shares
 *   margin = margin of every position + margin blocked by every resting order
 *
 * REAL: schema, orders, fills, matching, settlement, holdings, conversion, reset.
 * STUBBED: only the price source. Every price is TEST DATA.
 *
 * Throwaway database only:
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/sim/account-consistency.db.spec.ts
 */

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('account-consistency.db.spec refuses port 5433 (the shared dev database).');
}
const RUN = Date.now().toString(36).toUpperCase();
const SYMBOL = `TESTACC${RUN}`;

/** While set, every price request waits for it: a slow bridge, on demand. */
let slowPrice: Promise<void> | null = null;
function holdPrices(): () => void {
  let release!: () => void;
  slowPrice = new Promise((resolve) => {
    release = () => {
      slowPrice = null;
      resolve();
    };
  });
  return release;
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Engine = { tick(): Promise<void>; evaluate(order: unknown): Promise<void> };

describe.skipIf(!DATABASE_URL)('a paper account under simultaneous actions (real Postgres)', () => {
  let prisma: PrismaService;
  let orders: OrderService;
  let engine: Engine;
  let settlement: SettlementService;
  let holdings: HoldingsService;
  let positions: PositionService;
  let instrument: Instrument;
  let userId = '';
  const users: string[] = [];
  /** What the app would have told the person. */
  const told: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.DISCIPLINE_OVERRIDE_SECRET ??= 'account-consistency-spec-secret-not-a-real-one';
    prisma = new PrismaService();
    await prisma.$connect();
    // Open the pool first. With one warm connection, "at the same moment" is not.
    await Promise.all(Array.from({ length: 10 }, () => prisma.$queryRaw`SELECT 1 FROM pg_sleep(0.05)`));
    instrument = await prisma.instrument.create({
      data: { symbol: SYMBOL, displayName: `${SYMBOL} (TEST DATA)`, exchange: 'NSE', type: 'EQUITY', lotSize: 1 },
    });
    const prices = {
      resolveInstrument: async () => instrument,
      getPrice: async (): Promise<LivePrice> => {
        if (slowPrice) await slowPrice;
        return { ltp: 100, bid: 100, ask: 100, previousClose: 100, marketOpen: true };
      },
    } as unknown as MarketPriceService;
    const notifications = { create: async (_: string, n: { body: string }) => void told.push(n.body) } as unknown as NotificationService;
    const leader = { register: () => undefined, isLeader: () => true } as unknown as LeaderElectionService;
    orders = new OrderService(prisma, prices, new DisciplineService(prisma), notifications);
    engine = new MatchingEngineService(prisma, prices, orders, leader) as unknown as Engine;
    settlement = new SettlementService(prisma, leader, notifications);
    holdings = new HoldingsService(prisma, prices, settlement);
    positions = new PositionService(prisma, prices, settlement, notifications);
  }, 60_000);

  beforeEach(async () => {
    slowPrice = null;
    told.length = 0;
    // Other tests' resting orders must not be part of this test's engine pass.
    await prisma.order.updateMany({ where: { userId: { in: users }, status: { in: ['OPEN', 'TRIGGER_PENDING'] } }, data: { status: 'EXPIRED' } });
    const user = await prisma.user.create({ data: { email: `account-${RUN.toLowerCase()}-${users.length}@example.com` } });
    userId = user.id;
    users.push(userId);
  });

  afterAll(async () => {
    if (!prisma) return;
    const mine = { where: { userId: { in: users } } };
    await prisma.trade.deleteMany(mine);
    await prisma.position.deleteMany(mine);
    await prisma.holdingSettlement.deleteMany(mine);
    await prisma.holding.deleteMany(mine);
    await prisma.order.deleteMany(mine);
    await prisma.paperWallet.deleteMany(mine);
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.instrument.delete({ where: { id: instrument.id } });
    await prisma.$disconnect();
  }, 60_000);

  const buy = (quantity: number, over = {}) =>
    orders.placeOrder(userId, { symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity, productType: 'CNC', ...over });
  const limit = (quantity: number, over = {}) => buy(quantity, { type: 'LIMIT', price: 90, ...over });
  const resting = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { instrument: true } });
  const wallet = async () => {
    const w = await prisma.paperWallet.findUniqueOrThrow({ where: { userId } });
    return { cash: Number(w.cashBalance), margin: Number(w.marginUsed), start: Number(w.startingBalance), realized: Number(w.realizedPnl) };
  };
  const held = async (productType: 'CNC' | 'MIS' = 'CNC') =>
    (await prisma.position.findFirst({ where: { userId, productType } }))?.quantity ?? 0;
  const together = async (work: Array<Promise<unknown>>) => {
    const results = await Promise.allSettled(work);
    return {
      ok: results.filter((r) => r.status === 'fulfilled').length,
      errors: results.flatMap((r) => (r.status === 'rejected' ? [r.reason as Error] : [])),
    };
  };
  const status = (error: Error) => (error as { getStatus?: () => number }).getStatus?.() ?? 500;

  async function expectAddsUp() {
    const w = await wallet();
    const [ps, os, hs, ts] = await Promise.all([
      prisma.position.findMany({ where: { userId } }),
      prisma.order.findMany({ where: { userId, status: { in: ['OPEN', 'TRIGGER_PENDING'] } } }),
      prisma.holding.findMany({ where: { userId } }),
      prisma.trade.findMany({ where: { userId } }),
    ]);
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    const charges = sum(ts.map((t) => Number(t.charges)));
    const settledCost = sum(hs.map((h) => h.quantity * Number(h.avgCost)));
    expect(w.margin).toBeCloseTo(sum(ps.map((p) => Number(p.marginUsed))) + sum(os.map((o) => Number(o.marginBlocked))), 2);
    expect(w.cash).toBeCloseTo(w.start + w.realized - w.margin - charges - settledCost, 2);
    expect(w.cash).toBeGreaterThanOrEqual(0);
  }

  it('returns the blocked money once when a cancel is sent ten times', async () => {
    const order = await limit(100);
    const r = await together(Array.from({ length: 10 }, () => orders.cancelOrder(userId, order.id)));
    expect(r.ok).toBe(1);
    expect(r.errors.map(status)).toEqual(Array(9).fill(400));
    expect((await wallet()).cash).toBe(1_000_000);
    await expectAddsUp();
  });

  it('never fills an order that was cancelled while its price was on the way', async () => {
    const order = await limit(100, { price: 110 });
    const seen = await resting(order.id);
    const release = holdPrices();
    const pass = engine.evaluate(seen);
    await orders.cancelOrder(userId, order.id);
    release();
    await pass;
    expect((await resting(order.id)).status).toBe('CANCELLED');
    expect(await held()).toBe(0);
    await expectAddsUp();
  });

  it('does not fill the old terms of an order that was changed meanwhile', async () => {
    const order = await limit(100, { price: 110 });
    const seen = await resting(order.id);
    await orders.modifyOrder(userId, order.id, { quantity: 500 });
    await engine.evaluate(seen);
    expect((await resting(order.id)).status).toBe('OPEN');
    await engine.evaluate(await resting(order.id));
    expect(await held()).toBe(500);
    await expectAddsUp();
  });

  it('refuses a change to an order that has been filled', async () => {
    const order = await limit(100, { price: 110 });
    const [, change] = await Promise.allSettled([engine.evaluate(await resting(order.id)), orders.modifyOrder(userId, order.id, { quantity: 200 })]);
    const after = await resting(order.id);
    if (change.status === 'rejected') expect(status(change.reason)).toBe(400);
    expect(await held()).toBe(after.status === 'FILLED' ? after.filledQuantity : 0);
    await expectAddsUp();
  });

  it('leaves a balance reset alone when a fill was already on its way', async () => {
    const order = await limit(100, { price: 110 });
    const seen = await resting(order.id);
    const release = holdPrices();
    const pass = engine.evaluate(seen);
    await new WalletResetService(prisma).reset(userId);
    release();
    await pass;
    expect((await wallet()).cash).toBe(1_000_000);
    expect(await held()).toBe(0);
  });

  it('fills an order once when one engine pass overtakes another', async () => {
    await buy(1);
    await limit(100, { price: 110 });
    const release = holdPrices();
    const first = engine.tick();
    await pause(200);
    const second = engine.tick();
    await pause(200);
    release();
    await Promise.all([first, second]);
    expect(await held()).toBe(101);
    await expectAddsUp();
  });

  it('expires an order once', async () => {
    const order = await limit(100);
    await prisma.order.update({ where: { id: order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const seen = await resting(order.id);
    await Promise.all([engine.evaluate(seen), engine.evaluate(seen), engine.evaluate(seen)]);
    expect((await resting(order.id)).status).toBe('EXPIRED');
    expect((await wallet()).cash).toBe(1_000_000);
  });

  it('keeps every share of twenty orders sent together', async () => {
    const r = await together(Array.from({ length: 20 }, () => buy(10)));
    expect(r.errors).toEqual([]);
    expect(await held()).toBe(200);
    await expectAddsUp();
  });

  it('accepts only the orders the balance can pay for', async () => {
    const rs = await Promise.all(Array.from({ length: 5 }, () => limit(10_000)));
    expect(rs.filter((o) => o.status === 'OPEN')).toHaveLength(1);
    expect(rs.filter((o) => o.status === 'REJECTED').map((o) => o.rejectReason)).toEqual(Array(4).fill('Insufficient margin'));
    const market = await Promise.all(Array.from({ length: 4 }, () => buy(900)));
    expect(market.filter((o) => o.status === 'FILLED').length).toBeLessThanOrEqual(1);
    await expectAddsUp();
  });

  it('opens a new account once when its first orders arrive together', async () => {
    const r = await together([limit(10), limit(10), limit(10)]);
    expect(r.errors).toEqual([]);
    await expectAddsUp();
  });

  it('settles a delivery purchase once however many screens ask', async () => {
    await buy(100);
    await prisma.position.updateMany({ where: { userId }, data: { settlesAt: new Date(Date.now() - 1000) } });
    const r = await together(Array.from({ length: 4 }, () => [holdings.list(userId), positions.list(userId)]).flat());
    expect(r.errors).toEqual([]);
    expect(await prisma.holdingSettlement.count({ where: { userId } })).toBe(1);
    expect((await prisma.holding.findFirstOrThrow({ where: { userId } })).quantity).toBe(100);
    expect((await wallet()).margin).toBe(0);
    await expectAddsUp();
  });

  it('never sells more settled shares than there are', async () => {
    await buy(100);
    await prisma.position.updateMany({ where: { userId }, data: { settlesAt: new Date(Date.now() - 1000) } });
    await settlement.settleUser(userId);
    const r = await together([1, 2, 3].map(() => holdings.sell(userId, instrument.id, 60)));
    expect(r.ok).toBe(1);
    expect(r.errors.map(status)).toEqual([400, 400]);
    expect((await prisma.holding.findFirstOrThrow({ where: { userId } })).quantity).toBe(40);
    await expectAddsUp();
  });

  it('refuses a change from intraday to delivery that the balance cannot pay for', async () => {
    await buy(40_000, { productType: 'MIS' });
    await expect(positions.convert(userId, instrument.id, 'MIS', 'CNC')).rejects.toThrow(/Insufficient margin/);
    expect(await held('MIS')).toBe(40_000);
    await expectAddsUp();
  });

  it('still converts when the balance allows it, once', async () => {
    await buy(100, { productType: 'MIS' });
    const r = await together([1, 2].map(() => positions.convert(userId, instrument.id, 'MIS', 'CNC')));
    expect(r.ok).toBe(1);
    expect(await held('CNC')).toBe(100);
    await expectAddsUp();
  });

  describe('a stop whose position is gone', () => {
    const stop = (quantity: number, over = {}) =>
      orders.placeOrder(userId, { symbol: SYMBOL, side: 'SELL', type: 'SL_M', triggerPrice: 95, quantity, productType: 'MIS', ...over });
    /** The engine pass in which the price has reached the stop. */
    const reach = async (id: string) => {
      await prisma.order.updateMany({ where: { id, status: 'TRIGGER_PENDING' }, data: { triggerPrice: 100 } });
      await engine.evaluate(await resting(id));
    };
    const reason = expect.stringMatching(/position .* closed/i);

    it('is cancelled with the reason when the position is closed by hand', async () => {
      await buy(100, { productType: 'MIS' });
      const order = await stop(100);
      await orders.exitPosition(userId, instrument.id, 'MIS');
      expect(await resting(order.id)).toMatchObject({ status: 'CANCELLED', rejectReason: reason });
      await vi.waitFor(() => expect(told.filter((t) => /was cancelled because/.test(t))).toHaveLength(1));
      await expectAddsUp();
    });

    it('is cancelled when another stop closed the position', async () => {
      await buy(100, { productType: 'MIS' });
      const [first, second] = [await stop(100), await stop(100)];
      await reach(first.id);
      expect((await resting(first.id)).status).toBe('FILLED');
      expect((await resting(second.id)).status).toBe('CANCELLED');
      expect(await held('MIS')).toBe(0);
      await expectAddsUp();
    });

    it('is cancelled when the position turns to the other side', async () => {
      await buy(100, { productType: 'MIS' });
      const order = await stop(100);
      await orders.placeOrder(userId, { symbol: SYMBOL, side: 'SELL', type: 'MARKET', quantity: 150, productType: 'MIS' });
      expect((await resting(order.id)).status).toBe('CANCELLED');
      expect(await held('MIS')).toBe(-50);
    });

    it('is cancelled when the position moves to delivery or settles', async () => {
      await buy(10, { productType: 'MIS' });
      const intraday = await stop(10);
      await positions.convert(userId, instrument.id, 'MIS', 'CNC');
      expect((await resting(intraday.id)).status).toBe('CANCELLED');
      const delivery = await stop(10, { productType: 'CNC' });
      await prisma.position.updateMany({ where: { userId, productType: 'CNC' }, data: { settlesAt: new Date(Date.now() - 1000) } });
      await settlement.settleUser(userId);
      expect((await resting(delivery.id)).status).toBe('CANCELLED');
      await vi.waitFor(() => expect(told.filter((t) => /was cancelled because/.test(t)).length).toBeGreaterThanOrEqual(2));
    });

    it('sells only what is left after a part was sold, and never opens a new position', async () => {
      await buy(100, { productType: 'MIS' });
      const order = await stop(100);
      await orders.placeOrder(userId, { symbol: SYMBOL, side: 'SELL', type: 'MARKET', quantity: 60, productType: 'MIS' });
      await reach(order.id);
      expect(await resting(order.id)).toMatchObject({ status: 'FILLED', filledQuantity: 40 });
      expect(await held('MIS')).toBe(0);
      await expectAddsUp();
    });

    it('cannot be changed into an order that opens the other side', async () => {
      await buy(100, { productType: 'MIS' });
      const order = await stop(100);
      await expect(orders.modifyOrder(userId, order.id, { quantity: 150 })).rejects.toThrow(/cannot be larger/);
      await orders.exitPosition(userId, instrument.id, 'MIS', 60);
      // Only its price is changed: it goes on with what is left.
      await orders.modifyOrder(userId, order.id, { triggerPrice: 96 });
      expect(await resting(order.id)).toMatchObject({ quantity: 40, status: 'TRIGGER_PENDING' });
      expect(Number((await resting(order.id)).marginBlocked)).toBe(0);
      await expectAddsUp();
    });

    it('an own exit made from an old list is refused and opens nothing, and so is an old reversal', async () => {
      const own = { reduceOnly: true, symbol: SYMBOL, side: 'SELL' as const, productType: 'MIS' as const };
      await expect(orders.placeOrder(userId, { ...own, type: 'LIMIT', price: 200, quantity: 10 })).rejects.toThrow(/^reduce-only/);
      await buy(50, { productType: 'MIS' });
      await expect(orders.placeOrder(userId, { ...own, type: 'SL_M', triggerPrice: 90, quantity: 100 })).rejects.toThrow(/^reduce-only/);
      expect(await orders.placeOrder(userId, { ...own, type: 'SL_M', triggerPrice: 90, quantity: 50 })).toMatchObject({ status: 'TRIGGER_PENDING' });
      const turn = { symbol: SYMBOL, side: 'SELL' as const, type: 'MARKET' as const, productType: 'MIS' as const };
      await expect(orders.placeOrder(userId, { ...turn, quantity: 200, expectedPosition: 100 })).rejects.toThrow(/position changed/);
      await orders.placeOrder(userId, { ...turn, quantity: 100, expectedPosition: 50 });
      expect(await held('MIS')).toBe(-50);
      await expectAddsUp();
    });

    it('closes a part on request, never more than is held, and the stop covers the rest', async () => {
      await buy(100, { productType: 'MIS' });
      const order = await stop(100);
      await orders.exitPosition(userId, instrument.id, 'MIS', 30);
      expect(await held('MIS')).toBe(70);
      expect((await resting(order.id)).status).toBe('TRIGGER_PENDING');
      await expect(orders.exitPosition(userId, instrument.id, 'MIS', 71)).rejects.toThrow(/^reduce-only/);
      for (const wrong of [0, -5]) await expect(orders.exitPosition(userId, instrument.id, 'MIS', wrong)).rejects.toThrow(/positive integer/);
      expect(await held('MIS')).toBe(70);
      await expectAddsUp();
    });

    it('leaves orders alone that open a position of their own, and those of other products', async () => {
      await buy(100, { productType: 'MIS' });
      const entry = await limit(5, { productType: 'MIS' });
      const other = await limit(5);
      await orders.exitPosition(userId, instrument.id, 'MIS');
      expect([(await resting(entry.id)).status, (await resting(other.id)).status]).toEqual(['OPEN', 'OPEN']);
      await expectAddsUp();
    });

    it('still costs nothing after its price was changed, even with no cash left', async () => {
      await buy(100, { productType: 'MIS' });
      const order = await stop(100);
      const free = await prisma.paperWallet.findUniqueOrThrow({ where: { userId } });
      await prisma.paperWallet.update({ where: { userId }, data: { cashBalance: 0, startingBalance: { decrement: free.cashBalance } } });
      await orders.modifyOrder(userId, order.id, { triggerPrice: 97 });
      expect(Number((await resting(order.id)).marginBlocked)).toBe(0);
      await expectAddsUp();
    });
  });

  describe('a resting order that fills far from its own price', () => {
    // 1,00,000 shares at 100 need 20,00,000 of margin; the account has 10,00,000.
    const refused = async (id: string) => {
      await engine.evaluate(await resting(id));
      expect(await resting(id)).toMatchObject({ status: 'CANCELLED', rejectReason: expect.stringMatching(/not enough paper money/i) });
      expect(await held('MIS')).toBe(0);
      expect((await wallet()).cash).toBe((await wallet()).start);
      await expectAddsUp();
    };

    it('is cancelled when the account cannot pay for a sale priced at almost nothing', async () => {
      await refused((await buy(100_000, { side: 'SELL', type: 'LIMIT', price: 0.01, productType: 'MIS' })).id);
    });

    it('is cancelled when a stop to buy was triggered from almost nothing', async () => {
      await refused((await buy(100_000, { type: 'SL_M', triggerPrice: 0.01, productType: 'MIS' })).id);
    });

    it('is cancelled when its price was changed to almost nothing', async () => {
      const order = await buy(10_000, { side: 'SELL', type: 'LIMIT', price: 110, productType: 'MIS' });
      await orders.modifyOrder(userId, order.id, { price: 0.01, quantity: 100_000 });
      await refused(order.id);
    });

    it('still fills when the money is there, and always when it closes a position', async () => {
      const cheap = await buy(1_000, { side: 'SELL', type: 'LIMIT', price: 0.01, productType: 'MIS' });
      await engine.evaluate(await resting(cheap.id));
      expect((await resting(cheap.id)).status).toBe('FILLED');
      expect(await held('MIS')).toBe(-1_000);
      const cover = await buy(1_000, { type: 'LIMIT', price: 105, productType: 'MIS' });
      const w = await prisma.paperWallet.findUniqueOrThrow({ where: { userId } });
      await prisma.paperWallet.update({ where: { userId }, data: { cashBalance: 0, startingBalance: { decrement: w.cashBalance } } });
      await engine.evaluate(await resting(cover.id));
      expect((await resting(cover.id)).status).toBe('FILLED');
      expect(await held('MIS')).toBe(0);
      await expectAddsUp();
    });
  });

  it('adds up after a busy mix of actions, without a deadlock', async () => {
    await buy(500, { productType: 'MIS' });
    const work: Array<Promise<unknown>> = [];
    for (let i = 0; i < 12; i++) {
      work.push(buy(5), buy(3, { productType: 'MIS' }), orders.placeOrder(userId, { symbol: SYMBOL, side: 'SELL', type: 'MARKET', quantity: 4, productType: 'MIS' }));
      work.push(limit(7).then((o) => orders.cancelOrder(userId, o.id)));
      work.push(limit(6, { price: 110 }).then(async (o) => engine.evaluate(await resting(o.id))));
      if (i % 4 === 0) work.push(positions.convert(userId, instrument.id, 'CNC', 'MIS').catch(() => undefined), positions.list(userId));
    }
    const r = await together(work);
    expect(r.errors.map((e) => e.message)).toEqual([]);
    await expectAddsUp();
  }, 60_000);
});
