import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Owner pricing 2026-12-22, end to end on the isolated stack (no stubbed API).
 *
 * StartOva Intelligence: Daily ₹79, Monthly ₹2,212, Quarterly ₹5,796,
 * Half-Yearly ₹9,912. Autonomous Paper Trading add-on: ₹259, ₹7,252, ₹21,756,
 * ₹35,112. 24 hours / 28 / 84 / 168 days, GST extra.
 *
 * The stack runs with PAPER_AUTOPILOT unset, so the add-on is listed but not
 * on sale. No payment is taken: Stripe is not configured on this stack, and
 * every refusal tested here happens before any address or Stripe call.
 */

const INTEL = [
  ['intelligence_daily', 'Daily', 1, 79],
  ['intelligence_monthly', 'Monthly', 28, 2212],
  ['intelligence_quarterly', 'Quarterly', 84, 5796],
  ['intelligence_half_yearly', 'Half-Yearly', 168, 9912],
] as const;
const ADDON = [
  ['autonomous_paper_daily', 'Daily', 1, 259],
  ['autonomous_paper_monthly', 'Monthly', 28, 7252],
  ['autonomous_paper_quarterly', 'Quarterly', 84, 21756],
  ['autonomous_paper_half_yearly', 'Half-Yearly', 168, 35112],
] as const;

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

test.describe.configure({ mode: 'serial' });

test('the API serves the approved prices, sells only what is on sale, and refuses the rest', async ({ page }) => {
  const pricing = await (await page.request.get(`${API}/pricing`)).json();
  expect(pricing.intelligence.passes.map((p: { id: string; term: string; days: number; priceInr: number }) => [p.id, p.term, p.days, p.priceInr])).toEqual(INTEL);
  expect(pricing.autonomousPaper.passes.map((p: { id: string; term: string; days: number; priceInr: number }) => [p.id, p.term, p.days, p.priceInr])).toEqual(ADDON);
  expect(pricing.autonomousPaper.requires).toBe('intelligence');

  const catalog = await (await page.request.get(`${API}/payments/catalog`)).json();
  const ids = catalog.items.map((i: { id: string }) => i.id);
  for (const [id, , days, price] of [...INTEL, ...ADDON]) {
    const item = catalog.items.find((i: { id: string }) => i.id === id);
    expect(item, id).toBeTruthy();
    expect(item.currency).toBe('INR');
    expect(item.amountMinor).toBe(price * 100);
    expect(item.days).toBe(days);
    expect(item.kind).toBe('one_time');
  }
  for (const legacy of ['sentinel_1m', 'sentinel_3m', 'sentinel_6m', 'sentinel_trial_7d']) expect(ids).not.toContain(legacy);
  expect(catalog.trial).toBeNull();
  for (const [id] of ADDON) expect(catalog.items.find((i: { id: string }) => i.id === id).available).toBe(false);

  // Signed out: 401 before anything else.
  expect((await page.request.post(`${API}/checkout/quote`, { data: { itemId: 'intelligence_daily' } })).status()).toBe(401);

  await registerAndVerify(page, newPerson('pricing-api'));
  const auth = { Authorization: `Bearer ${await accessToken(page)}` };
  const quote = (itemId: string) => page.request.post(`${API}/checkout/quote`, { headers: auth, data: { itemId } });

  const legacy = await quote('sentinel_1m');
  expect(legacy.status()).toBe(400);
  expect((await legacy.json()).code).toBe('item_not_sold');

  const addon = await quote('autonomous_paper_daily');
  expect(addon.status()).toBe(409);
  expect((await addon.json()).code).toBe('addon_not_on_sale');

  // An Intelligence pass passes the sale gate; this new customer has no billing address yet.
  const intel = await quote('intelligence_daily');
  expect(intel.status()).toBe(400);
  expect((await intel.json()).code).toBe('billing_address_required');
});

test('the landing page sells StartOva Intelligence in rupees and no longer names Sentinel', async ({ page }) => {
  await page.goto('/');
  const header = page.locator('header').first();
  await expect(header.getByRole('link', { name: 'Intelligence', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#startova-intelligence')).toContainText('StartOva Intelligence shows how the market is structured');
  const pricing = page.locator('#pricing');
  await expect(pricing).toContainText('StartOva Intelligence');
  await expect(pricing).toContainText('₹79');
  await expect(pricing).toContainText('GST');
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(/Sentinel/);
});

test('a customer without the plan sees all eight passes, and the add-on is not on sale', async ({ page }) => {
  test.setTimeout(180_000);
  await registerAndVerify(page, newPerson('pricing-ui'));
  await page.goto('/intelligence');
  await passDisciplineGate(page);
  const link = page.getByRole('link', { name: 'See StartOva Intelligence plans' });
  await expect(link).toBeVisible({ timeout: 30_000 });
  await link.click();
  await expect(page).toHaveURL(/\/intelligence\/plans/);
  await expect(page.getByTestId('intelligence-plans')).toBeVisible({ timeout: 30_000 });

  for (const [id, term, , price] of [...INTEL, ...ADDON]) {
    const card = page.getByTestId(`pass-${id}`);
    await expect(card).toContainText(term);
    await expect(card.getByTestId('pass-price')).toContainText(rupees(price));
    await expect(card).toContainText('+ GST');
  }
  await expect(page.getByTestId('pass-intelligence_daily')).toContainText('24 hours');
  await expect(page.getByTestId('pass-intelligence_half_yearly')).toContainText('168 days');
  await expect(page.getByTestId('addon-state')).toContainText('Not on sale yet');
  for (const [id] of ADDON) await expect(page.getByTestId(`pass-${id}`).getByRole('button')).toBeDisabled();
  // The whole page, sidebar and top bar included.
  expect(await page.locator('body').innerText()).not.toMatch(/Sentinel/);
});
