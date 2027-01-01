import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { BillingOrder, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { BILLING_ITEMS, billingItem } from '../billing/billing.catalog';
import { PASS_LEVEL, waitsUntil, type RunningPass } from '../billing/pass-timeline';
import { AvatarError, parseAvatar } from './avatar';

/** Plans bought as an add-on to another plan (the catalog says what they need). */
const ADD_ON_PLAN_CODES = new Set(BILLING_ITEMS.filter((i) => i.requiresCapability).map((i) => i.planCode));

const HISTORY_LIMIT = 50;
const PAYMENTS_LIMIT = 50;
const GRANTS_LIMIT = 50;

/**
 * Where a subscription stands, in the words the Profile page shows.
 *  active   grants access now
 *  grace    past its end date, still inside the plan's grace days
 *  paused   a dispute on its payment is open (SUSPENDED)
 *  past_due a renewal payment failed; access continues while Stripe retries
 *  expired  its time ran out
 *  canceled ended early (canceled, refunded, superseded)
 */
export type AccessState = 'active' | 'grace' | 'paused' | 'past_due' | 'expired' | 'canceled';

/**
 * How a subscription continues.
 *  auto            a recurring Stripe subscription that renews itself
 *  ends            a recurring subscription set to stop at the period end
 *  manual          a prepaid pass: it never charges again; buy another to extend
 *  none            ended, or granted without a payment (no renewal applies)
 */
export type RenewalMode = 'auto' | 'ends' | 'manual' | 'none';

type SubRow = {
  id: string;
  status: SubscriptionStatus;
  startedAt: Date;
  expiresAt: Date | null;
  trialEndsAt: Date | null;
  canceledAt: Date | null;
  billingProvider: string;
  billingReference: string | null;
  cancelAtPeriodEnd: boolean;
  plan: { code: string; name: string; graceDays: number };
};

/**
 * `GET /account/overview`: who the customer is, what they hold and what they
 * paid, in one read. Every field comes from the customer's own rows, found by
 * the user id in the verified token; nothing here is computed in the browser.
 * Whether a subscription grants access is decided by `EntitlementsService`,
 * the same rule every gated route uses, so this page cannot disagree with it.
 */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async overview(userId: string, now: Date = new Date()) {
    const [user, subs, overrides, orders] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          emailVerifiedAt: true,
          createdAt: true,
          lockedUntil: true,
          avatar: { select: { updatedAt: true } },
        },
      }),
      this.prisma.subscription.findMany({
        where: { userId },
        select: {
          id: true,
          status: true,
          startedAt: true,
          expiresAt: true,
          trialEndsAt: true,
          canceledAt: true,
          billingProvider: true,
          billingReference: true,
          cancelAtPeriodEnd: true,
          plan: { select: { code: true, name: true, graceDays: true } },
        },
        orderBy: { startedAt: 'desc' },
        take: HISTORY_LIMIT,
      }),
      this.prisma.entitlementOverride.findMany({
        where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        select: { capability: true, granted: true, expiresAt: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: GRANTS_LIMIT,
      }),
      this.prisma.billingOrder.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: PAYMENTS_LIMIT }),
    ]);
    if (!user) throw new NotFoundException('Account not found.');

    const passes = subs.filter((s) => s.plan.code in PASS_LEVEL && s.expiresAt && ['ACTIVE', 'TRIALING', 'SUSPENDED'].includes(s.status)).map((s) => ({ id: s.id, planCode: s.plan.code, expiresAt: s.expiresAt! }));
    const history = subs.map((s) => this.subscriptionView(s, now, passes));
    const current = history.filter((s) => s.state === 'active' || s.state === 'grace' || s.state === 'paused' || s.state === 'past_due');

    // The newest unexpired override per capability is the one `check()` obeys.
    const seen = new Set<string>();
    const grants: Array<{ capability: string; grantedAt: string; expiresAt: string | null }> = [];
    for (const o of overrides) {
      if (seen.has(o.capability)) continue;
      seen.add(o.capability);
      if (o.granted) grants.push({ capability: o.capability, grantedAt: o.createdAt.toISOString(), expiresAt: o.expiresAt?.toISOString() ?? null });
    }

    const locked = Boolean(user.lockedUntil && user.lockedUntil > now);
    return {
      serverTime: now.toISOString(),
      identity: {
        accountId: user.id,
        email: user.email,
        firstName: user.firstName ?? null,
        lastName: user.lastName ?? null,
        emailVerified: Boolean(user.emailVerifiedAt),
        createdAt: user.createdAt.toISOString(),
        status: locked ? ('locked' as const) : ('active' as const),
        lockedUntil: locked ? user.lockedUntil!.toISOString() : null,
        avatarUpdatedAt: user.avatar?.updatedAt.toISOString() ?? null,
      },
      current: current.filter((s) => !s.isAddOn),
      addOns: current.filter((s) => s.isAddOn),
      grants,
      history,
      payments: orders.map((o) => this.paymentView(o)),
      limits: { history: HISTORY_LIMIT, payments: PAYMENTS_LIMIT },
    };
  }

  /** `passes`: the Intelligence passes that may run before this one. */
  private subscriptionView(s: SubRow, now: Date, passes: RunningPass[]) {
    const decided = this.entitlements.subscriptionState(s, now);
    let state: AccessState;
    if (s.status === 'SUSPENDED') state = 'paused';
    else if (decided === 'inactive') state = s.status === 'EXPIRED' ? 'expired' : 'canceled';
    else if (decided === 'expired') state = 'expired';
    else if (decided === 'grace') state = 'grace';
    else if (s.status === 'PAST_DUE') state = 'past_due';
    else state = 'active';

    const recurring = s.billingProvider === 'stripe' && Boolean(s.billingReference?.startsWith('sub_'));
    const prepaid = s.billingProvider === 'stripe' && Boolean(s.billingReference?.startsWith('pi_'));
    const live = state === 'active' || state === 'grace' || state === 'past_due' || state === 'paused';
    let renewal: RenewalMode = 'none';
    if (live && recurring) renewal = s.cancelAtPeriodEnd ? 'ends' : 'auto';
    else if (live && prepaid) renewal = 'manual';

    const endsAt = this.entitlements.accessEndsAt(s);
    // Only paid days wait: access an operator granted runs beside a pass.
    const own = prepaid && live ? passes.find((p) => p.id === s.id) : undefined;
    const starts = own ? waitsUntil(passes, own, now) : null;
    const remainingSeconds = live && state !== 'paused' && endsAt ? Math.max(0, Math.floor((endsAt.getTime() - (starts ?? now).getTime()) / 1000)) : null;
    return {
      id: s.id,
      planCode: s.plan.code,
      plan: s.plan.name,
      isAddOn: ADD_ON_PLAN_CODES.has(s.plan.code),
      state,
      source: recurring || prepaid ? ('payment' as const) : ('granted' as const),
      renewal,
      // Cancel or resume applies only to a recurring Stripe subscription.
      canCancel: renewal === 'auto',
      canResume: renewal === 'ends',
      activatedAt: s.startedAt.toISOString(),
      expiresAt: (s.status === 'TRIALING' ? s.trialEndsAt : s.expiresAt)?.toISOString() ?? null,
      accessEndsAt: endsAt?.toISOString() ?? null,
      remainingSeconds,
      /** A higher plan runs first; these days begin then. */
      waitsUntil: starts?.toISOString() ?? null,
      endedAt: s.canceledAt?.toISOString() ?? null,
    };
  }

  private paymentView(o: BillingOrder) {
    const item = billingItem(o.itemId);
    return {
      id: o.id,
      itemId: o.itemId,
      label: item?.label ?? o.itemId,
      kind: o.kind,
      status: o.status,
      currency: o.currency,
      totalMinor: o.totalMinor,
      taxMinor: o.taxMinor,
      refundedMinor: o.refundedMinor,
      failureReason: o.failureReason,
      paidAt: o.paidAt?.toISOString() ?? null,
      createdAt: o.createdAt.toISOString(),
      hostedInvoiceUrl: o.hostedInvoiceUrl ?? null,
    };
  }

  // ----------------------------------------------------------------- avatar

  async getAvatar(userId: string) {
    const row = await this.prisma.userAvatar.findUnique({ where: { userId } });
    if (!row) throw new NotFoundException('No profile picture.');
    return { mime: row.mime, data: Buffer.from(row.bytes).toString('base64'), updatedAt: row.updatedAt.toISOString() };
  }

  async setAvatar(userId: string, mime: string, base64: string) {
    let parsed: ReturnType<typeof parseAvatar>;
    try {
      parsed = parseAvatar(mime, base64);
    } catch (e) {
      if (e instanceof AvatarError) throw new BadRequestException(e.message);
      throw e;
    }
    const row = await this.prisma.userAvatar.upsert({
      where: { userId },
      create: { userId, mime: parsed.mime, bytes: parsed.bytes },
      update: { mime: parsed.mime, bytes: parsed.bytes },
      select: { updatedAt: true },
    });
    return { updatedAt: row.updatedAt.toISOString() };
  }

  async deleteAvatar(userId: string) {
    await this.prisma.userAvatar.deleteMany({ where: { userId } });
    return { deleted: true };
  }
}
