import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type BillingOrder } from '@prisma/client';
import Stripe = require('stripe');
import { primaryFrontendUrl } from '../common/frontend-url';
import { PrismaService } from '../prisma/prisma.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { EmailService } from '../mail/email.service';
import { NotificationService } from '../notification/notification.service';
import { StripeGateway } from './stripe.gateway';
import { StripeCustomerService } from './stripe-customer.service';
import { billingItem, formatMinor, TRIAL_PERIOD_KEY, type BillingItem } from './billing.catalog';
import { firstInvoicePaymentIntentId } from './checkout.service';
import { cardLabel } from './payment-methods.service';
import { billingAudit } from './billing-audit';
import { PASS_LEVEL, placePass, removePass, type MovedPass, type RunningPass } from './pass-timeline';
import { describeStripeError } from './stripe-errors';

function dateLabel(d: Date): string {
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', dateStyle: 'medium' });
}
function dateTimeLabel(d: Date): string {
  return d.toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) + ' UTC';
}
function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 86400_000);
}
function idOf(x: string | { id: string } | null | undefined): string | null {
  if (!x) return null;
  return typeof x === 'string' ? x : x.id;
}

/**
 * Turns VERIFIED Stripe events into StartOva state: orders marked paid or
 * failed, entitlements activated, renewed, past-due or ended, receipts sent.
 *
 * Everything here is reached only from the signature-verified webhook (or an
 * operator retry). The browser saying "it worked" never grants anything.
 *
 * Atomicity & idempotency:
 *   · Outbound Stripe fetches happen BEFORE opening the DB transaction.
 *   · Order payment transition, `BillingTransaction` ledger row, one-time
 *     claim, and `Subscription` entitlement grant/renewal commit in ONE
 *     `prisma.$transaction`, so a transient failure never leaves an order marked
 *     `paid` with no entitlement (which previously caused webhook retries to
 *     short-circuit as already-paid).
 */
@Injectable()
export class BillingFulfilmentService {
  private readonly logger = new Logger(BillingFulfilmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: StripeGateway,
    private readonly entitlements: EntitlementsService,
    private readonly email: EmailService,
    private readonly notifications: NotificationService,
    private readonly customers: StripeCustomerService,
  ) {}

