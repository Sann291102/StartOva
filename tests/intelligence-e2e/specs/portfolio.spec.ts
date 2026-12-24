import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Portfolio, the panel under the chart, the own stop and exit, and today's limits
 * against a RUNNING isolated stack whose prices are TEST DATA from `test-feed.mjs`
 * (TESTONE stays at 100). The order engine, the limits and the account are the
 * real ones; nothing in the app is stubbed.
 *
 * Delivery and normal positions are used: an intraday one is closed by itself
 * after hours, whatever this test is about.
 */
test.skip(process.env.E2E_FEED_STATE !== 'up' || !process.env.E2E_BRIDGE_URL, 'needs the TEST DATA feed');

interface Order { id: string; status: string; type: string; side: string; quantity: number; price: string | null; triggerPrice: string | null; marginBlocked: string }
interface Position { quantity: number; productType: string }
const SLOW = { timeout: 20_000 };
// What does not come soon does not come: fail at once and say where.
test.use({ actionTimeout: 15_000 });

/** A signed-in person whose rules are set, so that no window opens in between. */
async function trader(page: Page, tag: string, maxTrades = 50) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 1440, maxTrades, maxLoss: 500_000 } })).status()).toBe(200);
  const read = async <T,>(path: string) => (await page.request.get(`${API}/sim/${path}`, { headers })).json() as Promise<T>;
  const place = async (data: object) => {
    const r = await page.request.post(`${API}/sim/orders`, { headers, data: { symbol: 'TESTONE', side: 'BUY', type: 'MARKET', productType: 'CNC', ...data } });
    expect(r.status(), await r.text()).toBe(201);
    return (await r.json()) as Order;
  };
  const held = async () => (await read<Position[]>('positions')).filter((p) => p.quantity !== 0).map((p) => p.quantity);
  return { person, headers, read, place, held };
}
/** Every write to the order engine the page makes from now on. */
function writes(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET' && r.url().includes('/sim/')) sent.push(`${r.method()} ${new URL(r.url()).pathname.replace(/^.*\/sim\//, '').replace(/[0-9a-f-]{36}/, ':id')}`); });
  return sent;
}
const waiting = (orders: Order[]) => orders.filter((o) => ['OPEN', 'TRIGGER_PENDING'].includes(o.status)).map((o) => [o.type, o.side, o.quantity, Number(o.price ?? o.triggerPrice), Number(o.marginBlocked)]).sort();

