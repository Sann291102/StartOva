import { afterEach, describe, expect, it, vi } from 'vitest';
import { INTELLIGENCE_PASSES, INTELLIGENCE_PLANS } from '@startova/types';
import { BILLING_ITEMS, billingItem, LEARNING_ITEM } from './billing.catalog';
import { intelligencePlans, isOffered, learningUpgradeHref, offeredItems, plansOnSale } from './plans-on-sale';
import { StripeGateway } from './stripe.gateway';
import { PricingController } from '../pricing/pricing.controller';

/** What is sold is one server setting, empty until the owner opens the plans. */

const on = (value?: string) => ({ INTELLIGENCE_PLANS_ON_SALE: value }) as NodeJS.ProcessEnv;
const ids = (value?: string) => offeredItems(on(value)).map((i) => i.id);
const TODAY = [LEARNING_ITEM.id, ...INTELLIGENCE_PASSES.map((p) => p.id)];

describe('INTELLIGENCE_PLANS_ON_SALE', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('empty or missing: exactly what is sold today', () => {
    for (const v of [undefined, '', ' ', ',']) expect(ids(v), String(v)).toEqual(TODAY);
    expect(intelligencePlans(on(''))).toEqual([]);
    expect(learningUpgradeHref(on(''))).toBe('/checkout?item=learning_monthly');
  });

  it('opening a plan ends the sale of the old passes and of Learning alone', () => {
    expect(ids('basic')).toEqual(['intelligence_basic_28d']);
    expect(ids(' Basic , GOLD ')).toEqual(['intelligence_basic_28d', 'intelligence_gold_28d']);
    expect(intelligencePlans(on('basic')).map((p) => [p.key, p.state])).toEqual([['basic', 'on_sale'], ['gold', 'coming'], ['premium', 'coming']]);
    expect(learningUpgradeHref(on('basic'))).toBe('/intelligence/plans');
  });

  it('can never put Premium on sale, and ignores a word it does not know', () => {
    expect(ids('premium')).toEqual(TODAY);
    expect(ids('basic,gold,premium,platinum')).toEqual(['intelligence_basic_28d', 'intelligence_gold_28d']);
    expect([...plansOnSale(on('premium,everything'))]).toEqual([]);
  });

  it('everything ever sold still resolves, whatever is on sale', () => {
    for (const i of BILLING_ITEMS) expect(billingItem(i.id)).toBe(i);
    for (const p of INTELLIGENCE_PLANS) {
      expect(billingItem(p.id)).toMatchObject({ planCode: p.planCode, label: `${p.name} (28 days)`, kind: 'one_time', currency: 'inr', amountMinor: p.priceInr * 100, days: 28, product: 'intelligence', accessPath: '/intelligence' });
      expect(isOffered(billingItem(p.id)!, on(''))).toBe(false);
    }
  });

  it('GET /pricing tells the same', () => {
    const pricing = () => new PricingController(new StripeGateway()).get();
    expect(pricing().intelligence).toMatchObject({ plans: [], passes: [{}, {}, {}, {}] });
    vi.stubEnv('INTELLIGENCE_PLANS_ON_SALE', 'basic,gold');
    expect(pricing().intelligence.passes).toEqual([]);
    expect(pricing().intelligence.plans.map((p) => [p.key, p.priceInr, p.state])).toEqual([['basic', 700, 'on_sale'], ['gold', 1372, 'on_sale'], ['premium', 2772, 'coming']]);
  });
});
