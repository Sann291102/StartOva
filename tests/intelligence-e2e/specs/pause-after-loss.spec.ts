import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * The pause after a losing trade against a RUNNING isolated stack. The prices are
 * TEST DATA from `test-feed.mjs`, which moves TESTTWO only when asked; the order
 * engine, the rules and the account are the real ones.
 */
const FEED = process.env.E2E_BRIDGE_URL;
test.skip(process.env.E2E_FEED_STATE !== 'up' || !FEED, 'needs the TEST DATA feed');

const PICTURES = 'test-results/pictures';
/** Moves the price, and waits until the API has it too: an order is filled from prices up to two seconds old. */
async function price(page: Page, ltp?: number) {
  await page.request.get(`${FEED}/test/price?symbol=TESTTWO${ltp ? `&ltp=${ltp}` : ''}`);
  await page.waitForTimeout(2_500);
}
const ticket = (page: Page) => page.getByRole('region', { name: 'Paper order' });
const line = (page: Page) => page.getByRole('region', { name: 'Your trading rules' });
const pause = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Pause after a losing trade' }) });

test.afterEach(async ({ page }) => { await price(page); });

/** A signed-in person with rules from before the pause existed. */
async function trader(page: Page, tag: string) {
  await registerAndVerify(page, newPerson(tag));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 1440, maxTrades: 20, maxLoss: 500_000 } })).status()).toBe(200);
  const day = (await (await page.request.get(`${API}/discipline/today`, { headers })).json()) as { session: { pauseMinutes: number } | null };
  test.skip(!day.session, 'the rules count only on a trading day, from 09:15');
  expect(day.session!.pauseMinutes).toBe(0);
  const read = async (path: string) => (await page.request.get(`${API}/sim/${path}`, { headers })).json();
  const order = (side: 'BUY' | 'SELL', quantity: number) => page.request.post(`${API}/sim/orders`, { headers, data: { symbol: 'TESTTWO', side, type: 'MARKET', quantity, productType: 'CNC' } });
  const wait = (quantity: number, limit: number) => page.request.post(`${API}/sim/orders`, { headers, data: { symbol: 'TESTTWO', side: 'BUY', type: 'LIMIT', price: limit, quantity, productType: 'CNC' } });
  const pauseFor = async (pauseMinutes: number) => expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 1440, maxTrades: 20, maxLoss: 500_000, pauseMinutes } })).status()).toBe(200);
  return { read, order, wait, pauseFor };
}

test('after a loss nothing new opens, and the person sees until when', async ({ page }) => {
  const { read } = await trader(page, 'pause');
  await price(page, 200);

  await page.goto('/discipline');
  await expect(pause(page)).toContainText('Now: No pause.');
  await pause(page).getByRole('button', { name: '15 min', exact: true }).click();
  await pause(page).getByRole('button', { name: 'Save the pause' }).click();
  await expect(pause(page)).toContainText('Now: 15 min.');
  await page.screenshot({ path: `${PICTURES}/pause-set.png`, fullPage: true });

  await page.goto('/trade?symbol=TESTTWO');
  const form = ticket(page);
  await form.getByLabel('Product').selectOption('CNC');
  await form.getByLabel('Quantity').fill('10');
  await form.getByRole('button', { name: 'Buy 10 on paper' }).click();
  await expect(form.getByText(/^Bought 10 TESTTWO at 200\.00/)).toBeVisible();
  await expect(line(page)).toContainText('Your rules are on');

  await price(page, 190);
  const row = page.getByTestId('trade-blotter').getByRole('row', { name: /TESTTWO/ });
  await expect(row).toContainText('190');
  await row.getByRole('button', { name: /^Exit/ }).click();
  await page.getByRole('dialog', { name: /^Exit .*TESTTWO/ }).getByRole('button', { name: 'Exit position' }).click();
  await expect(line(page)).toContainText(/Paused after a loss until \d\d:\d\d/, { timeout: 20_000 });

  await form.getByRole('button', { name: 'New order' }).click();
  await form.getByLabel('Quantity').fill('20');
  await form.getByRole('button', { name: 'Buy 20 on paper' }).click();
  await expect(form.getByText(/^Not placed\. Your pause after a losing trade runs until \d\d:\d\d\. Until then you can close positions, but not open new ones\.$/)).toBeVisible();
  // It waits. It does not ask for a reason, as a limit would.
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await read('orders')).toHaveLength(2);
  // Both places say the same minute.
  const said = (await form.getByText(/^Not placed/).textContent())!.match(/\d\d:\d\d/)![0];
  await expect(line(page)).toContainText(`until ${said}`);
  await page.screenshot({ path: `${PICTURES}/pause-running.png` });

  // Switching it off now does not end it.
  await page.goto('/discipline');
  await expect(page.getByText(`Until ${said}`, { exact: true })).toBeVisible();
  await pause(page).getByRole('button', { name: 'No pause', exact: true }).click();
  await pause(page).getByRole('button', { name: 'Save the pause' }).click();
  await expect(pause(page)).toContainText(/Now: 15 min\. From \w+,? \d+ \w+: No pause\./);
  await page.goto('/trade?symbol=TESTTWO');
  await expect(line(page)).toContainText(`Paused after a loss until ${said}`);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/discipline');
  await expect(pause(page)).toContainText('From');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: `${PICTURES}/pause-phone.png`, fullPage: true });
});

