import { describe, expect, it, vi } from 'vitest';
import { BillingFulfilmentService } from './billing-fulfilment.service';

/**
 * A StartOva Intelligence pass bought while another pass of the same plan is
 * still running starts where that one ends (owner pricing 2026-12-22), so
 * buying early never loses paid days. Unit level: the transaction is a stub
 * that records what fulfilment asked for.
 */

const DAY = 86_400_000;

type Row = { id: string; expiresAt: Date; plan: { code: string } };

function harness(running: Date | null, itemId = 'intelligence_monthly', rows: Row[] = running ? [{ id: 's-old', expiresAt: running, plan: { code: 'intelligence' } }] : []) {
  const order = {
    id: 'o1',
    userId: 'u1',
    itemId,
    kind: 'one_time',
    status: 'pending',
    totalMinor: 221200,
    subtotalMinor: 221200,
    taxMinor: 0,
    currency: 'inr',
    taxCalculationId: null,
    savePaymentMethod: false,
  };
  const findMany = vi.fn(async () => rows);
  const moved = vi.fn(async (_: { where: { id: string }; data: { expiresAt: Date } }) => ({ count: 1 }));
  const paid = vi.fn(async () => ({ count: 1 }));
  const subUpdate = vi.fn(async () => ({}));
  const tx = {
    $queryRaw: vi.fn(async () => []),
    billingOrder: { updateMany: paid, update: vi.fn(async () => ({})) },
    billingTransaction: { createMany: vi.fn(async () => ({ count: 1 })) },
    subscription: { findMany, update: subUpdate, updateMany: moved },
    usageCounter: { createMany: vi.fn(async () => ({ count: 1 })) },
  };
  const prisma = {
    billingOrder: { findUnique: vi.fn(async () => order), update: vi.fn(async () => ({})) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    user: { findUnique: vi.fn(async () => null) },
    auditEvent: { create: vi.fn(async () => ({})) },
    billingAuditEvent: { create: vi.fn(async () => ({})) },
  };
  const activate = vi.fn(async () => ({ id: 's-new' }));
  const svc = new BillingFulfilmentService(
    prisma as never,
    { enabled: false } as never,
    { activate } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const pi = { id: 'pi_1', amount_received: 221200, currency: 'inr', status: 'succeeded', latest_charge: 'ch_1', metadata: {} };
  return { svc, pi, findMany, activate, subUpdate, moved, paid };
}

describe('Intelligence pass stacking', () => {
  it('a first pass runs for its days from now', async () => {
    const h = harness(null);
    const before = Date.now();
    await h.svc.onPaymentIntentSucceeded(h.pi as never).catch(() => undefined);
    const [, plan, opts] = h.activate.mock.calls[0] as unknown as [string, string, { expiresAt: Date }];
    expect(plan).toBe('intelligence');
    const ms = opts.expiresAt.getTime() - before;
    expect(ms).toBeGreaterThanOrEqual(28 * DAY - 5_000);
    expect(ms).toBeLessThanOrEqual(28 * DAY + 5_000);
    // Looked at this customer's Intelligence passes, paused ones included.
    expect(h.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: 'u1', plan: { code: { in: ['intelligence_basic', 'intelligence', 'intelligence_gold', 'intelligence_premium'] } }, status: { in: ['ACTIVE', 'TRIALING', 'SUSPENDED'] } }) }),
    );
  });

  it('a payment for an old pass already made is honoured after the three plans opened', async () => {
    vi.stubEnv('INTELLIGENCE_PLANS_ON_SALE', 'basic,gold');
    const h = harness(null);
    await h.svc.onPaymentIntentSucceeded(h.pi as never).catch(() => undefined);
    vi.unstubAllEnvs();
    expect(h.activate).toHaveBeenCalledTimes(1);
  });

  it('a second pass starts where the running one ends', async () => {
    const ends = new Date(Date.now() + 10 * DAY);
    const h = harness(ends);
    await h.svc.onPaymentIntentSucceeded(h.pi as never).catch(() => undefined);
    const [, , opts] = h.activate.mock.calls[0] as unknown as [string, string, { expiresAt: Date }];
    expect(opts.expiresAt.getTime()).toBe(ends.getTime() + 28 * DAY);
  });

  it('a full refund of a pass takes its unused days out of the pass stacked after it', async () => {
    const now = Date.now();
    // Pass A: 168 days bought 10 days ago, so 158 days left. Pass B (1 day) was stacked after A.
    const aEnds = new Date(now + 158 * DAY);
    const bEnds = new Date(aEnds.getTime() + 1 * DAY);
    const order = { id: 'oA', userId: 'u1', itemId: 'intelligence_half_yearly', subscriptionId: 'sA', refundedMinor: 0 };
    const updates: Array<{ id: string; expiresAt: Date }> = [];
    const tx = {
      subscription: {
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: { expiresAt: Date } }) => {
          updates.push({ id: where.id, expiresAt: data.expiresAt });
          return {};
        }),
        findMany: vi.fn(async () => [{ id: 'sA', expiresAt: aEnds, plan: { code: 'intelligence' } }, { id: 'sB', expiresAt: bEnds, plan: { code: 'intelligence' } }]),
        updateMany: vi.fn(async ({ where, data }: { where: { id: string }; data: { expiresAt: Date } }) => {
          updates.push({ id: where.id, expiresAt: data.expiresAt });
          return { count: 1 };
        }),
      },
      $queryRaw: vi.fn(async () => []),
    };
    const prisma = {
      billingOrder: { findUnique: vi.fn(async () => order), update: vi.fn(async () => ({})) },
      billingTransaction: { createMany: vi.fn(async () => ({ count: 1 })) },
      subscription: { findUnique: vi.fn(async () => ({ id: 'sA', planId: 'p-int', expiresAt: aEnds, billingReference: 'pi_A' })) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
      auditEvent: { create: vi.fn(async () => ({})) },
      user: { findUnique: vi.fn(async () => null) },
    };
    const svc = new BillingFulfilmentService(
      prisma as never,
      { enabled: false } as never,
      {} as never,
      { dispatch: vi.fn() } as never,
      { create: vi.fn(async () => ({})) } as never,
      {} as never,
    );
    await svc.onChargeRefunded({ id: 'ch_A', payment_intent: 'pi_A', amount_refunded: 991200, amount: 991200, currency: 'inr' } as never);
    const b = updates.find((u) => u.id === 'sB')!;
    // B now ends about 1 day from now, not 159 days from now.
    expect(b.expiresAt.getTime() - now).toBeGreaterThan(1 * DAY - 60_000);
    expect(b.expiresAt.getTime() - now).toBeLessThan(1 * DAY + 60_000);
    expect(updates.find((u) => u.id === 'sA')!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('access an operator granted is never moved', async () => {
    const h = harness(null, 'intelligence_monthly', [{ id: 'sBasic', expiresAt: new Date(Date.now() + 20 * DAY), plan: { code: 'intelligence_basic' } }]);
    await h.svc.onPaymentIntentSucceeded(h.pi as never).catch(() => undefined);
    expect(h.moved.mock.calls[0]![0].where).toEqual({ id: 'sBasic', billingReference: { startsWith: 'pi_' } });
  });

  it('a payment Stripe reports twice moves the waiting days once', async () => {
    const ends = Date.now() + 20 * DAY;
    const h = harness(null, 'intelligence_monthly', [{ id: 'sBasic', expiresAt: new Date(ends), plan: { code: 'intelligence_basic' } }]);
    await h.svc.onPaymentIntentSucceeded(h.pi as never).catch(() => undefined);
    h.paid.mockResolvedValue({ count: 0 });
    await h.svc.onPaymentIntentSucceeded(h.pi as never).catch(() => undefined);
    expect(h.moved).toHaveBeenCalledTimes(1);
    expect(h.moved.mock.calls[0]![0].data.expiresAt.getTime()).toBe(ends + 28 * DAY);
    expect(h.activate).toHaveBeenCalledTimes(1);
  });

  it('a paid pass is not recorded as a trial', async () => {
    const h = harness(null);
    await h.svc.onPaymentIntentSucceeded(h.pi as never).catch(() => undefined);
    expect(h.subUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ trialEndsAt: null }) }));
  });
});
