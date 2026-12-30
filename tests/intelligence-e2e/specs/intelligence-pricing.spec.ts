import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Owner pricing 2026-12-22, end to end on the isolated stack (no stubbed API).
 *
 * StartOva Intelligence: Daily ₹79, Monthly ₹2,212, Quarterly ₹5,796,
 * Half-Yearly ₹9,912. 24 hours / 28 / 84 / 168 days, GST extra.
 *
 * Owner decision 2026-12-30: there is no paper-trading add-on. Agent paper
 * trading comes with Intelligence, and the pages say so only while the API's
 * PAPER_AUTOPILOT switch is on; this journey runs with the switch either way.
 * No payment is taken: Stripe is not configured on this stack, and every
 * refusal tested here happens before any address or Stripe call.
 */

const INTEL = [
  ['intelligence_daily', 'Daily', 1, 79],
  ['intelligence_monthly', 'Monthly', 28, 2212],
  ['intelligence_quarterly', 'Quarterly', 84, 5796],
  ['intelligence_half_yearly', 'Half-Yearly', 168, 9912],
] as const;
const ADDON = ['autonomous_paper_daily', 'autonomous_paper_monthly', 'autonomous_paper_quarterly', 'autonomous_paper_half_yearly'] as const;
const INCLUDED = /Agent paper trading/;

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

test.describe.configure({ mode: 'serial' });

test('the API serves the approved prices, sells only what is on sale, and refuses the rest', async ({ page }) => {
  const pricing = await (await page.request.get(`${API}/pricing`)).json();
  expect(pricing.intelligence.passes.map((p: { id: string; term: string; days: number; priceInr: number }) => [p.id, p.term, p.days, p.priceInr])).toEqual(INTEL);
  expect(JSON.stringify(pricing)).not.toMatch(/autonomous/i);

  const catalog = await (await page.request.get(`${API}/payments/catalog`)).json();
  const ids = catalog.items.map((i: { id: string }) => i.id);
  for (const [id, , days, price] of INTEL) {
    const item = catalog.items.find((i: { id: string }) => i.id === id);
    expect(item, id).toBeTruthy();
    expect(item.currency).toBe('INR');
    expect(item.amountMinor).toBe(price * 100);
    expect(item.days).toBe(days);
    expect(item.kind).toBe('one_time');
  }
  for (const legacy of ['sentinel_1m', 'sentinel_3m', 'sentinel_6m', 'sentinel_trial_7d', ...ADDON]) expect(ids).not.toContain(legacy);
  expect(catalog.trial).toBeNull();
  expect(typeof catalog.agentPaperTradingOpen).toBe('boolean');

  // Signed out: 401 before anything else.
  expect((await page.request.post(`${API}/checkout/quote`, { data: { itemId: 'intelligence_daily' } })).status()).toBe(401);

  await registerAndVerify(page, newPerson('pricing-api'));
  const auth = { Authorization: `Bearer ${await accessToken(page)}` };
  const quote = (itemId: string) => page.request.post(`${API}/checkout/quote`, { headers: auth, data: { itemId } });

  for (const id of ['sentinel_1m', ...ADDON]) {
    const refused = await quote(id);
    expect(refused.status(), id).toBe(400);
    expect((await refused.json()).code, id).toBe('item_not_sold');
  }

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
  const { agentPaperTradingOpen } = await (await page.request.get(`${API}/payments/catalog`)).json();
  if (agentPaperTradingOpen) await expect(pricing).toContainText(INCLUDED);
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(/Sentinel|add-on/);
  if (!agentPaperTradingOpen) expect(text).not.toMatch(INCLUDED);
});

