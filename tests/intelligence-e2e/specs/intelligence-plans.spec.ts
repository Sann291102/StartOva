import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, grantPlan, newPerson, registerAndVerify } from './helpers';

/**
 * Basic, Gold and Premium on a stack started with INTELLIGENCE_PLANS_ON_SALE=basic,gold.
 * No stubbed API. With the setting empty there is nothing to see here, and
 * `intelligence-pricing.spec.ts` covers what is sold then.
 */
type Plan = { key: string; state: string };
const SLOW = { timeout: 30_000 };
const CLOSED = ['/workstation/agents', '/workstation/decisions', '/workstation/activity', '/workstation/core', '/institutional/overview'];

test.beforeEach(async ({ request }) => {
  const { intelligencePlans } = (await (await request.get(`${API}/payments/catalog`)).json()) as { intelligencePlans: Plan[] };
  test.skip(intelligencePlans.length === 0, 'needs INTELLIGENCE_PLANS_ON_SALE=basic,gold');
});

async function person(page: Page, tag: string, plan?: string) {
  await registerAndVerify(page, newPerson(tag));
  const token = await accessToken(page), headers = { Authorization: `Bearer ${token}` };
  if (plan) await grantPlan(page.request, token, plan);
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } })).status()).toBe(200);
  return headers;
}
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('the server sells Basic and Gold, and refuses Premium, Learning alone and the old passes', async ({ page }) => {
  const headers = await person(page, 'plans-api');
  const catalog = (await (await page.request.get(`${API}/payments/catalog`)).json()) as { items: Array<{ id: string; amountMinor: number; days: number }>; intelligencePlans: Plan[] };
  expect(catalog.items.map((i) => [i.id, i.amountMinor, i.days])).toEqual([['intelligence_basic_28d', 70_000, 28], ['intelligence_gold_28d', 137_200, 28]]);
  expect(catalog.intelligencePlans.map((p) => [p.key, p.state])).toEqual([['basic', 'on_sale'], ['gold', 'on_sale'], ['premium', 'coming']]);
  const code = async (itemId: string) => (await (await page.request.post(`${API}/checkout/quote`, { headers, data: { itemId } })).json()).code;
  for (const id of ['intelligence_premium_28d', 'learning_monthly', 'intelligence_daily', 'intelligence_half_yearly']) expect(await code(id), id).toBe('item_not_sold');
  for (const id of ['intelligence_basic_28d', 'intelligence_gold_28d']) expect(await code(id), id).toBe('billing_address_required');
});

test('somebody without a plan sees the three plans, also on a phone', async ({ page }) => {
  await page.goto('/');
  const pricing = page.locator('#pricing');
  for (const words of ['₹25 a day', '₹1,372 + GST for 28 days', '₹99 a day', 'Coming, not on sale yet']) await expect(pricing).toContainText(words, SLOW);
  await expect(pricing).not.toContainText('₹79');
  await person(page, 'plans-none');
  for (const size of [{ width: 1536, height: 864 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(size);
    for (const path of ['/intelligence', '/intelligence/plans']) {
      await page.goto(path);
      for (const [key, total] of [['basic', '₹700 + GST for 28 days, paid once'], ['gold', '₹1,372 + GST for 28 days, paid once'], ['premium', '₹2,772 + GST for 28 days, paid once']]) await expect(page.getByTestId(`plan-${key}`)).toContainText(total!, SLOW);
      await expect(page.getByTestId('plan-premium').getByRole('button', { name: 'Coming' })).toBeDisabled();
      await expect(page.locator('[data-testid^="pass-"]')).toHaveCount(0);
      await noSideways(page);
      await page.getByTestId('intelligence-plan-cards').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/pictures/plans-${path === '/intelligence' ? 'offer' : 'page'}-${size.width}.png` });
    }
  }
});

test('Basic opens Intelligence without the agents', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  const headers = await person(page, 'plans-basic', 'intelligence_basic');
  for (const path of CLOSED) {
    const refused = await page.request.get(`${API}${path}`, { headers });
    expect(refused.status(), path).toBe(403);
    expect((await refused.json()).reason, path).toBe('gold_required');
  }
  for (const path of ['/workstation/stage', '/workstation/pipeline', '/workstation/motion', '/workstation/market']) expect((await page.request.get(`${API}${path}`, { headers })).status(), path).toBe(200);

  await page.goto('/intelligence');
  await expect(page.getByTestId('intel-screen')).toBeVisible(SLOW);
  for (const view of ['agents', 'institutional']) {
    await page.goto(`/intelligence?view=${view}`);
    await expect(page.getByTestId('intel-agents-locked')).toContainText('The agents are part of Gold', SLOW);
    await expect(page.getByTestId('intel-agents-view')).toHaveCount(0);
  }
  await page.screenshot({ path: 'test-results/pictures/plans-basic-locked.png' });
  expect(asked.filter((p) => CLOSED.some((c) => p.endsWith(c)))).toEqual([]);

  await page.getByTestId('intel-agents-locked').getByRole('link', { name: 'See the plans' }).click();
  await expect(page.getByTestId('plan-gold')).toContainText('Your Basic days wait and continue after Gold.', SLOW);
  await expect(page.getByTestId('plan-gold').getByRole('button')).toBeDisabled(); // no payments on this stack
  // Learning is part of Basic.
  const lessons = (await (await page.request.get(`${API}/entitlements/me`, { headers })).json()) as { capabilities: string[] };
  expect(lessons.capabilities).toContain('sentinel');
  expect(lessons.capabilities).not.toContain('intelligence_agents');
});

for (const plan of ['intelligence_gold', 'intelligence', 'sentinel_pro']) {
  test(`${plan} opens the agents`, async ({ page }) => {
    const headers = await person(page, `plans-${plan.replace('_', '-')}`, plan);
    for (const path of CLOSED) expect((await page.request.get(`${API}${path}`, { headers })).status(), path).toBe(200);
    await page.goto('/intelligence?view=agents');
    await expect(page.getByTestId('intel-agents-view')).toBeVisible(SLOW);
    await expect(page.getByTestId('intel-agents-locked')).toHaveCount(0);
  });
}