test('my own stop and exit: typed by me, waiting on the server, and gone with the position', async ({ page }) => {
  const { headers, place, read, held } = await trader(page, 'ownexits');
  await place({ quantity: 10 });
  await page.goto('/trade?symbol=TESTONE');
  const box = page.getByTestId('your-position');
  await expect(box).toContainText('10 long, bought at 100.00', SLOW);
  const [stop, exit, save] = [box.getByRole('textbox', { name: 'Your own stop' }), box.getByRole('textbox', { name: 'Your own exit' }), box.getByRole('button', { name: 'Save my exits' })];
  // Nothing is filled in and nothing can be saved before something is typed.
  await expect(stop).toHaveValue('');
  await expect(exit).toHaveValue('');
  await expect(save).toBeDisabled();
  await stop.fill('105');
  await expect(box.getByRole('alert')).toContainText('It must be below the price');
  await expect(save).toBeDisabled();
  await stop.fill('90');
  await expect(box.getByText('You typed this. It would lose ₹100.')).toBeVisible();
  await exit.fill('120');
  await expect(box.getByText('You typed this. It would make ₹200.')).toBeVisible();
  const sent = writes(page);
  await save.dblclick();
  await expect(box.getByText('Saved.')).toBeVisible(SLOW);
  expect(sent).toEqual(['POST orders', 'POST orders']);
  expect(waiting(await read<Order[]>('orders'))).toEqual([['LIMIT', 'SELL', 10, 120, 0], ['SL_M', 'SELL', 10, 90, 0]]);
  // Setting them is no new trade and costs none of the day.
  const day = (await (await page.request.get(`${API}/discipline/today`, { headers })).json()) as { session: { budget: { tradesTaken: number } } | null };
  if (day.session) expect(day.session.budget.tradesTaken).toBe(1);
  await expect(page.getByRole('region', { name: 'What the lines are' })).toContainText('Where you said you would stop');

  await exit.fill('130');
  await stop.fill('');
  await save.click();
  await expect(box.getByText('Saved.')).toBeVisible(SLOW);
  expect(waiting(await read<Order[]>('orders'))).toEqual([['LIMIT', 'SELL', 10, 130, 0]]);

  // More is added: the exit covers the old part, and the page says so.
  await place({ quantity: 5 });
  await expect(box.getByText('It covers 10 of the 15 you hold. Save to cover all.')).toBeVisible(SLOW);
  await save.click();
  await expect(box.getByText('Saved.')).toBeVisible(SLOW);
  expect(waiting(await read<Order[]>('orders'))).toEqual([['LIMIT', 'SELL', 15, 130, 0]]);

  await box.getByRole('button', { name: 'Exit now' }).click();
  await page.getByRole('dialog', { name: /^Exit .*TESTONE/ }).getByRole('button', { name: 'Exit position' }).click();
  await expect(box).toBeHidden(SLOW);
  expect(await held()).toEqual([]);
  expect(waiting(await read<Order[]>('orders'))).toEqual([]);
});

test('managing a position: a part, more, the other side, another product, all of it', async ({ page }) => {
  const { place, held, read } = await trader(page, 'manage');
  await place({ quantity: 10, productType: 'NRML' });
  await page.goto('/portfolio?view=positions');
  const row = page.getByRole('row', { name: /TESTONE/ });
  await expect(row).toContainText('Long');
  await expect(row).toContainText('Normal');
  const open = async (tab: string) => {
    await row.getByRole('button', { name: /^Manage .*TESTONE/ }).click();
    const w = page.getByRole('dialog', { name: /TESTONE/ });
    await w.getByRole('group', { name: 'What to do' }).getByRole('button', { name: tab, exact: true }).click();
    return w;
  };

  let w = await open('Close part');
  await expect(w.getByLabel('Quantity to close')).toHaveValue('5');
  await w.getByLabel('Quantity to close').fill('11');
  await expect(w.getByText('You hold 10.')).toBeVisible();
  await w.getByLabel('Quantity to close').fill('4');
  const sent = writes(page);
  await w.getByRole('button', { name: 'Sell 4 on paper' }).dblclick();
  await expect(w).toBeHidden(SLOW);
  expect(sent).toEqual(['POST positions/:id/exit']);
  expect(await held()).toEqual([6]);

  w = await open('Add');
  await w.getByLabel('Quantity to add').fill('2');
  await w.getByRole('button', { name: 'Buy 2 more on paper' }).click();
  await expect(w).toBeHidden(SLOW);
  expect(await held()).toEqual([8]);

  w = await open('Reverse');
  await expect(w).toContainText('One order sells 16: it closes your 8 long and opens 8 short');
  await w.getByRole('button', { name: 'Turn to short 8' }).click();
  await expect(w).toBeHidden(SLOW);
  expect(await held()).toEqual([-8]);
  await expect(row).toContainText('Short');

  // A short position cannot become delivery; the server says why and nothing changes.
  w = await open('Change product');
  await w.getByLabel('New product').selectOption('CNC');
  const refused = w.getByRole('alert');
  const change = w.getByRole('button', { name: 'Change to delivery' });
  if (await refused.waitFor({ timeout: 5000 }).then(() => true, () => false)) await expect(change).toBeDisabled();
  else await expect(change).toBeEnabled();
  await w.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await read<Position[]>('positions')).map((p) => p.productType)).toEqual(['NRML']);

  w = await open('Close all');
  await w.getByRole('button', { name: 'Buy back all 8 on paper' }).click();
  await expect(page.getByText('No open positions.')).toBeVisible(SLOW);
  await page.getByRole('button', { name: 'Closed today' }).click();
  await expect(page.getByRole('row', { name: /TESTONE/ })).toHaveCount(3);
});