test('a customer without the plan is shown what it is before it is sold', async ({ page }) => {
  test.setTimeout(180_000);
  await registerAndVerify(page, newPerson('offer'));
  await page.goto('/intelligence');
  await passDisciplineGate(page);
  const offer = page.getByTestId('intel-locked');
  await expect(offer).toHaveAttribute('data-reason', 'no_sentinel', { timeout: 30_000 });
  // Nothing of the workstation itself, only pictures that say they are samples.
  await expect(page.getByTestId('intel-screen')).toHaveCount(0);

  // The order block: each step says what the app would say.
  for (const [key, state] of [['rests', 'No setup now'], ['leaves', 'Waiting for retest'], ['returns', 'Retest in progress'], ['holds', 'Watching'], ['breaks', 'Invalidated']] as const) {
    await offer.locator(`[data-testid="offer-block-step"][data-key="${key}"]`).click();
    await expect(page.getByTestId('offer-block-words')).toContainText(state);
  }

  // The footprint is promised exactly where this server has one.
  const auth = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.get(`${API}/footprint/offered`)).status()).toBe(401);
  const { offered } = await (await page.request.get(`${API}/footprint/offered`, { headers: auth })).json();
  await expect(page.getByTestId('offer-footprint')).toHaveCount(offered ? 1 : 0);
  await expect(offer.getByRole('heading', { level: 1 })).toContainText(offered ? 'Five live screens' : 'Four live screens');
  await expect(offer.getByRole('navigation', { name: 'The screens' }).getByRole('link')).toHaveCount(offered ? 5 : 4);
  if (offered) {
    const outlined = () => page.getByTestId('offer-footprint').locator('[data-imbalance]').count();
    const usual = await outlined();
    await page.getByTestId('offer-footprint').getByRole('button', { name: '2x' }).click();
    expect(await outlined()).toBeGreaterThan(usual);
  }

  // The prices are those of the list, and nothing can be bought where payments are off.
  for (const [id, term, , price] of INTEL) {
    const card = offer.getByTestId(`pass-${id}`);
    await expect(card).toContainText(term);
    await expect(card.getByTestId('pass-price')).toContainText(rupees(price));
    await expect(card.getByRole('button')).toBeDisabled();
  }
  await expect(offer).not.toContainText('existing subscribers');
  await expect(offer).not.toContainText('add-on');
  const { agentPaperTradingOpen } = await (await page.request.get(`${API}/payments/catalog`)).json();
  await expect(offer.getByText(INCLUDED)).toHaveCount(agentPaperTradingOpen ? 1 : 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('the plans page has the four Intelligence passes and nothing else to buy', async ({ page }) => {
  test.setTimeout(180_000);
  await registerAndVerify(page, newPerson('pricing-ui'));
  await page.goto('/intelligence');
  await passDisciplineGate(page);
  const link = page.getByRole('link', { name: 'All plans' });
  await expect(link).toBeVisible({ timeout: 30_000 });
  await link.click();
  await expect(page).toHaveURL(/\/intelligence\/plans/);
  await expect(page.getByTestId('intelligence-plans')).toBeVisible({ timeout: 30_000 });

  for (const [id, term, , price] of INTEL) {
    const card = page.getByTestId(`pass-${id}`);
    await expect(card).toContainText(term);
    await expect(card.getByTestId('pass-price')).toContainText(rupees(price));
    await expect(card).toContainText('+ GST');
  }
  await expect(page.getByTestId('pass-intelligence_daily')).toContainText('24 hours');
  await expect(page.getByTestId('pass-intelligence_half_yearly')).toContainText('168 days');
  await expect(page.locator('[data-testid="intelligence-plans"] [data-testid^="pass-"]').filter({ hasText: 'GST' })).toHaveCount(4);
  const { agentPaperTradingOpen } = await (await page.request.get(`${API}/payments/catalog`)).json();
  await expect(page.getByTestId('agent-paper-included')).toHaveCount(agentPaperTradingOpen ? 1 : 0);
  // The whole page, sidebar and top bar included.
  expect(await page.locator('body').innerText()).not.toMatch(/Sentinel|add-on/);
});
