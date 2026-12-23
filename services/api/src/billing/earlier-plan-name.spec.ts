import { describe, expect, it, vi } from 'vitest';
import { BILLING_PRODUCTS } from './billing.catalog';
import { StripePriceService } from './stripe-price.service';
import type { StripeGateway } from './stripe.gateway';

/** Existing subscribers renew on this plan, so its Stripe product must be found, never made a second time. */
it('adopts the Stripe product that still carries the earlier name', async () => {
  const existing = { id: 'prod_old', name: 'Sentinel Pro', metadata: {}, tax_code: 'txcd_10000000' };
  const products = {
    list: vi.fn(async () => ({ data: [existing] })),
    update: vi.fn(async (id: string) => ({ ...existing, id })),
    create: vi.fn(async () => ({ id: 'prod_second' })),
  };
  const service = new StripePriceService({ stripe: { products }, mode: 'test' } as unknown as StripeGateway);
  expect((await service.ensureProduct(BILLING_PRODUCTS.sentinel_pro)).id).toBe('prod_old');
  expect(products.create).not.toHaveBeenCalled();
});

describe('the name a customer reads', () => {
  it('is the product they know', () => {
    expect(BILLING_PRODUCTS.sentinel_pro.name).toBe('StartOva Intelligence (earlier plan)');
  });
});
