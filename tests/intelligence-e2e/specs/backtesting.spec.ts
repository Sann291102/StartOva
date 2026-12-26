import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * The Backtesting screen on a RUNNING isolated stack with stored TEST DATA candles and the analysis service: a real run
 * through the server's queue, the replay and the simulator. Without stored candles or without the service it is skipped.
 */
const PICTURES = process.env.E2E_PICTURES;
const headers = (token: string) => ({ Authorization: `Bearer ${token}` });

test('a rule is tested on daily candles, its result is read, and two tests stand side by side', async ({ page }) => {
  test.setTimeout(240_000);
  await registerAndVerify(page, newPerson('backtest'));
  const auth = { headers: headers(await accessToken(page)) };
  const choices = await page.request.get(`${API}/backtests/choices`, auth);
  test.skip(choices.status() === 503, 'The analysis service is not running on this stack');
  const { strategies, names } = (await choices.json()) as { strategies: Array<{ id: string; name: string }>; names: Array<{ symbol: string; day: { bars: number } | null }> };
  test.skip(!names.some((n) => n.symbol === 'TEST001' && n.day), 'No daily candles are stored on this stack (DAILY_HISTORY)');
  // StartOva's own paper agents keep their rules to themselves.
  expect(strategies.filter((s) => /^agent-/.test(s.id))).toEqual([]);

  await page.goto('/backtesting');
  await expect(page.getByRole('heading', { name: 'Backtesting', level: 1 })).toBeVisible();
  await expect(page.getByText('No test yet.')).toBeVisible();
  const rule = page.getByRole('complementary', { name: 'The rule' });
  await rule.getByLabel('Stock or index').fill('NOSUCHNAME');
  await expect(rule.getByText('No candles are stored for this name.')).toBeVisible();
  await expect(rule.getByRole('button', { name: 'Run the test' })).toBeDisabled();
  await rule.getByLabel('Stock or index').fill('TEST001');
  // Rules that need the hours of a day are not offered on daily candles.
  await expect(rule.getByLabel('Strategy').locator('option')).not.toContainText(['Opening Range Breakout Retest']);
  await rule.getByLabel('Strategy').selectOption({ label: 'Liquidity Sweep' });
  await rule.getByLabel('Risk per trade, %').fill('9');
  await expect(rule.getByText('From 0.1 to 5 percent.')).toBeVisible();
  await rule.getByLabel('Risk per trade, %').fill('1');
  await rule.getByRole('button', { name: 'Run the test' }).click();

  const figures = page.getByTestId('backtest-figures');
  await expect(figures).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('backtest-about')).toContainText('Liquidity Sweep, TEST001, daily candles');
  await expect(rule.getByText('1 of 5 tests used today.')).toBeVisible();

  // The screen says what the server stored, and the sum of the trades is the result.
  const id = new URL(page.url()).searchParams.get('run')!;
  const run = (await (await page.request.get(`${API}/backtests/${id}`, auth)).json()) as { totalTrades: number; totalPnl: string; initialCapital: string };
  const trades = (await (await page.request.get(`${API}/backtests/${id}/trades`, auth)).json()) as { rows: Array<{ netPnl: string; entryTime: string; exitTime: string }> };
  expect(run.totalTrades).toBeGreaterThan(0);
  await expect(figures.locator('dd').first()).toHaveText(String(run.totalTrades));
  expect(trades.rows.reduce((s, t) => s + Number(t.netPnl), 0)).toBeCloseTo(Number(run.totalPnl), 0);
  for (const t of trades.rows) expect(Date.parse(t.exitTime)).toBeGreaterThan(Date.parse(t.entryTime));
  await expect(page.getByRole('table', { name: 'Simulated trades' }).getByRole('row')).toHaveCount(run.totalTrades + 1);
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/backtesting.png`, fullPage: true });

  // The same without charges can only be better, and the page says that a real one would be worse.
  await rule.getByLabel('Include charges').uncheck();
  await rule.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.getByText('Without charges, so a real result would be lower.')).toBeVisible({ timeout: 60_000 });
  const mine = page.getByRole('table', { name: 'Your tests' });
  await expect(mine.getByRole('row')).toHaveCount(3);
  // Only a finished test can be compared; the list learns of it a moment after the page.
  await expect(mine.getByRole('checkbox')).toHaveCount(2);
  for (const box of await mine.getByRole('checkbox').all()) await box.check();
  await page.getByRole('button', { name: 'Compare 2' }).click();
  const side = page.getByRole('dialog', { name: '2 tests side by side' });
  await expect(side.getByRole('row', { name: /^Result/ })).toBeVisible();
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/backtesting-compare.png` });
  await side.getByRole('button', { name: 'Close' }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/backtesting-phone.png`, fullPage: true });
});

test("a test belongs to who made it, and the day's number holds", async ({ page, browser }) => {
  await registerAndVerify(page, newPerson('btowner'));
  const mine = headers(await accessToken(page));
  const body = { symbol: 'TEST001', timeframe: '1d', startAt: '2026-01-01', endAt: '2026-06-30', strategyId: 'liquidity-sweep', minConfidence: 0 };
  const made = await page.request.post(`${API}/backtests`, { headers: mine, data: body });
  test.skip(made.status() === 400, 'TEST001 is not known on this stack');
  expect(made.status()).toBe(201);
  const { id } = (await made.json()) as { id: string };
  expect((await page.request.post(`${API}/backtests`, { headers: mine, data: { ...body, strategyId: 'agent-trend-momentum' } })).status()).toBe(400);

  const other = await (await browser.newContext()).newPage();
  await registerAndVerify(other, newPerson('btother'));
  const theirs = headers(await accessToken(other));
  for (const path of ['', '/trades', '/equity']) expect((await other.request.get(`${API}/backtests/${id}${path}`, { headers: theirs })).status(), path).toBe(404);
  expect((await other.request.post(`${API}/backtests/${id}/cancel`, { headers: theirs })).status()).toBe(404);
  expect((await other.request.post(`${API}/backtests/compare`, { headers: theirs, data: { ids: [id, id.replace(/^./, 'a')] } })).status()).toBe(404);
  expect((await other.request.get(`${API}/backtests/choices`)).status()).toBe(401);
});
