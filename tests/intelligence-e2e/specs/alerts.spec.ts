import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Messages and price alerts against a RUNNING isolated stack whose prices are
 * TEST DATA (TESTONE stays at 100). That an alert is sent once when a price moves is
 * proven with a real database in `alerts.db.spec.ts`; the prices of this stack stand.
 */
test.skip(process.env.E2E_FEED_STATE !== 'up' || !process.env.E2E_BRIDGE_URL, 'needs the TEST DATA feed');
test.use({ actionTimeout: 15_000 });

async function person(page: Page, tag: string) {
  await registerAndVerify(page, newPerson(tag));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } })).status()).toBe(200);
  return headers;
}

test('a price alert: from Trade, typed by me, changed, paused, deleted, and nobody else sees it', async ({ page }) => {
  const headers = await person(page, 'alertmake');
  await page.goto('/trade?symbol=TESTONE');
  await page.getByRole('link', { name: 'Set alert' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Alerts' })).toBeVisible();
  const form = page.getByRole('region', { name: 'New alert' });
  await expect(form.getByLabel('Stock or index')).toHaveValue('TESTONE');
  await expect(form.getByText('Now 100.00')).toBeVisible();
  // No value is suggested.
  await expect(form.getByLabel('Price', { exact: true })).toHaveValue('');
  await expect(form.getByRole('button', { name: 'Create alert' })).toBeDisabled();
  await form.getByLabel('Price', { exact: true }).fill('95');
  await form.getByRole('button', { name: 'Create alert' }).click();
  await expect(form.getByRole('alert')).toContainText('is there already, at 100.00');
  await form.getByLabel('Price', { exact: true }).fill('110.5');
  await form.getByRole('button', { name: 'Create alert' }).dblclick();
  await expect(form.getByText('The alert on TESTONE is on.')).toBeVisible();
  const table = page.getByRole('table', { name: 'My alerts' });
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table).toContainText('Price goes above 110.50');
  await expect(page.getByText('1 of 5 used')).toBeVisible();

  const edit = () => table.getByRole('button', { name: 'Edit the alert on TESTONE' }).click();
  const change = page.getByRole('region', { name: 'Change the alert on TESTONE' });
  await edit();
  await change.getByLabel('Tell me when').selectOption('BELOW');
  await change.getByLabel('Price', { exact: true }).fill('90');
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(table).toContainText('Price goes below 90.00');
  await edit();
  await change.getByRole('button', { name: 'Pause' }).click();
  await expect(table).toContainText('Paused');

  const { alerts } = (await (await page.request.get(`${API}/alerts`, { headers })).json()) as { alerts: Array<{ id: string }> };
  const context = await page.context().browser()!.newContext();
  const other = await context.newPage();
  const theirs = await person(other, 'alertother');
  expect(await (await other.request.get(`${API}/alerts`, { headers: theirs })).json()).toMatchObject({ alerts: [], used: 0, limit: 5 });
  expect((await other.request.patch(`${API}/alerts/${alerts[0]!.id}`, { headers: theirs, data: { paused: false } })).status()).toBe(404);
  expect((await other.request.delete(`${API}/alerts/${alerts[0]!.id}`, { headers: theirs })).status()).toBe(404);
  await context.close();
  expect((await page.request.get(`${API}/alerts`)).status()).toBe(401);
  for (const data of [{ symbol: 'TESTONE', kind: 'ABOVE', value: -1 }, { symbol: 'TESTONE', kind: 'BUY', value: 200 }, { symbol: '<b>', kind: 'ABOVE', value: 200 }]) expect((await page.request.post(`${API}/alerts`, { headers, data })).status()).toBe(400);

  await edit();
  await change.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('None yet.')).toBeVisible();
});

test('messages: one arrives while the page is open, is read, filtered, removed, and stays away', async ({ page }) => {
  const headers = await person(page, 'messages');
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Alerts' })).toHaveCount(1);
  expect((await page.request.post(`${API}/sim/orders`, { headers, data: { symbol: 'TESTONE', side: 'BUY', type: 'MARKET', productType: 'CNC', quantity: 3 } })).status()).toBe(201);
  const today = page.getByRole('region', { name: 'Today' });
  const row = today.getByRole('listitem').filter({ hasText: 'TESTONE' }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText('Trading');
  await row.getByRole('button', { name: /^Mark .* read$/ }).click();
  await expect(row.getByRole('button', { name: /^Remove/ })).toBeVisible();

  const kinds = page.getByRole('group', { name: 'Category' });
  await kinds.getByRole('button', { name: 'Billing' }).click();
  await expect(page.getByText('No messages of this kind.')).toBeVisible();
  await kinds.getByRole('button', { name: 'Trading' }).click();
  await expect(row).toBeVisible();
  const before = await today.getByRole('listitem').count();
  await row.getByRole('button', { name: /^Remove/ }).click();
  await expect(today.getByRole('listitem')).toHaveCount(before - 1);
  await page.reload();
  await expect(kinds).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'TESTONE' })).toHaveCount(before - 1);

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/notifications', '/notifications?view=alerts', '/community']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
});
