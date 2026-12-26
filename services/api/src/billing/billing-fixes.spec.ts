import { describe, expect, it, vi } from 'vitest';
import { SubscriptionStatus } from '@prisma/client';
import { ServiceUnavailableException } from '@nestjs/common';
import Stripe = require('stripe');
import { EntitlementsService } from '../entitlements/entitlements.service';
import { StripeWebhookService } from './stripe-webhook.service';
import { BillingFulfilmentService } from './billing-fulfilment.service';
import { CheckoutService } from './checkout.service';

describe('Billing & Entitlements fixes', () => {
  describe('EntitlementsService', () => {
    it('does not grant grace days to one-time pi_* passes after expiresAt', async () => {
      const past = new Date(Date.now() - 3600_000); // 1 hour ago
      const prisma = {
        entitlementOverride: { findFirst: vi.fn().mockResolvedValue(null) },
        subscription: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'sub-trial-1',
              status: SubscriptionStatus.TRIALING,
              billingReference: 'pi_trial_123',
              expiresAt: past,
              trialEndsAt: past,
              plan: { code: 'sentinel_pro', graceDays: 5, grants: [{ capability: 'sentinel', quotaMetric: null, quotaLimit: null, quotaPeriod: null }] },
            },
          ]),
        },
      };
      const svc = new EntitlementsService(prisma as never);
      const decision = await svc.check('u1', 'sentinel');
      expect(decision.allowed).toBe(false);
      expect(decision.reason).toBe('subscription_expired');
    });

    it('still honors graceDays for recurring sub_* subscriptions', async () => {
      const oneHourAgo = new Date(Date.now() - 3600_000);
      const prisma = {
        entitlementOverride: { findFirst: vi.fn().mockResolvedValue(null) },
        subscription: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'sub-rec-1',
              status: SubscriptionStatus.ACTIVE,
              billingReference: 'sub_rec_123',
              expiresAt: oneHourAgo,
              trialEndsAt: null,
              plan: { code: 'sentinel_pro', graceDays: 3, grants: [{ capability: 'sentinel', quotaMetric: null, quotaLimit: null, quotaPeriod: null }] },
            },
          ]),
        },
      };
      const svc = new EntitlementsService(prisma as never);
      const decision = await svc.check('u1', 'sentinel');
      expect(decision.allowed).toBe(true);
      expect(decision.reason).toBe('grace_period');
    });

    it('sweepExpiredSubscriptions transitions expired rows and notifies the user', async () => {
      const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
      const email = { dispatch: vi.fn() };
      const notifications = { create: vi.fn().mockResolvedValue({}) };
      const prisma = {
        subscription: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'sub-exp-1',
              userId: 'u1',
              status: SubscriptionStatus.TRIALING,
              billingReference: 'pi_old',
              expiresAt: twoHoursAgo,
              trialEndsAt: twoHoursAgo,
              plan: { name: 'Sentinel Pro', graceDays: 3 },
              user: { email: 'trader@example.com', firstName: 'Vivek' },
            },
          ]),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      const svc = new EntitlementsService(prisma as never, undefined, email as never, notifications as never);
      const count = await svc.sweepExpiredSubscriptions();
      expect(count).toBe(1);
      expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
        where: { id: 'sub-exp-1', status: { in: expect.any(Array) } },
        data: { status: SubscriptionStatus.EXPIRED, cancelAtPeriodEnd: false },
      });
      expect(email.dispatch).toHaveBeenCalledWith(
        'subscription_expired',
        'trader@example.com',
        expect.objectContaining({ FirstName: 'Vivek', ItemName: 'Sentinel Pro' }),
        { userId: 'u1' },
      );
      expect(notifications.create).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ category: 'billing', dedupeKey: 'billing:sub_expired:sub-exp-1' }),
      );
    });
  });

  describe('StripeWebhookService.retryStoredEvent', () => {
    it('retrieves a failed event from Stripe, dispatches it, and marks processed', async () => {
      const prisma = {
        stripeWebhookEvent: {
          findUnique: vi.fn().mockResolvedValue({ id: 'row-1', eventId: 'evt_fail_1', status: 'failed' }),
          update: vi.fn().mockResolvedValue({}),
        },
      };
      const fakeEvent = {
        id: 'evt_fail_1',
        type: 'payment_intent.succeeded',
        data: { object: { id: 'pi_123' } },
      } as unknown as Stripe.Event;
      const gateway = {
        stripe: { events: { retrieve: vi.fn().mockResolvedValue(fakeEvent) } },
      };
      const fulfilment = { onPaymentIntentSucceeded: vi.fn().mockResolvedValue(undefined) };

      const svc = new StripeWebhookService(
        prisma as never,
        gateway as never,
        {} as never,
        {} as never,
        fulfilment as never,
      );
      const res = await svc.retryStoredEvent('evt_fail_1');

      expect(res).toEqual({ eventId: 'evt_fail_1', status: 'processed' });
      expect(gateway.stripe.events.retrieve).toHaveBeenCalledWith('evt_fail_1');
      expect(fulfilment.onPaymentIntentSucceeded).toHaveBeenCalledWith({ id: 'pi_123' });
      expect(prisma.stripeWebhookEvent.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'row-1' },
          data: expect.objectContaining({ status: 'processed', lastError: null }),
        }),
      );
    });
  });

  describe('BillingFulfilmentService.onInvoicePaid', () => {
    it('supersedes an active pi_* trial when a recurring subscription activates and emits billing notification', async () => {
      const orderRow = {
        id: 'ord-1',
        userId: 'u1',
        itemId: 'sentinel_1m',
        kind: 'subscription',
        currency: 'usd',
        totalMinor: 4900,
      };
      const tx = {
        billingOrder: {
          findUnique: vi.fn().mockResolvedValue(orderRow),
          upsert: vi.fn().mockResolvedValue(orderRow),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue(orderRow),
        },
        billingTransaction: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
        subscription: {
          findFirst: vi.fn().mockResolvedValue(null),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue({}),
        },
      };
      const prisma = {
        billingOrder: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'ord-1',
            userId: 'u1',
            itemId: 'sentinel_1m',
            kind: 'subscription',
            currency: 'usd',
            totalMinor: 4900,
          }),
          update: vi.fn(),
        },
        auditEvent: { create: vi.fn().mockResolvedValue({}) },
        user: { findUnique: vi.fn().mockResolvedValue({ email: 'u1@example.com', firstName: 'Ada' }) },
        $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
      };
      const entitlements = {
        activate: vi.fn().mockResolvedValue({ id: 'ent-sub-new' }),
      };
      const email = { dispatch: vi.fn() };
      const notifications = { create: vi.fn().mockResolvedValue({}) };
      const periodEndSec = Math.floor(Date.now() / 1000) + 30 * 86400;
      const expandedInvoice = {
        id: 'in_123',
        billing_reason: 'subscription_create',
        total: 4900,
        subtotal: 4900,
        amount_paid: 4900,
        currency: 'usd',
        status: 'paid',
        hosted_invoice_url: 'https://invoice.stripe.com/i/acct/test',
        invoice_pdf: 'https://invoice.stripe.com/i/acct/test/pdf',
        lines: { data: [{ period: { end: periodEndSec } }] },
        payments: { data: [{ payment: { payment_intent: 'pi_sub_1' } }] },
        parent: { subscription_details: { subscription: 'sub_stripe_1' } },
      } as unknown as Stripe.Invoice;

      const gateway = {
        enabled: true,
        stripe: {
          invoices: { retrieve: vi.fn().mockResolvedValue(expandedInvoice) },
          subscriptions: {
            retrieve: vi.fn().mockResolvedValue({
              id: 'sub_stripe_1',
              customer: 'cus_1',
              cancel_at_period_end: false,
              metadata: { userId: 'u1', itemId: 'sentinel_1m', orderId: 'ord-1' },
              items: { data: [{ current_period_end: periodEndSec, price: { id: 'price_sentinel_1m' } }] },
            }),
          },
          paymentIntents: {
            retrieve: vi.fn().mockResolvedValue({
              payment_method: { card: { brand: 'visa', last4: '4242' } },
            }),
          },
        },
      };

      const svc = new BillingFulfilmentService(
        prisma as never,
        gateway as never,
        entitlements as never,
        email as never,
        notifications as never,
        { userIdForCustomer: vi.fn().mockResolvedValue('u1') } as never,
      );

      await svc.onInvoicePaid(expandedInvoice);

      expect(tx.subscription.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          userId: 'u1',
          billingReference: { startsWith: 'pi_' },
          plan: { code: 'sentinel_pro' },
        }),
        data: expect.objectContaining({ status: 'CANCELED' }),
      });
      expect(entitlements.activate).toHaveBeenCalledWith('u1', 'sentinel_pro', { expiresAt: expect.any(Date) }, tx);
      expect(tx.subscription.update).toHaveBeenCalledWith({
        where: { id: 'ent-sub-new' },
        data: expect.objectContaining({ billingReference: 'sub_stripe_1', stripePriceId: 'price_sentinel_1m' }),
      });
      expect(tx.billingOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            hostedInvoiceUrl: 'https://invoice.stripe.com/i/acct/test',
            invoicePdf: 'https://invoice.stripe.com/i/acct/test/pdf',
          }),
        }),
      );
      expect(notifications.create).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ category: 'billing', title: 'Payment successful' }),
      );
    });
  });

  describe('BillingFulfilmentService.onInvoicePaymentFailed', () => {
    // For a subscription Stripe sends `invoice.payment_failed` the moment the bank asks for its one-time code,
    // before the customer has had a chance to type it.
    function setup(opts: { piStatus: string; billingReason: string }) {
      const order = { id: 'ord-1', userId: 'u1', itemId: 'learning_monthly', kind: 'subscription', status: 'pending', currency: 'inr', totalMinor: 49900 };
      const prisma = {
        billingOrder: { findUnique: vi.fn().mockResolvedValue(order), upsert: vi.fn().mockResolvedValue(order), update: vi.fn().mockResolvedValue(order) },
        subscription: { findFirst: vi.fn().mockResolvedValue(null) },
        auditEvent: { create: vi.fn().mockResolvedValue({}) },
        user: { findUnique: vi.fn().mockResolvedValue({ email: 'u1@example.com', firstName: 'Ada' }) },
      };
      const invoice = {
        id: 'in_1',
        billing_reason: opts.billingReason,
        status: 'open',
        currency: 'inr',
        subtotal: 49900,
        total: 49900,
        payments: { data: [{ payment: { payment_intent: 'pi_1' } }] },
        parent: { subscription_details: { subscription: 'sub_1' } },
      } as unknown as Stripe.Invoice;
      const gateway = {
        enabled: true,
        stripe: {
          invoices: { retrieve: vi.fn().mockResolvedValue(invoice) },
          subscriptions: { retrieve: vi.fn().mockResolvedValue({ id: 'sub_1', customer: 'cus_1', metadata: { userId: 'u1', itemId: 'learning_monthly', orderId: 'ord-1' } }) },
          paymentIntents: { retrieve: vi.fn().mockResolvedValue({ id: 'pi_1', status: opts.piStatus }) },
        },
      };
      const email = { dispatch: vi.fn() };
      const svc = new BillingFulfilmentService(
        prisma as never,
        gateway as never,
        { markPastDue: vi.fn() } as never,
        email as never,
        { create: vi.fn().mockResolvedValue({}) } as never,
        { userIdForCustomer: vi.fn().mockResolvedValue('u1') } as never,
      );
      return { svc, invoice, prisma, email };
    }

    it.each(['requires_action', 'processing', 'succeeded'])('leaves a first payment that is %s alone and tells nobody it failed', async (piStatus) => {
      const { svc, invoice, prisma, email } = setup({ piStatus, billingReason: 'subscription_create' });
      await svc.onInvoicePaymentFailed(invoice);
      expect(prisma.billingOrder.update).not.toHaveBeenCalled();
      expect(email.dispatch).not.toHaveBeenCalled();
    });

    it('marks a first payment the bank declined as failed, and says so', async () => {
      const { svc, invoice, prisma, email } = setup({ piStatus: 'requires_payment_method', billingReason: 'subscription_create' });
      await svc.onInvoicePaymentFailed(invoice);
      expect(prisma.billingOrder.update).toHaveBeenCalledWith({ where: { id: 'ord-1' }, data: expect.objectContaining({ status: 'failed' }) });
      expect(email.dispatch).toHaveBeenCalledWith('payment_failed', 'u1@example.com', expect.anything(), { userId: 'u1' });
    });

    it('still reports a renewal that waits for the bank: the customer is not there to answer it', async () => {
      const { svc, invoice, prisma, email } = setup({ piStatus: 'requires_action', billingReason: 'subscription_cycle' });
      await svc.onInvoicePaymentFailed(invoice);
      expect(prisma.billingOrder.update).toHaveBeenCalledWith({ where: { id: 'ord-1' }, data: expect.objectContaining({ status: 'failed' }) });
      expect(email.dispatch).toHaveBeenCalledWith('payment_failed', 'u1@example.com', expect.anything(), { userId: 'u1' });
    });
  });

  describe('CheckoutService.confirm', () => {
    function setup(dbStatus: string, piStatus: string) {
      const row = { id: 'ord-1', userId: 'u1', itemId: 'intelligence_daily', kind: 'one_time', status: dbStatus, paymentStatus: null, stripePaymentIntentId: 'pi_1', stripeInvoiceId: null, createdAt: new Date(), paidAt: null };
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      const prisma = { billingOrder: { findUnique: vi.fn().mockResolvedValue(row), updateMany, update: vi.fn() } };
      const retrieve = vi.fn().mockResolvedValue({ id: 'pi_1', status: piStatus });
      const svc = new CheckoutService(
        prisma as never,
        { enabled: true, stripe: { paymentIntents: { retrieve } } } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { onBillingAddressChanged: vi.fn() } as never,
      );
      return { svc, prisma, updateMany, retrieve };
    }

    it('takes back "failed" when a second try with another card went through', async () => {
      const { svc, updateMany } = setup('failed', 'succeeded');
      await svc.confirm('u1', 'ord-1');
      expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { paymentStatus: 'succeeded', status: 'processing' } }));
    });

    it('keeps "failed" while Stripe still has no payment', async () => {
      const { svc, updateMany } = setup('failed', 'requires_payment_method');
      await svc.confirm('u1', 'ord-1');
      expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { paymentStatus: 'requires_payment_method' } }));
    });

    it('never writes over an order the webhook marked paid in the meantime', async () => {
      const { svc, prisma, updateMany } = setup('pending', 'succeeded');
      await svc.confirm('u1', 'ord-1');
      expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'ord-1', status: { in: ['pending', 'processing', 'failed'] } } }));
      expect(prisma.billingOrder.update).not.toHaveBeenCalled();
    });

    it('does not ask Stripe about an order that is over', async () => {
      const { svc, retrieve } = setup('refunded', 'succeeded');
      await svc.confirm('u1', 'ord-1');
      expect(retrieve).not.toHaveBeenCalled();
    });
  });

  describe('CheckoutService.quote & changePlan', () => {
    const baseCustomerProfile = { onBillingAddressChanged: vi.fn() };

    it('applies percentage promotion code discount on one-time checkout quote', async () => {
      const prisma = {
        customerAddress: {
          findUnique: vi.fn().mockResolvedValue({
            line1: '1 Main St',
            city: 'New York',
            state: 'NY',
            postalCode: '10001',
            country: 'US',
            stripeSyncError: null,
          }),
        },
      };
      const gateway = {
        enabled: true,
        stripe: {
          promotionCodes: {
            list: vi.fn().mockResolvedValue({
              data: [
                {
                  id: 'promo_1',
                  code: 'LAUNCH20',
                  active: true,
                  expires_at: null,
                  max_redemptions: null,
                  times_redeemed: 0,
                  promotion: { coupon: { id: 'cp_1', valid: true, percent_off: 20, amount_off: null } },
                },
              ],
            }),
          },
          tax: {
            calculations: {
              create: vi.fn().mockResolvedValue({
                id: 'taxcalc_1',
                tax_amount_exclusive: 0,
                amount_total: 6320,
                tax_breakdown: [],
              }),
            },
          },
        },
      };
      const svc = new CheckoutService(
        prisma as never,
        gateway as never,
        { ensureCustomer: vi.fn().mockResolvedValue('cus_1') } as never,
        { taxCodeFor: vi.fn().mockReturnValue('txcd_10103001') } as never,
        {} as never,
        {} as never,
        baseCustomerProfile as never,
      );

      const q = await svc.quote('u1', 'intelligence_daily', 'LAUNCH20');
      expect(q.subtotalMinor).toBe(7900);
      expect(q.discountMinor).toBe(1580);
      expect(q.totalMinor).toBe(6320);
      expect(q.promotionCode).toBe('LAUNCH20');
    });

    it('switches recurring subscription term on changePlan and notifies user', async () => {
      const futureSec = Math.floor(Date.now() / 1000) + 90 * 86400;
      const prisma = {
        subscription: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'sub-db-1',
            userId: 'u1',
            status: 'ACTIVE',
            billingProvider: 'stripe',
            billingReference: 'sub_123',
            stripePriceId: 'price_old_1m',
            expiresAt: new Date(),
            plan: { code: 'sentinel_pro', name: 'Sentinel Pro' },
          }),
          update: vi.fn().mockResolvedValue({}),
          findMany: vi.fn().mockResolvedValue([]),
        },
        auditEvent: { create: vi.fn().mockResolvedValue({}) },
        user: { findUnique: vi.fn().mockResolvedValue({ email: 'u1@example.com', firstName: 'Ada' }) },
      };
      const gateway = {
        enabled: true,
        stripe: {
          subscriptions: {
            retrieve: vi.fn().mockResolvedValue({
              id: 'sub_123',
              metadata: { userId: 'u1', itemId: 'sentinel_1m' },
              items: { data: [{ id: 'si_1', price: { id: 'price_old_1m' } }] },
            }),
            update: vi.fn().mockResolvedValue({
              id: 'sub_123',
              items: { data: [{ current_period_end: futureSec }] },
            }),
          },
        },
      };
      const email = { dispatch: vi.fn() };
      const notifications = { create: vi.fn().mockResolvedValue({}) };
      const svc = new CheckoutService(
        prisma as never,
        gateway as never,
        {} as never,
        { resolve: vi.fn().mockResolvedValue({ id: 'price_new_3m' }) } as never,
        {} as never,
        {} as never,
        baseCustomerProfile as never,
        email as never,
        notifications as never,
      );

      await svc.changePlan('u1', 'sub-db-1', 'sentinel_3m');

      expect(gateway.stripe.subscriptions.update).toHaveBeenCalledWith(
        'sub_123',
        expect.objectContaining({
          items: [{ id: 'si_1', price: 'price_new_3m' }],
          proration_behavior: 'create_prorations',
          cancel_at_period_end: false,
        }),
      );
      expect(prisma.subscription.update).toHaveBeenCalledWith({
        where: { id: 'sub-db-1' },
        data: expect.objectContaining({ stripePriceId: 'price_new_3m', cancelAtPeriodEnd: false }),
      });
      expect(email.dispatch).toHaveBeenCalledWith(
        'plan_changed',
        'u1@example.com',
        expect.objectContaining({ FirstName: 'Ada', NewItemName: 'StartOva Intelligence, earlier plan (every 3 months)' }),
        { userId: 'u1' },
      );
      expect(notifications.create).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ category: 'billing', title: 'Subscription plan updated' }),
      );
    });

    it('falls back to automatic_tax=false in Test Mode when Stripe Tax head office address is not configured', async () => {
      const prisma = {
        customerAddress: {
          findUnique: vi.fn().mockResolvedValue({
            line1: '1 Main St',
            city: 'Miryalguda',
            state: 'TG',
            postalCode: '508207',
            country: 'IN',
            stripeSyncError: null,
          }),
        },
      };
      const taxErr = new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        message: 'You must have a valid head office address to enable automatic tax calculation in test mode.',
      } as never);
      const createPreview = vi
        .fn()
        .mockRejectedValueOnce(taxErr)
        .mockResolvedValueOnce({
          currency: 'usd',
          subtotal: 24594,
          total: 24594,
          total_taxes: [],
          total_discount_amounts: [],
        });
      const gateway = {
        mode: 'test',
        enabled: true,
        stripe: { invoices: { createPreview } },
      };
      const svc = new CheckoutService(
        prisma as never,
        gateway as never,
        { ensureCustomer: vi.fn().mockResolvedValue('cus_1') } as never,
        { resolve: vi.fn().mockResolvedValue({ id: 'price_6m' }) } as never,
        {} as never,
        {} as never,
        baseCustomerProfile as never,
      );

      const q = await svc.quote('u1', 'learning_monthly');
      expect(createPreview).toHaveBeenCalledTimes(2);
      expect(createPreview).toHaveBeenLastCalledWith(expect.objectContaining({ automatic_tax: { enabled: false } }));
      expect(q.totalMinor).toBe(24594);
      expect(q.taxMinor).toBe(0);
      expect(q.taxNote).toContain('Stripe Tax head office address');
    });

    it('keeps throwing 503 tax_not_configured in Live Mode when Stripe Tax is unconfigured', async () => {
      const prisma = {
        customerAddress: {
          findUnique: vi.fn().mockResolvedValue({
            line1: '1 Main St',
            city: 'New York',
            state: 'NY',
            postalCode: '10001',
            country: 'US',
            stripeSyncError: null,
          }),
        },
      };
      const taxErr = new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        message: 'You must have a valid head office address to enable automatic tax calculation.',
      } as never);
      const gateway = {
        mode: 'live',
        enabled: true,
        stripe: { invoices: { createPreview: vi.fn().mockRejectedValue(taxErr) } },
      };
      const svc = new CheckoutService(
        prisma as never,
        gateway as never,
        { ensureCustomer: vi.fn().mockResolvedValue('cus_1') } as never,
        { resolve: vi.fn().mockResolvedValue({ id: 'price_6m' }) } as never,
        {} as never,
        {} as never,
        baseCustomerProfile as never,
      );

      await expect(svc.quote('u1', 'learning_monthly')).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });
});
