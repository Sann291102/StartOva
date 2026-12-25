import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * What the stored daily candles give the screens, on a RUNNING isolated stack that has collected them (DAILY_HISTORY=on,
 * TEST DATA). A stack without them is skipped here; that its pages say so is checked in markets-research.
 */
const PICTURES = process.env.E2E_PICTURES;
interface Daily { day: string | null; names: Record<string, { before: Record<string, number | null>; high52: number | null; sma50: number | null; rsi14: number | null; line: number[] }> }

test('Home, Performance and Scans show the figures of the stored days, and the same ones the server has', async ({ page }) => {
  test.setTimeout(180_000);
  await registerAndVerify(page, newPerson('daily'));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.get(`${API}/markets/daily`)).status()).toBe(401);
  const daily = (await (await page.request.get(`${API}/markets/daily`, { headers })).json()) as Daily;
  test.skip(Object.keys(daily.names).length < 150, 'The daily candles are not collected on this stack (DAILY_HISTORY)');

  // Somebody who has traded: the Home of the first day has none of this.
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } })).status()).toBe(200);
  expect((await page.request.post(`${API}/sim/orders`, { headers, data: { symbol: 'TESTONE', side: 'BUY', type: 'MARKET', productType: 'CNC', quantity: 1 } })).status()).toBe(201);
  await page.goto('/dashboard');
  await passDisciplineGate(page);
  const averages = page.getByRole('group', { name: 'Above and below, 50-day average' });
  await expect(averages).toContainText(/\d+\.\d% \(\d+\)/, { timeout: 30_000 });
  await expect(page.getByRole('group', { name: 'New high and new low, 52 weeks' })).toBeVisible();
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/home.png`, fullPage: true });

  await page.goto('/markets/performance');
  for (const title of ['1 day', '1 week', '1 month']) await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  const table = page.getByRole('table', { name: 'Sectors by period' });
  await expect(table.getByRole('columnheader', { name: 'Year' })).toBeVisible();
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/performance.png`, fullPage: true });
  await page.getByRole('radio', { name: 'Table' }).or(page.getByRole('button', { name: 'Table' })).first().click();
  await expect(page.getByRole('heading', { name: '1 week', exact: true })).toHaveCount(0);

  await page.goto('/markets/scans');
  await page.getByLabel('Ready scans').selectOption({ label: 'Above both averages' });
  await expect(page.getByRole('status').filter({ hasText: /^\d+ of \d+ match$/ })).toBeVisible();
  const found = (await (await page.request.post(`${API}/markets/scan`, { headers, data: { average50: 'above', average200: 'above' } })).json()) as { rows: Array<{ symbol: string; price: number; vs50Pct: number }> };
  expect(found.rows.length).toBeGreaterThan(0);
  for (const r of found.rows.slice(0, 20)) {
    expect(r.price, r.symbol).toBeGreaterThan(daily.names[r.symbol]!.sma50!);
    expect(r.vs50Pct).toBeCloseTo(((r.price - daily.names[r.symbol]!.sma50!) / daily.names[r.symbol]!.sma50!) * 100, 6);
  }
  await page.goto('/markets/scans?rsi=50:');
  const line = page.getByRole('img', { name: /the last 30 closes/ }).first();
  await expect(line).toBeVisible();
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/scans.png`, fullPage: true });
  await page.getByRole('radio', { name: 'Technical' }).or(page.getByRole('button', { name: 'Technical' })).first().click();
  await expect(page.getByRole('columnheader', { name: 'From 200-day average' })).toBeVisible();
  // What the server refuses, it refuses in words.
  for (const data of [{ rsiMin: 101 }, { average50: 'near' }, { volumeTimesMin: 'x' }]) expect((await page.request.post(`${API}/markets/scan`, { headers, data })).status()).toBe(400);
});
