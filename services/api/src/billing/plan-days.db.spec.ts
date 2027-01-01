/**
 * Buying, moving up and refunding against a real Postgres: what fulfilment
 * writes for Basic and Gold, and two payments confirmed at the same moment.
 * Stripe is off; its two messages are handed to the service as it sends them.
 *
 * Skips without TEST_DATABASE_URL; refuses port 5433 (the shared development
 * database). Creates its own throwaway @example.com people and deletes them.
 */
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { BillingFulfilmentService } from './billing-fulfilment.service';
import { billingItem } from './billing.catalog';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('plan-days.db.spec refuses to run against port 5433 (the shared development database).');
}
const DAY = 86_400_000;
const MARK = `plandays-${Date.now()}`;

describe.skipIf(!DATABASE_URL)('paid days in the database', () => {
  let prisma: PrismaClient;
  let svc: BillingFulfilmentService;
  let n = 0;
  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const quiet = { dispatch: () => undefined, create: async () => undefined };
    svc = new BillingFulfilmentService(prisma as never, { enabled: false } as never, new EntitlementsService(prisma as never), quiet as never, quiet as never, {} as never);
  });
  afterAll(async () => {
    await prisma.billingOrder.deleteMany({ where: { user: { email: { startsWith: MARK } } } });
    await prisma.subscription.deleteMany({ where: { user: { email: { startsWith: MARK } } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
    await prisma.$disconnect();
  });

  const person = async () => (await prisma.user.create({ data: { email: `${MARK}-${++n}@example.com`, firstName: 'Plan', lastName: 'Days' } as never })).id;
  async function order(userId: string, itemId: string) {
    const item = billingItem(itemId)!, pi = `pi_${MARK}_${++n}`;
    const row = await prisma.billingOrder.create({ data: { userId, itemId, kind: 'one_time', status: 'pending', currency: 'inr', subtotalMinor: item.amountMinor, taxMinor: 0, totalMinor: item.amountMinor, idempotencyKey: pi, stripePaymentIntentId: pi } as never });
    return { id: row.id, pi: { id: pi, amount_received: item.amountMinor, currency: 'inr', status: 'succeeded', latest_charge: `ch_${pi}`, metadata: { orderId: row.id } } };
  }
  const pay = async (userId: string, itemId: string) => { const o = await order(userId, itemId); await svc.onPaymentIntentSucceeded(o.pi as never); return o; };
  const refund = (o: Awaited<ReturnType<typeof order>>) => svc.onChargeRefunded({ id: o.pi.latest_charge, payment_intent: o.pi.id, amount: o.pi.amount_received, amount_refunded: o.pi.amount_received, currency: 'inr' } as never);
  const left = async (userId: string) => {
    const rows = await prisma.subscription.findMany({ where: { userId, status: 'ACTIVE' }, include: { plan: true } });
    return Object.fromEntries(rows.map((r) => [r.plan.code.replace('intelligence_', ''), Math.round((r.expiresAt!.getTime() - Date.now()) / DAY)]).sort());
  };

  it('Basic, then Gold: Gold runs first and no day is lost; a refund of Gold gives Basic back', async () => {
    const u = await person();
    await pay(u, 'intelligence_basic_28d');
    expect(await left(u)).toEqual({ basic: 28 });
    const gold = await pay(u, 'intelligence_gold_28d');
    expect(await left(u)).toEqual({ basic: 56, gold: 28 });
    await svc.onPaymentIntentSucceeded(gold.pi as never); // Stripe says it twice
    expect(await left(u)).toEqual({ basic: 56, gold: 28 });
    await refund(gold);
    expect(await left(u)).toEqual({ basic: 28 });
  });

  it('Gold and Basic paid in the same moment end up one after the other, whichever is first', async () => {
    const u = await person();
    const [a, b] = [await order(u, 'intelligence_gold_28d'), await order(u, 'intelligence_basic_28d')];
    await Promise.all([svc.onPaymentIntentSucceeded(a.pi as never), svc.onPaymentIntentSucceeded(b.pi as never)]);
    expect(await left(u)).toEqual({ basic: 56, gold: 28 });
  });

  it('knows who has all of it without a pass: a renewing earlier plan or an admin grant, not a pass', async () => {
    const access = new EntitlementsService(prisma as never);
    const [passHolder, earlier, given, basic] = [await person(), await person(), await person(), await person()];
    await pay(passHolder, 'intelligence_quarterly');
    await pay(basic, 'intelligence_basic_28d');
    await access.activate(earlier, 'sentinel_pro', { expiresAt: new Date(Date.now() + 10 * DAY) });
    await access.createOverride({ userId: given, capability: 'intelligence_addon', granted: true, reason: 'spec', grantedBy: 'spec' });
    expect(await Promise.all([passHolder, earlier, given, basic].map((u) => access.hasFullIntelligence(u)))).toEqual([false, true, true, false]);
    await prisma.entitlementOverride.deleteMany({ where: { userId: given } });
  });

  it('an old pass keeps its days, and its refund takes only its own', async () => {
    const u = await person();
    const old = await pay(u, 'intelligence_quarterly');
    await pay(u, 'intelligence_basic_28d');
    expect(await left(u)).toEqual({ basic: 112, intelligence: 84 });
    await refund(old);
    expect(await left(u)).toEqual({ basic: 28 });
  });
});
