import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
  AUTONOMOUS_PAPER_PASSES,
  INTELLIGENCE_PASSES,
  LEARNING_MONTHLY,
  LEARNING_MONTHLY_INR,
  cheapestPerDayInr,
  passDuration,
  passPerDayInr,
} from '@startova/types';
import { BILLING_ITEMS, LEARNING_ITEM, OFFERED_ITEMS, TRIAL_ITEM, billingItem, chargeFor, priceLabel } from './billing.catalog';
import { CheckoutService } from './checkout.service';

describe('billing catalog', () => {
  it('sells Learning at $4.99, or ₹499 to an Indian billing address', () => {
    expect(LEARNING_MONTHLY).toBe(499);
    expect(LEARNING_MONTHLY_INR).toBe(49900);
    expect(chargeFor(LEARNING_ITEM, 'US')).toEqual({ currency: 'usd', amountMinor: 499 });
    expect(chargeFor(LEARNING_ITEM, 'IN')).toEqual({ currency: 'inr', amountMinor: 49900 });
    expect(chargeFor(LEARNING_ITEM, 'in')).toEqual({ currency: 'inr', amountMinor: 49900 });
    expect(chargeFor(LEARNING_ITEM, null)).toEqual({ currency: 'usd', amountMinor: 499 });
  });

  it('charges Sentinel and the pass in USD everywhere', () => {
    for (const id of ['sentinel_1m', 'sentinel_3m', 'sentinel_6m', TRIAL_ITEM.id]) {
      expect(chargeFor(billingItem(id)!, 'IN').currency).toBe('usd');
    }
  });

  it('prices Sentinel terms as monthly × months, renewing every 1, 3 or 6 months', () => {
    const terms = BILLING_ITEMS.filter((i) => i.product === 'sentinel_pro' && i.kind === 'recurring');
    expect(terms.map((t) => [t.intervalCount, t.amountMinor])).toEqual([
      [1, 4900],
      [3, 4499 * 3],
      [6, 4099 * 6],
    ]);
  });

  it('keeps the 7-day pass one-time and derived from the $49 month', () => {
    expect(TRIAL_ITEM.kind).toBe('one_time');
    expect(TRIAL_ITEM.amountMinor).toBe(560);
    expect(TRIAL_ITEM.days).toBe(7);
  });

  it('gives every recurring item a unique lookup key', () => {
    const keys = BILLING_ITEMS.filter((i) => i.kind === 'recurring').map((i) => i.lookupKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

// ------------------------------------------------- owner pricing 2026-12-22

describe('StartOva Intelligence and Autonomous Paper Trading passes', () => {
  it('carries the approved prices and durations exactly', () => {
    expect(INTELLIGENCE_PASSES.map((p) => [p.term, p.days, p.priceInr])).toEqual([
      ['Daily', 1, 79],
      ['Monthly', 28, 2212],
      ['Quarterly', 84, 5796],
      ['Half-Yearly', 168, 9912],
    ]);
    expect(AUTONOMOUS_PAPER_PASSES.map((p) => [p.term, p.days, p.priceInr])).toEqual([
      ['Daily', 1, 259],
      ['Monthly', 28, 7252],
      ['Quarterly', 84, 21756],
      ['Half-Yearly', 168, 35112],
    ]);
  });

  it('sells each pass once, in rupees (paise), for its days, with GST added on top', () => {
    for (const p of [...INTELLIGENCE_PASSES, ...AUTONOMOUS_PAPER_PASSES]) {
      const item = billingItem(p.id)!;
      expect(item, p.id).toBeTruthy();
      expect(item.kind).toBe('one_time');
      expect(item.currency).toBe('inr');
      expect(item.amountMinor).toBe(p.priceInr * 100);
      expect(item.days).toBe(p.days);
      // No local-price override: every billing address pays the same rupee amount.
      expect(chargeFor(item, 'IN')).toEqual({ currency: 'inr', amountMinor: p.priceInr * 100 });
      expect(chargeFor(item, 'US')).toEqual({ currency: 'inr', amountMinor: p.priceInr * 100 });
    }
    expect(priceLabel(billingItem('intelligence_daily')!)).toMatch(/79.*\+ GST for 24 hours$/);
    expect(priceLabel(billingItem('autonomous_paper_half_yearly')!)).toMatch(/35,112.*\+ GST for 168 days$/);
  });

  it('grants the right plan, and makes the add-on need Intelligence', () => {
    for (const p of INTELLIGENCE_PASSES) {
      expect(billingItem(p.id)!.planCode).toBe('intelligence');
      expect(billingItem(p.id)!.requiresCapability).toBeUndefined();
    }
    for (const p of AUTONOMOUS_PAPER_PASSES) {
      expect(billingItem(p.id)!.planCode).toBe('autonomous_paper');
      expect(billingItem(p.id)!.requiresCapability).toBe('sentinel');
    }
  });

  it('lists only what can be bought: no Sentinel Pro term and no 7-day pass', () => {
    const offered = OFFERED_ITEMS.map((i) => i.id);
    for (const legacy of ['sentinel_1m', 'sentinel_3m', 'sentinel_6m', TRIAL_ITEM.id]) {
      expect(offered).not.toContain(legacy);
      // Still resolvable, so existing subscriptions renew and their orders render.
      expect(billingItem(legacy)).toBeTruthy();
    }
    for (const p of [...INTELLIGENCE_PASSES, ...AUTONOMOUS_PAPER_PASSES]) expect(offered).toContain(p.id);
    expect(offered).toContain(LEARNING_ITEM.id);
  });

  it('works out per-day and duration text from the same list', () => {
    expect(passDuration(INTELLIGENCE_PASSES[0]!)).toBe('24 hours');
    expect(passDuration(INTELLIGENCE_PASSES[1]!)).toBe('28 days');
    expect(passPerDayInr(INTELLIGENCE_PASSES[3]!)).toBe(59);
    expect(cheapestPerDayInr(INTELLIGENCE_PASSES)).toBe(59);
    // The approved prices: Monthly is exactly 28 Daily passes, and no longer
    // pass costs more per day than the Daily one.
    expect(passPerDayInr(INTELLIGENCE_PASSES[1]!)).toBe(79);
    expect(passPerDayInr(AUTONOMOUS_PAPER_PASSES[1]!)).toBe(259);
    for (const list of [INTELLIGENCE_PASSES, AUTONOMOUS_PAPER_PASSES]) {
      for (const p of list.slice(1)) expect(passPerDayInr(p)).toBeLessThanOrEqual(list[0]!.priceInr);
    }
  });
});

describe('checkout refuses what is not on sale, before any address or Stripe call', () => {
  function service(allowed: boolean) {
    const entitlements = { check: vi.fn(async () => ({ allowed })) };
    const prisma = { customerAddress: { findUnique: vi.fn(async () => null) } };
    const profile = { onBillingAddressChanged: () => undefined };
    const svc = new CheckoutService(prisma as never, {} as never, {} as never, {} as never, {} as never, entitlements as never, profile as never);
    return { svc, entitlements, prisma };
  }
  const prior = process.env.PAPER_AUTOPILOT;
  const restore = () => {
    if (prior === undefined) delete process.env.PAPER_AUTOPILOT;
    else process.env.PAPER_AUTOPILOT = prior;
  };

  it('a legacy Sentinel Pro term or the old 7-day pass answers 400 item_not_sold', async () => {
    const { svc, prisma } = service(true);
    for (const id of ['sentinel_1m', TRIAL_ITEM.id]) {
      const err = await svc.quote('u1', id).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse().code).toBe('item_not_sold');
    }
    expect(prisma.customerAddress.findUnique).not.toHaveBeenCalled();
  });

  it('the add-on answers 409 while PAPER_AUTOPILOT is off, even for an Intelligence customer', async () => {
    process.env.PAPER_AUTOPILOT = 'off';
    try {
      const { svc } = service(true);
      const err = await svc.quote('u1', 'autonomous_paper_daily').catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse().code).toBe('addon_not_on_sale');
    } finally {
      restore();
    }
  });

  it('the add-on answers 403 without Intelligence once it is on sale', async () => {
    process.env.PAPER_AUTOPILOT = 'on';
    try {
      const { svc, entitlements } = service(false);
      const err = await svc.quote('u1', 'autonomous_paper_monthly').catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(err.getResponse().code).toBe('requires_intelligence');
      expect(entitlements.check).toHaveBeenCalledWith('u1', 'sentinel');
    } finally {
      restore();
    }
  });

  it('an Intelligence pass, and the add-on when on sale to an Intelligence customer, pass the gate', async () => {
    process.env.PAPER_AUTOPILOT = 'on';
    try {
      const { svc, prisma } = service(true);
      for (const id of ['intelligence_daily', 'autonomous_paper_daily']) {
        const err = await svc.quote('u1', id).catch((e) => e);
        // The next check is the billing address, which these test customers lack.
        expect(err.getResponse().code).toBe('billing_address_required');
      }
      expect(prisma.customerAddress.findUnique).toHaveBeenCalledTimes(2);
    } finally {
      restore();
    }
  });
});