  private async userContact(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, firstName: true } });
  }

  private async cardLabelForPaymentIntent(piId: string | null): Promise<string> {
    if (!piId || !this.gateway.enabled) return 'Card';
    try {
      const pi = await this.gateway.stripe.paymentIntents.retrieve(piId, { expand: ['payment_method'] });
      const pm = pi.payment_method as Stripe.PaymentMethod | null;
      return pm?.card ? cardLabel(pm.card.brand, pm.card.last4) : 'Card';
    } catch {
      return 'Card';
    }
  }

  /** Atomically move an order to paid inside `tx`. Returns false when it already was. */
  private async markPaid(
    tx: Prisma.TransactionClient | PrismaService,
    orderId: string,
    data: Partial<BillingOrder>,
  ): Promise<boolean> {
    const res = await tx.billingOrder.updateMany({
      where: { id: orderId, status: { notIn: ['paid', 'refunded', 'partially_refunded'] } },
      // An earlier try may have been declined; its reason does not belong on a paid order.
      data: { ...data, status: 'paid', paidAt: new Date(), failureReason: null } as never,
    });
    return res.count === 1;
  }

  private async recordCharge(
    tx: Prisma.TransactionClient | PrismaService,
    orderId: string,
    objectId: string,
    amountMinor: number,
    currency: string,
  ) {
    // skipDuplicates avoids aborting the enclosing Postgres transaction on replay.
    await tx.billingTransaction.createMany({
      data: [{ orderId, type: 'charge', stripeObjectId: objectId, amountMinor, currency, status: 'succeeded' }],
      skipDuplicates: true,
    });
  }

  private async sendPaidEmails(order: BillingOrder, item: BillingItem, accessUntil: Date, piId: string | null, renewal: boolean) {
    const user = await this.userContact(order.userId);
    if (!user) return;
    const base = primaryFrontendUrl();
    const vars = {
      FirstName: user.firstName || 'there',
      OrderId: order.id,
      ItemName: item.label,
      Subtotal: formatMinor(order.subtotalMinor, order.currency),
      Tax: formatMinor(order.taxMinor, order.currency),
      Total: formatMinor(order.totalMinor, order.currency),
      PaidAt: dateTimeLabel(new Date()),
      CardLabel: await this.cardLabelForPaymentIntent(piId),
      AccessUntil: dateLabel(accessUntil),
      AccessUrl: `${base}${item.accessPath}`,
    };
    if (renewal) this.email.dispatch('payment_successful', user.email, vars, { userId: order.userId });
    else this.email.dispatch('order_confirmation', user.email, vars, { userId: order.userId });
    this.email.dispatch('order_receipt', user.email, vars, { userId: order.userId });
    await this.notifications
      .create(order.userId, {
        category: 'billing',
        title: renewal ? 'Subscription renewed' : 'Payment successful',
        body: `${item.label} is active until ${dateLabel(accessUntil)}.`,
        dedupeKey: `billing:order_paid:${order.id}`,
        metadata: { orderId: order.id, itemId: item.id, link: `/checkout/orders/${order.id}` },
      })
      .catch(() => undefined);
  }

  private async sendFailedEmail(order: BillingOrder, item: BillingItem, reason: string) {
    const user = await this.userContact(order.userId);
    this.email.dispatch(
      'payment_failed',
      user?.email,
      { FirstName: user?.firstName || 'there', ItemName: item.label, Total: formatMinor(order.totalMinor, order.currency), Reason: reason },
      { userId: order.userId },
    );
    await this.notifications
      .create(order.userId, {
        category: 'billing',
        title: 'Payment not completed',
        body: `Your payment for ${item.label} didn't go through.`,
        dedupeKey: `billing:order_failed:${order.id}`,
        metadata: { orderId: order.id, itemId: item.id, link: '/profile#payments' },
      })
      .catch(() => undefined);
  }

  // ================================================================ one-time

  private async orderForPaymentIntent(pi: Stripe.PaymentIntent): Promise<BillingOrder | null> {
    const byPi = await this.prisma.billingOrder.findUnique({ where: { stripePaymentIntentId: pi.id } });
    if (byPi) return byPi;
    const orderId = pi.metadata?.orderId;
    return orderId ? this.prisma.billingOrder.findUnique({ where: { id: orderId } }) : null;
  }

  async onPaymentIntentCreated(pi: Stripe.PaymentIntent) {
    const order = await this.orderForPaymentIntent(pi);
    if (order && order.status === 'pending') {
      await this.prisma.billingOrder.update({ where: { id: order.id }, data: { paymentStatus: pi.status } });
    }
  }

  async onPaymentIntentSucceeded(pi: Stripe.PaymentIntent) {
    const order = await this.orderForPaymentIntent(pi);
    // Subscription invoices are fulfilled from `invoice.paid`, which carries
    // the billing period. Only one-time orders are fulfilled here.
    if (!order || order.kind !== 'one_time') return;
    const item = billingItem(order.itemId);
    if (!item) return;

    // Stripe's amount is authoritative for what was charged; refuse to grant
    // if it disagrees with the server-computed total.
    if (pi.amount_received !== order.totalMinor || pi.currency !== order.currency) {
      this.logger.error(`AMOUNT MISMATCH on ${order.id}: charged ${pi.amount_received} ${pi.currency}, expected ${order.totalMinor} ${order.currency}`);
      await this.prisma.billingOrder.update({ where: { id: order.id }, data: { failureReason: 'Amount mismatch; held for review' } });
      await billingAudit(this.prisma, 'order.amount_mismatch', order.userId, { orderId: order.id, piId: pi.id });
      return;
    }

    const txOutcome = await this.prisma.$transaction(async (tx) => {
      if (!(await this.markPaid(tx, order.id, { paymentStatus: pi.status, stripePaymentIntentId: pi.id }))) {
        return { kind: 'already_paid' as const };
      }
      // A prepaid pass bought while another pass of the same plan still runs
      // starts where that one ends, so buying early never loses paid days.
      // The once-only trial keeps starting now, as it always has. A pass
      // paused by a dispute still counts: if the dispute is won it resumes,
      // and if lost its days come out of this one (takeBackAccess).
      let from = new Date();
      const placed = item.planCode in PASS_LEVEL ? placePass(await this.levelledPasses(tx, order.userId, from), item.planCode, item.days ?? 0, from) : null;
      if (!placed && !item.oncePerUser) {
        const running = await tx.subscription.findFirst({
          where: { userId: order.userId, plan: { code: item.planCode }, status: { in: ['ACTIVE', 'TRIALING', 'SUSPENDED'] }, expiresAt: { gt: from } },
          orderBy: { expiresAt: 'desc' },
          select: { expiresAt: true },
        });
        if (running?.expiresAt) from = running.expiresAt;
      }
      const expiresAt = placed?.expiresAt ?? addDays(from, item.days ?? 0);
      await this.recordCharge(tx, order.id, idOf(pi.latest_charge) ?? pi.id, pi.amount_received, pi.currency);

      if (item.oncePerUser && item.claimMetric) {
        const claim = await tx.usageCounter.createMany({
          data: [{ userId: order.userId, metric: item.claimMetric, periodKey: TRIAL_PERIOD_KEY, used: 1 }],
          skipDuplicates: true,
        });
        if (claim.count === 0) {
          return { kind: 'duplicate_claim' as const };
        }
      }

      // Basic days that were running wait behind Gold, and Gold days behind Premium.
      if (placed) await this.movePasses(tx, placed.push);
      const sub = await this.entitlements.activate(order.userId, item.planCode, { trial: true, expiresAt }, tx);
      await tx.subscription.update({
        where: { id: sub.id },
        // Only the once-only trial is a trial; a paid pass is plain access until it expires.
        data: { billingProvider: 'stripe', billingReference: pi.id, trialEndsAt: item.oncePerUser ? expiresAt : null },
      });
      await tx.billingOrder.update({ where: { id: order.id }, data: { subscriptionId: sub.id } });
      return { kind: 'fulfilled' as const, expiresAt };
    });

    if (txOutcome.kind === 'already_paid') return;

    if (txOutcome.kind === 'duplicate_claim') {
      this.logger.error(`DUPLICATE one-time claim: order ${order.id} paid but NOT granted; initiating automatic refund`);
      await billingAudit(this.prisma, 'order.duplicate_claim', order.userId, { orderId: order.id });
      if (this.gateway.enabled) {
        await this.gateway.stripe.refunds
          .create({ payment_intent: pi.id, reason: 'duplicate' }, { idempotencyKey: `startova-dup-refund-${order.id}` })
          .catch((e) => this.logger.error(`auto-refund failed for duplicate order ${order.id}: ${describeStripeError(e)}`));
      }
      return;
    }

    // Record the sale with Stripe Tax so it appears in tax reports.
    const calcId = order.taxCalculationId || pi.metadata?.taxCalculationId;
    if (calcId && this.gateway.enabled) {
      try {
        const tx = await this.gateway.stripe.tax.transactions.createFromCalculation(
          { calculation: calcId, reference: order.id, metadata: { orderId: order.id } },
          { idempotencyKey: `startova-taxtx-${order.id}` },
        );
        await this.prisma.billingOrder.update({ where: { id: order.id }, data: { taxTransactionId: tx.id } });
      } catch (err) {
        this.logger.warn(`tax transaction for ${order.id} failed: ${describeStripeError(err)}`);
      }
    }

    // Saved with consent: let it be offered again in future checkouts.
    const pmId = idOf(pi.payment_method);
    if (order.savePaymentMethod && pmId && this.gateway.enabled) {
      await this.gateway.stripe.paymentMethods.update(pmId, { allow_redisplay: 'always' }).catch(() => undefined);
    }

    await billingAudit(this.prisma, 'order.paid', order.userId, { orderId: order.id, piId: pi.id, totalMinor: order.totalMinor });
    await this.sendPaidEmails(order, item, txOutcome.expiresAt, pi.id, false);
  }

  async onPaymentIntentFailed(pi: Stripe.PaymentIntent) {
    const order = await this.orderForPaymentIntent(pi);
    if (!order || order.kind !== 'one_time' || order.status === 'paid') return;
    const item = billingItem(order.itemId);
    const reason = pi.last_payment_error?.message || 'The payment was declined.';
    await this.prisma.billingOrder.update({
      where: { id: order.id },
      data: { status: 'failed', paymentStatus: pi.status, failureReason: reason.slice(0, 300) },
    });
    await billingAudit(this.prisma, 'order.failed', order.userId, { orderId: order.id, code: pi.last_payment_error?.code });
    if (item) await this.sendFailedEmail(order, item, reason);
  }

  async onPaymentIntentCanceled(pi: Stripe.PaymentIntent) {
    const order = await this.orderForPaymentIntent(pi);
    if (!order || order.status === 'paid') return;
    await this.prisma.billingOrder.update({ where: { id: order.id }, data: { status: 'canceled', paymentStatus: pi.status } });
    await billingAudit(this.prisma, 'order.canceled', order.userId, { orderId: order.id });
  }

  // ================================================================ subscriptions

  private subscriptionIdOf(invoice: Stripe.Invoice): string | null {
    return idOf(invoice.parent?.subscription_details?.subscription ?? null);
  }

  /**
   * Webhook payloads do not include `invoice.payments` (it is an expandable
   * list), so the PaymentIntent behind the invoice is read from a fresh,
   * expanded retrieve rather than from the event body.
   */
  private async expandedInvoice(invoice: Stripe.Invoice): Promise<Stripe.Invoice> {
    if (!invoice.id) return invoice;
    return this.gateway.stripe.invoices.retrieve(invoice.id, { expand: ['payments'] });
  }

  async onInvoicePaid(eventInvoice: Stripe.Invoice) {
    const subId = this.subscriptionIdOf(eventInvoice);
    if (!subId || !eventInvoice.id) return;
    const invoice = await this.expandedInvoice(eventInvoice);
    const stripeSub = await this.gateway.stripe.subscriptions.retrieve(subId);
    const userId =
      stripeSub.metadata?.userId || (await this.customers.userIdForCustomer(idOf(stripeSub.customer)));
    const item = billingItem(stripeSub.metadata?.itemId ?? '');
    if (!userId || !item) {
      this.logger.warn(`invoice.paid ${invoice.id}: subscription ${subId} is not a StartOva checkout; ignored`);
      return;
    }

    const periodEnds = stripeSub.items.data.map((i) => i.current_period_end).filter((n) => typeof n === 'number' && n > 0);
    const invEnds = (invoice.lines?.data ?? []).map((l) => l.period?.end).filter((n): n is number => typeof n === 'number' && n > 0);
    const maxPeriodEnd = Math.max(...(periodEnds.length ? periodEnds : invEnds));
    const periodEnd = Number.isFinite(maxPeriodEnd) && maxPeriodEnd > 0 ? new Date(maxPeriodEnd * 1000) : addDays(new Date(), 30);
    const piId = firstInvoicePaymentIntentId(invoice);
    const taxMinor = (invoice.total_taxes ?? []).reduce((s, t) => s + t.amount, 0);
    const isFirst = invoice.billing_reason === 'subscription_create';

    const fulfilledOrder = await this.prisma.$transaction(async (tx) => {
      let order =
        (await tx.billingOrder.findUnique({ where: { stripeInvoiceId: invoice.id! } })) ??
        (isFirst && stripeSub.metadata?.orderId
          ? await tx.billingOrder.findUnique({ where: { id: stripeSub.metadata.orderId } })
          : null);
      if (!order) {
        order = await tx.billingOrder.upsert({
          where: { idempotencyKey: `invoice:${invoice.id}` },
          create: {
            userId,
            itemId: item.id,
            kind: 'renewal',
            currency: invoice.currency,
            subtotalMinor: invoice.subtotal,
            taxMinor,
            totalMinor: invoice.total,
            idempotencyKey: `invoice:${invoice.id}`,
            stripeInvoiceId: invoice.id,
            stripeSubscriptionId: subId,
            stripePaymentIntentId: piId,
            hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
            invoicePdf: invoice.invoice_pdf ?? null,
            savePaymentMethod: true,
          },
          update: {},
        });
      }

      const paid = await this.markPaid(tx, order.id, {
        paymentStatus: invoice.status ?? 'paid',
        stripeInvoiceId: invoice.id,
        stripeSubscriptionId: subId,
        hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
        invoicePdf: invoice.invoice_pdf ?? null,
        ...(piId ? { stripePaymentIntentId: piId } : {}),
        subtotalMinor: invoice.subtotal,
        taxMinor,
        totalMinor: invoice.total,
      });
      if (!paid) return null;

      await this.recordCharge(tx, order.id, piId ?? invoice.id!, invoice.amount_paid, invoice.currency);

      // Entitlement: one Subscription row per Stripe subscription, extended on
      // each paid invoice to the end of the period it paid for.
      const existing = await tx.subscription.findFirst({ where: { billingProvider: 'stripe', billingReference: subId } });
      let entitlementId: string;
      if (existing) {
        await this.entitlements.renew(existing.id, periodEnd, tx);
        entitlementId = existing.id;
      } else {
        // Supersede any active one-time trial pass for the same planCode so
        // trial → paid subscribers do not hold duplicate rows.
        await tx.subscription.updateMany({
          where: {
            userId,
            billingProvider: 'stripe',
            billingReference: { startsWith: 'pi_' },
            plan: { code: item.planCode },
            status: { in: ['ACTIVE', 'TRIALING'] },
          },
          data: { status: 'CANCELED', canceledAt: new Date(), expiresAt: new Date() },
        });
        const created = await this.entitlements.activate(userId, item.planCode, { expiresAt: periodEnd }, tx);
        await tx.subscription.update({
          where: { id: created.id },
          data: {
            billingProvider: 'stripe',
            billingReference: subId,
            stripePriceId: stripeSub.items.data[0]?.price.id ?? null,
            cancelAtPeriodEnd: stripeSub.cancel_at_period_end,
          },
        });
        entitlementId = created.id;
      }
      return tx.billingOrder.update({ where: { id: order.id }, data: { subscriptionId: entitlementId } });
    });

    if (!fulfilledOrder) return;

    await billingAudit(this.prisma, isFirst ? 'subscription.started' : 'subscription.renewed', userId, {
      orderId: fulfilledOrder.id,
      invoiceId: invoice.id,
      subscriptionId: subId,
      totalMinor: invoice.total,
    });
    await this.sendPaidEmails(fulfilledOrder, item, periodEnd, piId, !isFirst);
  }

  /**
   * Stripe sends `invoice.payment_failed` for a first invoice as soon as the
   * bank asks for its one-time code (3-D Secure), while the customer is still
   * typing it. That is not a failure: the payment is judged by where it stands
   * now. A renewal is different, because nobody is there to answer the bank.
   */
  private async firstPaymentStillOpen(invoice: Stripe.Invoice): Promise<boolean> {
    const piId = firstInvoicePaymentIntentId(invoice);
    if (!piId) return false;
    const pi = await this.gateway.stripe.paymentIntents.retrieve(piId);
    return ['requires_action', 'processing', 'succeeded'].includes(pi.status);
  }

  async onInvoicePaymentFailed(eventInvoice: Stripe.Invoice) {
    const subId = this.subscriptionIdOf(eventInvoice);
    if (!subId || !eventInvoice.id) return;
    const invoice = await this.expandedInvoice(eventInvoice);
    const stripeSub = await this.gateway.stripe.subscriptions.retrieve(subId);
    const item = billingItem(stripeSub.metadata?.itemId ?? '');
    const userId = stripeSub.metadata?.userId || (await this.customers.userIdForCustomer(idOf(stripeSub.customer)));
    if (!item || !userId) return;
    if (invoice.billing_reason === 'subscription_create' && (await this.firstPaymentStillOpen(invoice))) return;
    const order =
      (await this.prisma.billingOrder.findUnique({ where: { stripeInvoiceId: invoice.id } })) ??
      (await this.prisma.billingOrder.upsert({
        where: { idempotencyKey: `invoice:${invoice.id}` },
        create: {
          userId,
          itemId: item.id,
          kind: 'renewal',
          currency: invoice.currency,
          subtotalMinor: invoice.subtotal,
          totalMinor: invoice.total,
          idempotencyKey: `invoice:${invoice.id}`,
          stripeInvoiceId: invoice.id,
          stripeSubscriptionId: subId,
        },
        update: {},
      }));
    if (order.status === 'paid' || order.status === 'failed') return;
    await this.prisma.billingOrder.update({
      where: { id: order.id },
      data: { status: 'failed', paymentStatus: invoice.status ?? 'open', failureReason: 'The card was declined or needs authentication.' },
    });
    const ent = await this.prisma.subscription.findFirst({ where: { billingProvider: 'stripe', billingReference: subId } });
    // A row paused by an open dispute stays paused: a later failed renewal
    // must not turn it back into a live PAST_DUE row.
    if (ent && ent.status !== 'SUSPENDED') await this.entitlements.markPastDue(ent.id);
    await billingAudit(this.prisma, 'invoice.payment_failed', userId, { invoiceId: invoice.id, subscriptionId: subId });
    await this.sendFailedEmail(order, item, 'The card was declined or needs authentication.');
  }

  async onSubscriptionUpdated(sub: Stripe.Subscription) {
    const ent = await this.prisma.subscription.findFirst({
      where: { billingProvider: 'stripe', billingReference: sub.id },
      include: { plan: { select: { name: true } } },
    });
    if (!ent) return;

    const periodEnds = sub.items.data.map((i) => i.current_period_end).filter((n) => typeof n === 'number' && n > 0);
    const expiresAt = periodEnds.length ? new Date(Math.max(...periodEnds) * 1000) : ent.expiresAt;
    const suspended = ent.status === 'SUSPENDED'; // paused by an open dispute; only the dispute decides
    const becamePastDue = (sub.status === 'past_due' || sub.status === 'unpaid') && ent.status !== 'PAST_DUE' && !suspended;
    const endedInStripe = sub.status === 'canceled' || sub.status === 'incomplete_expired';

    await this.prisma.subscription.update({
      where: { id: ent.id },
      data: {
        cancelAtPeriodEnd: endedInStripe ? false : sub.cancel_at_period_end,
        canceledAt: endedInStripe || sub.cancel_at_period_end ? ent.canceledAt ?? new Date() : null,
        stripePriceId: sub.items.data[0]?.price.id ?? ent.stripePriceId,
        expiresAt,
        ...(endedInStripe ? { status: 'CANCELED' } : {}),
        ...(!endedInStripe && !suspended && (sub.status === 'past_due' || sub.status === 'unpaid') ? { status: 'PAST_DUE' } : {}),
        ...(sub.status === 'active' && ent.status === 'PAST_DUE' ? { status: 'ACTIVE' } : {}),
      },
    });

    if (becamePastDue) {
      const user = await this.userContact(ent.userId);
      const itemLabel = billingItem(sub.metadata?.itemId ?? '')?.label ?? ent.plan.name;
      this.email.dispatch(
        'subscription_past_due',
        user?.email,
        { FirstName: user?.firstName || 'there', ItemName: itemLabel },
        { userId: ent.userId },
      );
      await this.notifications
        .create(ent.userId, {
          category: 'billing',
          title: 'Payment method needs attention',
          body: `Your renewal payment for ${itemLabel} failed. Update your card in Billing to avoid losing access.`,
          dedupeKey: `billing:sub_past_due:${ent.id}:${new Date().toISOString().slice(0, 10)}`,
          metadata: { subscriptionId: ent.id, link: '/profile#subscriptions' },
        })
        .catch(() => undefined);
    }
  }

  async onSubscriptionDeleted(sub: Stripe.Subscription) {
    const ent = await this.prisma.subscription.findFirst({
      where: { billingProvider: 'stripe', billingReference: sub.id },
      include: { plan: { select: { name: true } } },
    });
    if (!ent) return;
    const endedAt = new Date();
    await this.prisma.subscription.update({
      where: { id: ent.id },
      data: { status: 'CANCELED', canceledAt: ent.canceledAt ?? endedAt, expiresAt: endedAt, cancelAtPeriodEnd: false },
    });
    await billingAudit(this.prisma, 'subscription.ended', ent.userId, { subscriptionId: sub.id });

    const user = await this.userContact(ent.userId);
    const itemLabel = billingItem(sub.metadata?.itemId ?? '')?.label ?? ent.plan.name;
    this.email.dispatch(
      'subscription_expired',
      user?.email,
      { FirstName: user?.firstName || 'there', ItemName: itemLabel, EndedAt: dateLabel(endedAt) },
      { userId: ent.userId },
    );
    await this.notifications
      .create(ent.userId, {
        category: 'billing',
        title: 'Subscription ended',
        body: `Your ${itemLabel} subscription has ended.`,
        dedupeKey: `billing:sub_ended:${ent.id}`,
        metadata: { subscriptionId: ent.id, link: '/profile#subscriptions' },
      })
      .catch(() => undefined);
  }

  // ================================================================ refunds

  async onChargeRefunded(charge: Stripe.Charge) {
    const piId = idOf(charge.payment_intent);
    if (!piId) return;
    const order = await this.prisma.billingOrder.findUnique({ where: { stripePaymentIntentId: piId } });
    if (!order) return;
    const item = billingItem(order.itemId);
    const refunded = charge.amount_refunded;
    if (refunded <= order.refundedMinor) return; // already recorded
    const delta = refunded - order.refundedMinor;
    const full = refunded >= charge.amount;

    await this.prisma.billingTransaction.createMany({
      data: [{ orderId: order.id, type: 'refund', stripeObjectId: `${charge.id}:refunded:${refunded}`, amountMinor: delta, currency: charge.currency, status: 'succeeded' }],
      skipDuplicates: true,
    });
    await this.prisma.billingOrder.update({
      where: { id: order.id },
      data: { refundedMinor: refunded, status: full ? 'refunded' : 'partially_refunded' },
    });

    // A full refund takes back what that payment bought.
    const accessNote = full ? await this.takeBackAccess(order, item) : 'Your access is unchanged.';
    await billingAudit(this.prisma, full ? 'order.refunded' : 'order.partially_refunded', order.userId, { orderId: order.id, refundedMinor: refunded });
    const user = await this.userContact(order.userId);
    const refundLabel = formatMinor(delta, charge.currency);
    this.email.dispatch(
      'refund_confirmation',
      user?.email,
      {
        FirstName: user?.firstName || 'there',
        RefundAmount: refundLabel,
        ItemName: item?.label ?? order.itemId,
        OrderId: order.id,
        AccessNote: accessNote,
      },
      { userId: order.userId },
    );
    await this.notifications
      .create(order.userId, {
        category: 'billing',
        title: 'Refund issued',
        body: `${refundLabel} was refunded for ${item?.label ?? order.itemId}.`,
        dedupeKey: `billing:refund:${charge.id}:${refunded}`,
        metadata: { orderId: order.id, refundedMinor: refunded, link: `/checkout/orders/${order.id}` },
      })
      .catch(() => undefined);
  }

  /**
   * Ends the access one payment bought: its entitlement row stops now, a
   * prepaid pass's unused days come out of every later pass stacked after it,
   * and a recurring Stripe subscription is canceled. Used by a full refund and
   * by a lost dispute. Returns the sentence the customer is told.
   */
  private async takeBackAccess(order: BillingOrder, item: BillingItem | undefined): Promise<string> {
    if (!order.subscriptionId) return 'Your access is unchanged.';
    const ent = await this.prisma.subscription.findUnique({ where: { id: order.subscriptionId } });
    if (!ent) return 'Your access is unchanged.';
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const levelled = item && item.planCode in PASS_LEVEL ? item.planCode : null;
      if (levelled && ent.expiresAt) {
        const passes = await this.levelledPasses(tx, order.userId, now);
        // Read again under the lock: another payment may have moved it since.
        const own = passes.find((p) => p.id === ent.id);
        if (own) await this.movePasses(tx, removePass(passes, own, now));
      }
      await tx.subscription.update({ where: { id: ent.id }, data: { status: 'CANCELED', canceledAt: now, expiresAt: now, cancelAtPeriodEnd: false } });
      // A prepaid pass bought while this one ran was stacked after it
      // (onPaymentIntentSucceeded). Taking this pass back must also take
      // its unused days out of every later pass of the same plan, or a
      // refund would leave them inside the pass stacked on top.
      if (!levelled && item?.kind === 'one_time' && item.days && ent.expiresAt && ent.expiresAt > now) {
        const ownStart = new Date(ent.expiresAt.getTime() - item.days * 86_400_000);
        const removedMs = ent.expiresAt.getTime() - Math.max(now.getTime(), ownStart.getTime());
        if (removedMs > 0) {
          const later = await tx.subscription.findMany({
            where: {
              userId: order.userId,
              planId: ent.planId,
              id: { not: ent.id },
              status: { in: ['ACTIVE', 'TRIALING', 'SUSPENDED'] },
              expiresAt: { gt: ent.expiresAt },
            },
            select: { id: true, expiresAt: true },
          });
          for (const s of later) {
            const shifted = new Date(Math.max(now.getTime(), s.expiresAt!.getTime() - removedMs));
            await tx.subscription.update({ where: { id: s.id }, data: { expiresAt: shifted } });
          }
        }
      }
    });
    if (ent.billingReference?.startsWith('sub_') && this.gateway.enabled) {
      await this.gateway.stripe.subscriptions.cancel(ent.billingReference).catch((e) =>
        this.logger.warn(`cancel after take-back failed for ${ent.billingReference}: ${describeStripeError(e)}`),
      );
    }
    return 'Access bought with this payment has ended, and the subscription will not renew.';
  }

  /**
   * The Intelligence passes this customer has days left on, paused ones too.
   * The user row is locked first, so two payments confirmed at the same moment
   * cannot both read the same line of days.
   */
  private async levelledPasses(tx: Prisma.TransactionClient, userId: string, now: Date): Promise<RunningPass[]> {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
    const rows = await tx.subscription.findMany({
      where: { userId, plan: { code: { in: Object.keys(PASS_LEVEL) } }, status: { in: ['ACTIVE', 'TRIALING', 'SUSPENDED'] }, expiresAt: { gt: now } },
      select: { id: true, expiresAt: true, plan: { select: { code: true } } },
    });
    return rows.map((r) => ({ id: r.id, planCode: r.plan.code, expiresAt: r.expiresAt! }));
  }

  /** Moves paid passes only: access an operator granted keeps the end date they gave it. */
  private async movePasses(tx: Prisma.TransactionClient, moves: MovedPass[]): Promise<void> {
    for (const m of moves) await tx.subscription.updateMany({ where: { id: m.id, billingReference: { startsWith: 'pi_' } }, data: { expiresAt: m.expiresAt } });
  }

  // ================================================================ disputes

  /** The order a dispute is about, found through its PaymentIntent or charge. */
  private async orderForDispute(dispute: Stripe.Dispute): Promise<BillingOrder | null> {
    let piId = idOf(dispute.payment_intent);
    if (!piId && this.gateway.enabled) {
      const chargeId = idOf(dispute.charge);
      if (chargeId) {
        const charge = await this.gateway.stripe.charges.retrieve(chargeId).catch(() => null);
        piId = idOf(charge?.payment_intent ?? null);
      }
    }
    if (!piId) return null;
    return this.prisma.billingOrder.findUnique({ where: { stripePaymentIntentId: piId } });
  }

  /**
   * A cardholder disputed a payment. Recorded once per dispute (a replayed
   * event finds the transaction row already written and changes nothing).
   * An inquiry (`warning_*`) takes no money yet, so access is left alone; a
   * chargeback pauses the access the payment bought (see `pauseForDispute`).
   */
  async onDisputeCreated(dispute: Stripe.Dispute) {
    const order = await this.orderForDispute(dispute);
    if (!order) return;
    const recorded = await this.prisma.billingTransaction.createMany({
      data: [{ orderId: order.id, type: 'dispute', stripeObjectId: `${dispute.id}:created`, amountMinor: dispute.amount, currency: dispute.currency, status: dispute.status }],
      skipDuplicates: true,
    });
    if (recorded.count === 0) return;
    await billingAudit(this.prisma, 'order.disputed', order.userId, { orderId: order.id, disputeId: dispute.id, status: dispute.status });
    if (dispute.status.startsWith('warning_')) return;
    await this.pauseForDispute(order, dispute);
  }

  /**
   * Stripe took the disputed money back (a chargeback, or an inquiry that
   * escalated into one). Pauses access; idempotent with `onDisputeCreated`.
   */
  async onDisputeFundsWithdrawn(dispute: Stripe.Dispute) {
    const order = await this.orderForDispute(dispute);
    if (!order) return;
    const recorded = await this.prisma.billingTransaction.createMany({
      data: [{ orderId: order.id, type: 'dispute', stripeObjectId: `${dispute.id}:funds_withdrawn`, amountMinor: dispute.amount, currency: dispute.currency, status: dispute.status }],
      skipDuplicates: true,
    });
    if (recorded.count === 0) return;
    await this.pauseForDispute(order, dispute);
  }

  /**
   * The order is marked `disputed` and the access it bought is paused
   * (SUSPENDED), not ended: a won dispute restores it. Every write is
   * conditional on the current status, so running twice changes nothing.
   */
  private async pauseForDispute(order: BillingOrder, dispute: Stripe.Dispute) {
    await this.prisma.billingOrder.updateMany({ where: { id: order.id, status: { in: ['paid', 'partially_refunded'] } }, data: { status: 'disputed' } });
    if (order.subscriptionId) {
      await this.prisma.subscription.updateMany({
        where: { id: order.subscriptionId, status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE', 'GRACE'] } },
        data: { status: 'SUSPENDED' },
      });
    }
    const item = billingItem(order.itemId);
    await this.notifications
      .create(order.userId, {
        category: 'billing',
        title: 'Payment disputed',
        body: `A dispute was opened on your payment for ${item?.label ?? order.itemId}. Access it bought is paused until the dispute is decided.`,
        dedupeKey: `billing:dispute:${dispute.id}:paused`,
        metadata: { orderId: order.id, link: '/profile#payments' },
      })
      .catch(() => undefined);
  }

  /**
   * The dispute was decided. Won (or an inquiry closed without a chargeback):
   * the order is paid again and paused access resumes, still bounded by its
   * own expiry. Lost: the money is gone, so the access ends exactly as a full
   * refund would end it.
   */
  async onDisputeClosed(dispute: Stripe.Dispute) {
    const order = await this.orderForDispute(dispute);
    if (!order) return;
    const recorded = await this.prisma.billingTransaction.createMany({
      data: [{ orderId: order.id, type: 'dispute', stripeObjectId: `${dispute.id}:closed`, amountMinor: dispute.amount, currency: dispute.currency, status: dispute.status }],
      skipDuplicates: true,
    });
    if (recorded.count === 0) return;
    const item = billingItem(order.itemId);
    const won = dispute.status === 'won' || dispute.status === 'warning_closed';
    const lost = dispute.status === 'lost';
    let body: string;
    if (won) {
      await this.prisma.billingOrder.updateMany({
        where: { id: order.id, status: 'disputed' },
        data: { status: order.refundedMinor > 0 ? 'partially_refunded' : 'paid' },
      });
      if (order.subscriptionId) {
        await this.prisma.subscription.updateMany({ where: { id: order.subscriptionId, status: 'SUSPENDED' }, data: { status: 'ACTIVE' } });
      }
      body = `The dispute on your payment for ${item?.label ?? order.itemId} was closed in your account's favour. Access it bought is back until its end date.`;
    } else if (lost) {
      await this.prisma.billingOrder.updateMany({ where: { id: order.id, status: { in: ['disputed', 'paid', 'partially_refunded'] } }, data: { status: 'dispute_lost' } });
      await this.takeBackAccess(order, item);
      body = `The dispute on your payment for ${item?.label ?? order.itemId} was decided for the cardholder. Access it bought has ended.`;
    } else {
      // Any other closing status (for example the charge was refunded instead):
      // the refund event decides access. Leave the order to it.
      return;
    }
    await billingAudit(this.prisma, won ? 'order.dispute_won' : 'order.dispute_lost', order.userId, { orderId: order.id, disputeId: dispute.id });
    await this.notifications
      .create(order.userId, {
        category: 'billing',
        title: won ? 'Dispute closed' : 'Dispute lost',
        body,
        dedupeKey: `billing:dispute:${dispute.id}:closed`,
        metadata: { orderId: order.id, link: '/profile#payments' },
      })
      .catch(() => undefined);
  }
}