test('closing is free during the pause, and the pause ends by itself', async ({ page }) => {
  const { read, order } = await trader(page, 'pauseend');
  await page.goto('/discipline');
  const own = pause(page).getByLabel('Or type your own minutes');
  await own.fill('241');
  await expect(pause(page).getByText('Whole minutes, up to 240.')).toBeVisible();
  await expect(pause(page).getByRole('button', { name: 'Save the pause' })).toBeDisabled();
  await own.fill('1');
  await pause(page).getByRole('button', { name: 'Save the pause' }).click();
  await expect(pause(page)).toContainText('Now: 1 min.');

  await price(page, 200);
  await page.goto('/trade?symbol=TESTTWO');
  expect((await order('BUY', 10)).status()).toBe(201);
  await price(page, 190);
  await expect.poll(async () => (await read('positions'))[0]?.currentPrice).toBe(190);
  expect((await order('SELL', 4)).status()).toBe(201);
  const refused = await order('BUY', 1);
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toMatchObject({ error: 'discipline_pause', pausedUntil: expect.any(String) });
  expect((await order('SELL', 6)).status()).toBe(201);

  await page.reload();
  await expect(line(page)).toContainText('Paused after a loss until');
  // Nobody touches the page: the line goes when the minute is over.
  await expect(line(page)).toContainText('Your rules are on', { timeout: 80_000 });
  const form = ticket(page);
  await form.getByLabel('Product').selectOption('CNC');
  await form.getByLabel('Quantity').fill('3');
  await form.getByRole('button', { name: 'Buy 3 on paper' }).click();
  await expect(form.getByText(/^Bought 3 TESTTWO/)).toBeVisible();
});

test('the portfolio keeps to the pause too: no more of a position, no turning round, no change of a waiting entry', async ({ page }) => {
  const { read, order, pauseFor, wait } = await trader(page, 'pausemore');
  await pauseFor(30);
  await price(page, 200);
  expect((await order('BUY', 10)).status()).toBe(201);
  expect((await wait(5, 150)).status()).toBe(201);
  await price(page, 190);
  await expect.poll(async () => (await read('positions'))[0]?.currentPrice).toBe(190);

  const row = page.getByRole('row', { name: /TESTTWO/ });
  const open = async (tab: string) => {
    await row.getByRole('button', { name: /^Manage .*TESTTWO/ }).click();
    const w = page.getByRole('dialog', { name: /TESTTWO/ });
    await w.getByRole('group', { name: 'What to do' }).getByRole('button', { name: tab, exact: true }).click();
    return w;
  };
  // Before any loss is booked: one order that would take it and open the other side.
  await page.goto('/portfolio?view=positions');
  let w = await open('Reverse');
  await w.getByRole('button', { name: 'Turn to short 10' }).click();
  await expect(w.getByRole('alert')).toContainText('This order would close your position at a loss and open a new one at once. Close it first; your pause then starts.');
  await w.getByRole('button', { name: 'Close', exact: true }).click();
  expect((await read('positions'))[0].quantity).toBe(10);

  expect((await order('SELL', 4)).status()).toBe(201);
  await page.reload();
  w = await open('Add');
  await w.getByLabel('Quantity to add').fill('2');
  await w.getByRole('button', { name: 'Buy 2 more on paper' }).click();
  await expect(w.getByRole('alert')).toContainText(/^Your pause after a losing trade runs until \d\d:\d\d/);
  await w.getByRole('button', { name: 'Close', exact: true }).click();

  await page.goto('/portfolio?view=orders');
  await page.getByRole('group', { name: 'State' }).getByRole('button', { name: 'Open' }).click();
  await page.getByRole('table', { name: 'Orders' }).getByRole('button', { name: /TESTTWO/ }).first().click();
  const o = page.getByRole('dialog', { name: 'TESTTWO' });
  await o.getByLabel('Limit price').fill('195');
  await o.getByRole('button', { name: 'Save the change' }).click();
  await expect(o.getByRole('alert')).toContainText(/^Your pause after a losing trade runs until \d\d:\d\d/);
  await o.getByRole('button', { name: 'Cancel order' }).click();
  await expect(o).toBeHidden();
  expect((await read('positions'))[0].quantity).toBe(6);
});