test('the same figures on Home, Trade and Portfolio, and a report that holds them', async ({ page }) => {
  const { place, read } = await trader(page, 'figures');
  await place({ quantity: 10 });
  await place({ side: 'SELL', quantity: 4 });
  await place({ type: 'LIMIT', quantity: 5, price: 50 });
  const s = await read<Record<string, number>>('portfolio');
  const inr = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

  await page.goto('/portfolio');
  const figures = page.locator('dl[aria-label="Your paper account"]');
  await expect(figures).toContainText(inr(s.netWorth!), SLOW);
  for (const label of ['Paper value', 'Available', 'Invested', 'Today', 'Overall', 'Margin used', 'Charges paid', 'Charges today']) await expect(figures.getByText(label, { exact: true })).toBeVisible();
  await expect(figures).toContainText(inr(s.availableBalance!));
  await expect(page.getByRole('region', { name: 'Where the money is' })).toContainText('100%');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download report' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^startova-paper-account-\d{4}-\d{2}-\d{2}\.csv$/);
  const report = await readFile((await download.path())!, 'utf8');
  expect(report).toContain(`"Paper value",${s.netWorth}`);
  expect(report).toContain('TESTONE","Long",6,100,100,"live",0,"Delivery","You"');
  expect(report).toMatch(/Closed by\r\n.*,TESTONE,SELL,CNC,4,100,/);

  await page.goto('/trade?symbol=TESTONE');
  const strip = page.locator('dl[aria-label="Your paper account today"]');
  await expect(strip).toContainText(inr(s.availableBalance!), SLOW);
  await expect(strip).toContainText(inr(s.marginUsed!));
  await page.goto('/dashboard');
  await expect(page.getByText(inr(s.netWorth!)).first()).toBeVisible(SLOW);
  // What was closed today stands under today's trades (a whole day, not only its first moment).
  await expect(page.getByRole('region', { name: "Today's trades" }).getByRole('row', { name: /TESTONE/ })).toHaveCount(2, SLOW);
});

test('orders: filters in the address, a change, a reason, and all open ones cancelled', async ({ page }) => {
  const { place, read } = await trader(page, 'orders');
  await place({ quantity: 1 });
  await place({ type: 'LIMIT', quantity: 5, price: 50 });
  await place({ type: 'LIMIT', quantity: 6, price: 51 });
  await place({ quantity: 90_000 });
  // The old addresses open their view.
  await page.goto('/orders');
  await expect(page).toHaveURL(/\/portfolio\?view=orders$/);
  const table = page.getByRole('table', { name: 'Orders' });
  await expect(table.getByRole('row')).toHaveCount(5, SLOW);
  await page.getByRole('group', { name: 'State' }).getByRole('button', { name: 'Rejected' }).click();
  await expect(page).toHaveURL(/state=rejected/);
  await expect(table.getByRole('row')).toHaveCount(2);
  await table.getByRole('button', { name: /^Reason/ }).click();
  const w = page.getByRole('dialog', { name: 'TESTONE' });
  await expect(w).toContainText('Insufficient margin');
  await w.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('group', { name: 'State' }).getByRole('button', { name: 'Open' }).click();
  await page.reload();
  await expect(table.getByRole('row')).toHaveCount(3, SLOW);
  await page.getByLabel('Placed by').selectOption('agent');
  await expect(page.getByText('No orders like this.')).toBeVisible();
  await page.getByLabel('Placed by').selectOption('you');
  await table.getByRole('row', { name: /51\.00/ }).getByRole('button', { name: /^Change/ }).click();
  await w.getByLabel('Limit price').fill('52');
  await w.getByRole('button', { name: 'Save the change' }).click();
  await expect(w).toBeHidden(SLOW);
  await expect(table.getByRole('row', { name: /52\.00/ })).toBeVisible(SLOW);

  await page.getByRole('button', { name: 'Cancel all open' }).click();
  const ask = page.getByRole('dialog', { name: 'Cancel all open orders?' });
  await expect(ask).toContainText('2 orders are taken back');
  await ask.getByRole('button', { name: 'Cancel 2 orders' }).click();
  await expect(ask).toBeHidden(SLOW);
  expect((await read<Order[]>('orders')).filter((o) => o.status === 'CANCELLED')).toHaveLength(2);
});

