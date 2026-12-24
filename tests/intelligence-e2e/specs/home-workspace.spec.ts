import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Home (boards "Main", "Home-First-Day" and "Phone-Home"), against the running
 * stack with its feed up, nothing stubbed:
 *   - a new person is welcomed and shown where to begin; after the first stock on
 *     a list they get the full Home;
 *   - every figure equals what the stack's own bridge sends at that moment;
 *   - the chart follows the index chosen above it.
 *
 * It compares the screen with whatever the feed sends: real prices from the
 * bridge, or the made-up ones of `test-feed.mjs` in the nightly run.
 */
const BRIDGE = process.env.E2E_BRIDGE_URL || 'http://127.0.0.1:4610';
type Quote = { instrumentId: string; symbol: string; ltp: number | null; changePct: number | null };
type Snapshot = { indices: Quote[]; stocks: Quote[]; sectors?: Quote[] };
const fmtIn = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const move = (n: number) => `${n > 0 ? '▲ +' : n < 0 ? '▼ −' : ''}${Math.abs(n).toFixed(2)}%`;

test('Home welcomes a new person, then shows the market as the bridge sends it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await registerAndVerify(page, newPerson('home'));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 240, maxTrades: 10, maxLoss: 10_000 } })).status()).toBe(200);

  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome, E2E. Your paper account is ready.', { timeout: 30_000 });
  await expect(page.getByText('You have ₹10,00,000 of practice money.')).toBeVisible();
  await page.getByRole('link', { name: 'Make a list' }).click();
  await expect(page).toHaveURL(/\/markets\/watchlists/);

  const { lists } = (await (await page.request.get(`${API}/watchlists`, { headers })).json()) as { lists: Array<{ id: string }> };
  const snap = (await (await page.request.get(`${BRIDGE}/quotes`)).json()) as Snapshot;
  const mine = snap.stocks.find((s) => s.ltp !== null)!;
  expect((await page.request.post(`${API}/watchlists/${lists[0]!.id}/items`, { headers, data: { items: [{ symbol: mine.symbol }] } })).status()).toBe(201);

  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Good (morning|afternoon|evening), E2E$/, { timeout: 30_000 });
  await expect(page.getByTestId('home-market-state')).toContainText(/Market (open|closed)\. Prices (of|are from) \d{1,2} \w{3,4}, \d{2}:\d{2} IST\./);
  await expect(page.locator('h1')).toHaveCount(1);

  const cards = page.getByRole('region', { name: 'Index overview' });
  for (const symbol of ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY']) {
    const q = snap.indices.find((x) => x.symbol === symbol);
    if (q?.ltp != null) await expect(cards).toContainText(fmtIn(q.ltp));
  }
  await expect(cards.getByRole('img', { name: /^NIFTY 50, the last \d+ trading days/ })).toBeVisible();

  const once = Array.from(new Map(snap.stocks.map((s) => [s.instrumentId || s.symbol, s])).values());
  const moves = once.map((s) => s.changePct).filter((v): v is number => typeof v === 'number');
  await expect(page.getByTestId('home-breadth')).toContainText(`${moves.filter((v) => v > 0).length} up`);
  await expect(page.getByTestId('home-breadth')).toContainText(`${moves.filter((v) => v < 0).length} down`);
  const best = [...once].filter((s) => (s.changePct ?? 0) > 0).sort((a, b) => b.changePct! - a.changePct!)[0];
  if (best) {
    const row = page.getByRole('table', { name: /rose most/ }).getByRole('row').nth(1);
    await expect(row).toContainText(best.symbol);
    await expect(row).toContainText(move(best.changePct!));
  }
  if (snap.sectors?.length) {
    const top = Math.max(...snap.sectors.map((s) => s.changePct ?? -Infinity));
    await expect(page.getByRole('list', { name: 'Sectors, best first' }).getByRole('listitem').first()).toContainText(move(top));
  }
  await expect(page.getByRole('list', { name: 'My watchlist' })).toContainText(mine.symbol);

  // Each card opens the chart of its index.
  for (const [name, symbol] of [['NIFTY 50', 'NIFTY'], ['Bank Nifty', 'BANKNIFTY'], ['Sensex', 'SENSEX'], ['Fin Nifty', 'FINNIFTY']]) {
    await cards.getByRole('link', { name: new RegExp(`^${name}`) }).click();
    await expect(page).toHaveURL(new RegExp(`/trade\\?symbol=${symbol}$`), { timeout: 60_000 });
    await expect(page.getByTestId('trade-chart')).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(cards).toBeVisible({ timeout: 30_000 });
  }
  await page.getByRole('group', { name: 'Index', exact: true }).getByRole('button', { name: 'Bank Nifty' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Bank Nifty' })).toBeVisible();
  await page.getByRole('button', { name: '1W', exact: true }).click();
  await expect(page.locator('[data-chart-frame] canvas').first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Larger' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Larger' })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Market (open|closed)$/);
  await expect(page.getByRole('heading', { name: 'My paper account' })).toBeVisible();
  await expect(page.getByText('₹10,00,000')).toBeVisible();
});
