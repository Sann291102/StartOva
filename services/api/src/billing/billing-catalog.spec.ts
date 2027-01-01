import { afterEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  AUTONOMOUS_PAPER_PASSES,
  INTELLIGENCE_PASSES,
  LEARNING_MONTHLY,
  LEARNING_MONTHLY_INR,
  cheapestPerDayInr,
  passDuration,
  passPerDayInr,
} from '@startova/types';
import { BILLING_ITEMS, LEARNING_ITEM, TRIAL_ITEM, billingItem, chargeFor, priceLabel } from './billing.catalog';
import { offeredItems } from './plans-on-sale';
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

  it('grants the right plan; the retired add-on still reads as one on old orders', () => {
    for (const p of INTELLIGENCE_PASSES) {
      expect(billingItem(p.id)!.planCode).toBe('intelligence');
      expect(billingItem(p.id)!.requiresCapability).toBeUndefined();
    }
    for (const p of AUTONOMOUS_PAPER_PASSES) {
      expect(billingItem(p.id)!.planCode).toBe('autonomous_paper');
      expect(billingItem(p.id)!.requiresCapability).toBe('sentinel');
    }
  });

  it('lists only what can be bought: no Sentinel Pro term, no 7-day pass and no paper-trading add-on', () => {
    const offered = offeredItems().map((i) => i.id);
    for (const legacy of ['sentinel_1m', 'sentinel_3m', 'sentinel_6m', TRIAL_ITEM.id, ...AUTONOMOUS_PAPER_PASSES.map((p) => p.id)]) {
      expect(offered).not.toContain(legacy);
      // Still resolvable, so existing subscriptions renew and their orders render.
      expect(billingItem(legacy)).toBeTruthy();
    }
    for (const p of INTELLIGENCE_PASSES) expect(offered).toContain(p.id);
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
  function service(prior: { status: string; itemId: string } | null = null, included = false) {
    const entitlements = { check: vi.fn(async () => ({ allowed: true })), hasFullIntelligence: vi.fn(async () => included) };
    const billingOrder = { findUnique: async () => (prior ? { id: 'o1', userId: 'u1', kind: 'one_time', taxMinor: 0, taxBreakdown: [], ...prior } : null) };
    const prisma = { billingOrder, customerAddress: { findUnique: vi.fn(async () => null) } };
    const profile = { onBillingAddressChanged: () => undefined };
    const gateway = { enabled: true, mode: 'test', publishableKey: 'pk_test_x' };
    const svc = new CheckoutService(prisma as never, gateway as never, {} as never, {} as never, {} as never, entitlements as never, profile as never);
    return { svc, prisma };
  }
  afterEach(() => vi.unstubAllEnvs());

  it('a legacy Sentinel Pro term, the old 7-day pass or the paper-trading add-on answers 400 item_not_sold', async () => {
    // Whatever the platform switch says: the add-on is not sold any more (owner decision 2026-12-30).
    for (const autopilot of ['on', 'off']) {
      vi.stubEnv('PAPER_AUTOPILOT', autopilot);
      const { svc, prisma } = service();
      for (const id of ['sentinel_1m', TRIAL_ITEM.id, ...AUTONOMOUS_PAPER_PASSES.map((p) => p.id)]) {
        const err = await svc.quote('u1', id).catch((e) => e);
        expect(err, `${id}, autopilot ${autopilot}`).toBeInstanceOf(BadRequestException);
        expect(err.getResponse().code, `${id}, autopilot ${autopilot}`).toBe('item_not_sold');
      }
      expect(prisma.customerAddress.findUnique).not.toHaveBeenCalled();
    }
  });

  it('an add-on order left unpaid before it was retired cannot be paid now; one already paid still answers', async () => {
    const again = (status: string) => service({ status, itemId: 'autonomous_paper_daily' }).svc.create('u1', { itemId: 'autonomous_paper_daily', idempotencyKey: 'k1' });
    for (const status of ['pending', 'failed']) {
      const err = await again(status).catch((e) => e);
      expect(err, status).toBeInstanceOf(BadRequestException);
      expect(err.getResponse().code, status).toBe('item_not_sold');
    }
    expect(await again('paid')).toMatchObject({ orderId: 'o1', status: 'paid' });
    // What is still sold is opened again as before.
    const open = service({ status: 'pending', itemId: 'intelligence_daily' }).svc;
    expect(await open.create('u1', { itemId: 'intelligence_daily', idempotencyKey: 'k1' })).toMatchObject({ orderId: 'o1', status: 'pending' });
  });

  it('with Basic on sale: Basic passes the gate; the old passes, Learning, Gold and Premium do not', async () => {
    vi.stubEnv('INTELLIGENCE_PLANS_ON_SALE', 'basic');
    const { svc } = service();
    const code = async (id: string) => (await svc.quote('u1', id).catch((e) => e)).getResponse().code;
    expect(await code('intelligence_basic_28d')).toBe('billing_address_required');
    for (const id of ['intelligence_daily', 'intelligence_monthly', 'learning_monthly', 'intelligence_gold_28d', 'intelligence_premium_28d']) expect(await code(id), id).toBe('item_not_sold');
    expect(svc.catalog().items.map((i) => i.id)).toEqual(['intelligence_basic_28d']);
    expect(svc.catalog().intelligencePlans.map((p) => p.state)).toEqual(['on_sale', 'coming', 'coming']);
    // An old pass begun before is not opened again for payment; a paid one still answers. (A card form
    // already on screen can still be sent, and what it pays for is honoured.)
    const old = (status: string) => service({ status, itemId: 'intelligence_monthly' }).svc.create('u1', { itemId: 'intelligence_monthly', idempotencyKey: 'k1' });
    expect((await old('pending').catch((e) => e)).getResponse().code).toBe('item_not_sold');
    expect(await old('paid')).toMatchObject({ status: 'paid' });
  });

  it('sells no plan to somebody whose own plan already opens all of it: the paid days would run beside it', async () => {
    vi.stubEnv('INTELLIGENCE_PLANS_ON_SALE', 'basic,gold');
    const { svc, prisma } = service(null, true);
    for (const id of ['intelligence_basic_28d', 'intelligence_gold_28d']) {
      expect((await svc.quote('u1', id).catch((e) => e)).getResponse().code, id).toBe('already_included');
      expect((await svc.create('u1', { itemId: id, idempotencyKey: 'k2' }).catch((e) => e)).getResponse().code, id).toBe('already_included');
    }
    expect(prisma.customerAddress.findUnique).not.toHaveBeenCalled();
    vi.stubEnv('INTELLIGENCE_PLANS_ON_SALE', '');
    expect((await svc.quote('u1', 'intelligence_daily').catch((e) => e)).getResponse().code).toBe('billing_address_required');
  });

  it('an Intelligence pass passes the gate', async () => {
    const { svc, prisma } = service();
    const err = await svc.quote('u1', 'intelligence_daily').catch((e) => e);
    // The next check is the billing address, which this test customer lacks.
    expect(err.getResponse().code).toBe('billing_address_required');
    expect(prisma.customerAddress.findUnique).toHaveBeenCalledTimes(1);
  });

  it('the public catalog says whether agent paper trading is open, and sells no add-on', () => {
    const { svc } = service();
    const on = { PAPER_AUTOPILOT: 'on', ZONE_PAPER_EXECUTION: 'on', PAPER_EXECUTION_ENABLED: 'true', SQUARE_OFF_SWEEP_ENABLED: 'true' };
    for (const [k, v] of Object.entries(on)) vi.stubEnv(k, v);
    expect(svc.catalog().agentPaperTradingOpen).toBe(true);
    // Each switch the agent needs to open a paper trade closes it, so no page promises what cannot happen.
    for (const [k, v] of Object.entries(on)) {
      vi.stubEnv(k, 'false');
      expect(svc.catalog().agentPaperTradingOpen, k).toBe(false);
      vi.stubEnv(k, v);
    }
    vi.stubEnv('PAPER_AUTOPILOT', 'off');
    const closed = svc.catalog();
    expect(closed.agentPaperTradingOpen).toBe(false);
    expect(closed.items.map((i) => i.product)).toEqual(['learning', 'intelligence', 'intelligence', 'intelligence', 'intelligence']);
  });
});