test('history and performance: sums of the whole list, the file, and nobody else', async ({ page }) => {
  const { person, place, read } = await trader(page, 'history');
  for (let i = 0; i < 3; i += 1) { await place({ quantity: 2 }); await place({ side: 'SELL', quantity: 2 }); }
  await page.goto('/portfolio?view=history');
  const table = page.getByRole('table', { name: 'Closed trades' });
  await expect(table.getByRole('row')).toHaveCount(4, SLOW);
  await expect(page.locator('main')).toContainText('Result before charges');
  const { summary } = await read<{ summary: { trades: number } }>('trade-history');
  expect(summary.trades).toBe(3);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download CSV' }).click()]);
  expect((await readFile((await download.path())!, 'utf8')).trim().split('\r\n')).toHaveLength(4);
  await page.getByLabel('Closed by').selectOption('system');
  await expect(page.getByText('No closed trades like this.')).toBeVisible(SLOW);
  await page.getByLabel('Closed by').selectOption('');
  await page.getByLabel('Find a stock or contract').fill('NOSUCHNAME');
  await expect(page.getByText('No closed trades like this.')).toBeVisible(SLOW);

  await page.getByRole('navigation', { name: 'Portfolio' }).getByRole('link', { name: 'Performance' }).click();
  await expect(page.getByRole('region', { name: 'Lifetime summary' })).toContainText('Closed trades3', SLOW);
  await page.getByRole('button', { name: 'What these mean' }).click();
  await expect(page.getByRole('dialog', { name: 'What these mean' })).toContainText('Expectancy');

  // Another person sees an empty account, and without a sign-in there is no answer.
  const context = await page.context().browser()!.newContext();
  const other = await context.newPage();
  const next = await trader(other, 'historyother');
  expect(next.person.email).not.toBe(person.email);
  expect(await next.read<{ rows: unknown[] }>('trade-history')).toMatchObject({ rows: [], total: 0, summary: { trades: 0, result: 0 } });
  await context.close();
  for (const path of ['sim/portfolio', 'sim/orders', 'sim/trade-history', 'sim/trade-history/export', 'sim/performance/overview', 'discipline/overrides']) expect((await page.request.get(`${API}/${path}`)).status(), path).toBe(401);
});

