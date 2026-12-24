import { EventEmitter } from 'node:events';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StripeGateway } from '../billing/stripe.gateway';
import type { StripeWebhookService } from '../billing/stripe-webhook.service';
import type { PrismaService } from '../prisma/prisma.service';
import { AdminAccessGuard, STREAM_LOOK_MS } from './admin-access.guard';
import { AdminBillingController } from './admin-billing.controller';
import type { AdminGuard } from './admin.guard';
import { RIGHT_KEY } from './operator/operator-rights';
import type { OperatorService } from './operator/operator.service';

/** Money leaves once per decision, also when the answer to the first try was lost. Stripe is a double here: nothing is sent. */
function desk(over: object = {}) {
  const refunds: Array<{ id: string; status: string; amount: number; currency: string; metadata: Record<string, string> }> = [];
  const create = vi.fn(async (args: { amount: number; metadata: Record<string, string> }, _options: { idempotencyKey: string }) => {
    const refund = { id: `re_${refunds.length + 1}`, status: 'succeeded', amount: args.amount, currency: 'inr', metadata: args.metadata };
    refunds.push(refund);
    return refund;
  });
  const order = { id: 'o1', userId: 'u1', status: 'paid', totalMinor: 1000, refundedMinor: 0, stripePaymentIntentId: 'pi_1', ...over };
  const prisma = { billingOrder: { findUnique: async () => order }, auditEvent: { create: async () => ({}) } } as unknown as PrismaService;
  const gateway = { stripe: { refunds: { create, list: async () => ({ data: refunds }) } } } as unknown as StripeGateway;
  return { create, controller: new AdminBillingController(prisma, gateway, {} as StripeWebhookService) };
}
const [one, two] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];

describe('a refund', () => {
  it('sent twice for one decision goes out once', async () => {
    const { controller, create } = desk();
    const first = await controller.refund('o1', { amountMinor: 400, reason: 'Paid twice', attemptId: one });
    expect(await controller.refund('o1', { amountMinor: 400, reason: 'Paid twice', attemptId: one })).toEqual(first);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![1]).toEqual({ idempotencyKey: `admin-refund:o1:${one}` });
  });

  it('counts what Stripe already gave back, before our own number knows of it', async () => {
    const { controller, create } = desk();
    await controller.refund('o1', { amountMinor: 700, reason: 'Paid twice', attemptId: one });
    await expect(controller.refund('o1', { amountMinor: 400, reason: 'Paid twice', attemptId: two })).rejects.toMatchObject({ status: 400 });
    // Without an amount: the rest that is really left.
    await controller.refund('o1', { reason: 'The rest too', attemptId: two });
    expect(create.mock.calls.map(([args]) => args.amount)).toEqual([700, 300]);
  });
});

describe('an open stream', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  const open = async (url: string) => {
    vi.useFakeTimers();
    vi.stubEnv('ADMIN_API_TOKEN', 'operator-token-long-enough-to-be-accepted-xxxx');
    let role = 'agents';
    const operators = { verifyAssertion: async () => (role ? { ok: true, operator: { id: 'op', email: 'op@example.com', name: null, role } } : { ok: false, reason: 'account_disabled' }), touch: () => undefined } as unknown as OperatorService;
    const res = Object.assign(new EventEmitter(), { destroy: vi.fn() });
    const handler = () => undefined;
    Reflect.defineMetadata(RIGHT_KEY, 'agents', handler);
    const req = { url, headers: { 'x-admin-token': process.env.ADMIN_API_TOKEN, 'x-operator-assertion': 'signed' } };
    const context = { switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }), getHandler: () => handler, getClass: () => class {} } as unknown as ExecutionContext;
    expect(await new AdminAccessGuard({} as AdminGuard, operators).canActivate(context)).toBe(true);
    return { res, become: (r: string) => { role = r; } };
  };

  it('ends soon after the right behind it is taken away', async () => {
    for (const taken of ['support', '']) {
      const { res, become } = await open('/admin/stream');
      await vi.advanceTimersByTimeAsync(STREAM_LOOK_MS * 2);
      expect(res.destroy).not.toHaveBeenCalled();
      become(taken);
      await vi.advanceTimersByTimeAsync(STREAM_LOOK_MS);
      expect(res.destroy).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
    }
  });

  it('is not looked at any more once it is closed, and an ordinary request never is', async () => {
    const closed = await open('/admin/graph/stream?x=1');
    closed.res.emit('close');
    expect(vi.getTimerCount()).toBe(0);
    await open('/admin/orders');
    expect(vi.getTimerCount()).toBe(0);
  });
});
