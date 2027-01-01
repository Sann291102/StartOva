import { describe, expect, it, vi } from 'vitest';
import { BillingFulfilmentService } from './billing-fulfilment.service';

/**
 * Disputes (chargebacks). A chargeback pauses the access the payment bought;
 * a won dispute restores it; a lost one ends it the way a full refund does.
 * An inquiry takes no money and changes no access. Every event is recorded
 * once: a replay (the transaction row already exists) changes nothing.
 * Unit level: Prisma is a stub that records what fulfilment asked for.
 */

const DAY = 86_400_000;

function harness(opts: { recorded?: number; order?: Record<string, unknown> } = {}) {
  const order = { id: 'o1', userId: 'u1', itemId: 'intelligence_monthly', subscriptionId: 's1', refundedMinor: 0, status: 'paid', ...opts.order };
  const ent = { id: 's1', planId: 'p-int', expiresAt: new Date(Date.now() + 20 * DAY), billingReference: 'pi_1' };
  const tx = {
    $queryRaw: vi.fn(async () => []),
    subscription: { update: vi.fn(async () => ({})), findMany: vi.fn(async () => []) },
  };
  const prisma = {
    billingOrder: { findUnique: vi.fn(async () => order), updateMany: vi.fn(async () => ({ count: 1 })) },
    billingTransaction: { createMany: vi.fn(async () => ({ count: opts.recorded ?? 1 })) },
    subscription: { updateMany: vi.fn(async () => ({ count: 1 })), findUnique: vi.fn(async () => ent) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    auditEvent: { create: vi.fn(async () => ({})) },
  };
  const notify = vi.fn(async () => ({}));
  const svc = new BillingFulfilmentService(prisma as never, { enabled: false } as never, {} as never, {} as never, { create: notify } as never, {} as never);
  const dispute = (status: string) => ({ id: 'dp_1', status, amount: 221200, currency: 'inr', payment_intent: 'pi_1', charge: 'ch_1' });
  return { svc, prisma, tx, notify, dispute };
}

describe('payment disputes', () => {
  it('a chargeback marks the order disputed and pauses its access', async () => {
    const h = harness();
    await h.svc.onDisputeCreated(h.dispute('needs_response') as never);
    expect(h.prisma.billingTransaction.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: [expect.objectContaining({ type: 'dispute', stripeObjectId: 'dp_1:created' })], skipDuplicates: true }),
    );
    expect(h.prisma.billingOrder.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', status: { in: ['paid', 'partially_refunded'] } }, data: { status: 'disputed' } });
    expect(h.prisma.subscription.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 's1' }), data: { status: 'SUSPENDED' } }),
    );
    expect(h.notify).toHaveBeenCalledWith('u1', expect.objectContaining({ dedupeKey: 'billing:dispute:dp_1:paused' }));
  });

  it('an inquiry is recorded but leaves access alone', async () => {
    const h = harness();
    await h.svc.onDisputeCreated(h.dispute('warning_needs_response') as never);
    expect(h.prisma.billingTransaction.createMany).toHaveBeenCalled();
    expect(h.prisma.billingOrder.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('an inquiry that escalates (funds withdrawn) pauses access', async () => {
    const h = harness();
    await h.svc.onDisputeFundsWithdrawn(h.dispute('needs_response') as never);
    expect(h.prisma.subscription.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'SUSPENDED' } }));
  });

  it('a replayed event changes nothing', async () => {
    const h = harness({ recorded: 0 });
    await h.svc.onDisputeCreated(h.dispute('needs_response') as never);
    await h.svc.onDisputeClosed(h.dispute('lost') as never);
    expect(h.prisma.billingOrder.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.subscription.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('a won dispute makes the order paid again and resumes paused access', async () => {
    const h = harness({ order: { status: 'disputed' } });
    await h.svc.onDisputeClosed(h.dispute('won') as never);
    expect(h.prisma.billingOrder.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', status: 'disputed' }, data: { status: 'paid' } });
    expect(h.prisma.subscription.updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'SUSPENDED' }, data: { status: 'ACTIVE' } });
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a won dispute on a partly refunded order returns it to partially refunded', async () => {
    const h = harness({ order: { status: 'disputed', refundedMinor: 1000 } });
    await h.svc.onDisputeClosed(h.dispute('won') as never);
    expect(h.prisma.billingOrder.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', status: 'disputed' }, data: { status: 'partially_refunded' } });
  });

  it('a lost dispute ends the access the way a full refund does', async () => {
    const h = harness({ order: { status: 'disputed' } });
    await h.svc.onDisputeClosed(h.dispute('lost') as never);
    expect(h.prisma.billingOrder.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'dispute_lost' } }));
    expect(h.tx.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's1' }, data: expect.objectContaining({ status: 'CANCELED', cancelAtPeriodEnd: false }) }),
    );
    // Later passes stacked after it are looked up so its unused days come out of them, paused ones included.
    expect(h.tx.subscription.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: { in: ['ACTIVE', 'TRIALING', 'SUSPENDED'] } }) }),
    );
  });

  it('any other closing status is left to the refund event', async () => {
    const h = harness({ order: { status: 'disputed' } });
    await h.svc.onDisputeClosed(h.dispute('charge_refunded') as never);
    expect(h.prisma.billingOrder.updateMany).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('a dispute on a payment StartOva does not know is ignored', async () => {
    const h = harness();
    h.prisma.billingOrder.findUnique.mockResolvedValueOnce(null as never);
    await h.svc.onDisputeCreated(h.dispute('needs_response') as never);
    expect(h.prisma.billingTransaction.createMany).not.toHaveBeenCalled();
  });

  it('a paused recurring subscription is not turned back into a live past-due row by Stripe', async () => {
    const update = vi.fn(async () => ({}));
    const prisma = {
      subscription: {
        findFirst: vi.fn(async () => ({ id: 's1', userId: 'u1', status: 'SUSPENDED', expiresAt: new Date(), canceledAt: null, stripePriceId: 'price_1', plan: { name: 'Learning' } })),
        update,
      },
    };
    const svc = new BillingFulfilmentService(prisma as never, { enabled: false } as never, {} as never, {} as never, { create: vi.fn() } as never, {} as never);
    await svc.onSubscriptionUpdated({ id: 'sub_1', status: 'past_due', cancel_at_period_end: false, metadata: {}, items: { data: [{ current_period_end: 0, price: { id: 'price_1' } }] } } as never);
    const data = (update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data.status).toBeUndefined();
  });
});