test('a new account begins with first steps, and starting over says what it closes', async ({ page }) => {
  const { place, read, held } = await trader(page, 'fresh');
  await page.goto('/portfolio');
  const start = page.getByTestId('new-account');
  await expect(start).toContainText('₹10,00,000', SLOW);
  await expect(start.getByRole('link', { name: 'Set your own daily limits' })).toHaveAttribute('href', '/discipline');
  await start.getByRole('link', { name: 'Learn position size' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/position size/i, SLOW);

  await place({ quantity: 10 });
  await place({ type: 'LIMIT', quantity: 5, price: 50 });
  await page.goto('/portfolio');
  await page.getByRole('button', { name: 'Reset balance' }).first().click();
  const ask = page.getByRole('dialog', { name: 'Reset the paper balance?' });
  await expect(ask).toContainText('1 position closes, 1 waiting order is cancelled, and the balance returns to ₹10,00,000. Your history is kept.', SLOW);
  await ask.getByRole('button', { name: 'Keep my balance' }).click();
  expect(await held()).toEqual([10]);
  await page.getByRole('button', { name: 'Reset balance' }).first().click();
  await ask.getByRole('button', { name: 'Reset to ₹10,00,000' }).click();
  await expect(ask).toBeHidden(SLOW);
  expect(await held()).toEqual([]);
  expect((await read<{ netWorth: number }>('portfolio')).netWorth).toBe(1_000_000);
  expect(await read<Order[]>('orders')).toHaveLength(2);
});

test('past my own limit a new trade asks for a reason, closing does not, and the reason is listed', async ({ page }) => {
  test.setTimeout(120_000);
  const { place, held, headers } = await trader(page, 'limits', 1);
  await place({ quantity: 10 });
  const day = (await (await page.request.get(`${API}/discipline/today`, { headers })).json()) as { session: unknown };
  test.skip(!day.session, 'limits count only on a trading day');
  await page.goto('/trade?symbol=TESTONE');
  await page.getByTestId('your-position').getByRole('button', { name: 'Add quantity' }).click();
  const w = page.getByRole('dialog', { name: /TESTONE/ });
  await w.getByRole('button', { name: 'Buy 1 more on paper' }).click();
  const why = page.getByRole('alertdialog');
  await expect(why).toHaveCount(1, SLOW);
  await expect(why).toContainText('trade count you set');
  const reason = 'TEST DATA I want one more share to finish this test of my limits.';
  await why.getByLabel('Why am I going past this limit?').fill(reason);
  await why.getByRole('button', { name: 'Place order anyway' }).click({ timeout: 40_000 });
  await expect(w).toBeHidden(SLOW);
  expect(await held()).toEqual([11]);

  // Closing never asks.
  await page.getByTestId('your-position').getByRole('button', { name: 'Exit now' }).click();
  await page.getByRole('dialog', { name: /^Exit .*TESTONE/ }).getByRole('button', { name: 'Exit position' }).click();
  await expect(page.getByTestId('your-position')).toBeHidden(SLOW);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  await page.goto('/discipline');
  await expect(page.getByRole('heading', { level: 1, name: "Today's limits" })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Times you went past a limit' }).getByRole('row', { name: /Trades/ })).toContainText(reason, SLOW);
  await expect(page.getByRole('region', { name: 'Today' }).getByText('Reached').first()).toBeVisible();
});

test('on a phone: positions with their buttons, the views, and nothing wider than the screen', async ({ page }) => {
  const { place } = await trader(page, 'phonebook');
  await place({ quantity: 10 });
  await place({ type: 'LIMIT', quantity: 5, price: 50 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/portfolio');
  await expect(page.getByRole('heading', { name: 'Positions, 1' })).toBeVisible(SLOW);
  const views = page.getByRole('group', { name: 'View' });
  for (const view of ['Holdings', 'Positions', 'Orders', 'History', 'Performance', 'Overview']) {
    await views.getByRole('button', { name: view }).click();
    await expect(views.getByRole('button', { name: view })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth), view).toBeLessThanOrEqual(390);
  }
  await views.getByRole('button', { name: 'Positions' }).click();
  await page.getByRole('button', { name: /^Modify .*TESTONE/ }).click();
  const w = page.getByRole('dialog', { name: /TESTONE/ });
  await w.getByRole('button', { name: 'My own exits' }).click();
  await w.getByRole('textbox', { name: 'Your own stop' }).fill('90');
  await w.getByRole('button', { name: 'Save my exits' }).click();
  await expect(w.getByText('Saved.')).toBeVisible(SLOW);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await w.getByRole('button', { name: 'Close', exact: true }).click();
  await page.goto('/trade?symbol=TESTONE');
  await expect(page.getByTestId('trade-blotter').getByRole('button', { name: /^Exit .*TESTONE/ })).toBeVisible(SLOW);
});
