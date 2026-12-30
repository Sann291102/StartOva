import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * The page Trade against a RUNNING isolated stack whose prices are TEST DATA from
 * `test-feed.mjs` (TESTONE stays at 100, NIFTY at 10,100 with a made-up option
 * chain, always open). The order engine, the limits and the account are the real
 * ones; nothing in the app is stubbed.
 */
const FEED = process.env.E2E_BRIDGE_URL;
test.skip(process.env.E2E_FEED_STATE !== 'up' || !FEED, 'needs the TEST DATA feed');

/** A signed-in person whose rules are set, so that no window opens in between. */
async function trader(page: Page, tag: string, maxTrades = 20) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 390, maxTrades, maxLoss: 500_000 } })).status()).toBe(200);
  const read = async (path: string) => (await page.request.get(`${API}/sim/${path}`, { headers })).json();
  return { person, headers, read };
}
const ticket = (page: Page) => page.getByRole('region', { name: 'Paper order' });
const blotter = (page: Page) => page.getByTestId('trade-blotter');

test('a market order fills once, however often it is pressed, and can be closed', async ({ page }) => {
  const { read } = await trader(page, 'tradefill');
  await page.goto('/trade?symbol=TESTONE');
  const form = ticket(page);
  await form.getByLabel('Quantity').fill('10');
  await expect(form.getByText('₹1,000', { exact: true })).toBeVisible();
  await expect(form.getByText('About ₹200')).toBeVisible();
  // An intraday position is closed by itself after hours; a delivery one stays, whatever the time of this test.
  await form.getByLabel('Product').selectOption('CNC');
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/sim/orders')) sent.push(r.url()); });
  await form.getByRole('button', { name: 'Buy 10 on paper' }).dblclick();
  await expect(form.getByText('Bought 10 TESTONE at 100.00 on paper.')).toBeVisible({ timeout: 20_000 });
  expect(sent).toHaveLength(1);
  // The second click met the form and not a link that had moved under it.
  await expect(page).toHaveURL(/\/trade\?symbol=TESTONE/);
  expect(await read('orders')).toHaveLength(1);

  await form.getByRole('button', { name: 'See position' }).click();
  const row = blotter(page).getByRole('row', { name: /TESTONE/ });
  await expect(row).toContainText('10');
  await expect(row).toContainText('You');

  // Selling what is held needs no money.
  await form.getByRole('button', { name: 'New order' }).click();
  await form.getByRole('button', { name: 'Sell', exact: true }).click();
  await expect(form.getByText('None, it closes your position')).toBeVisible();

  await row.getByRole('button', { name: /^Exit/ }).click();
  const ask = page.getByRole('dialog', { name: /^Exit .*TESTONE/ });
  await expect(ask).toContainText('All 10 are sold on paper');
  await ask.getByRole('button', { name: 'Exit position' }).click();
  await expect(ask).toBeHidden({ timeout: 20_000 });
  await expect(blotter(page).getByText('No open positions.')).toBeVisible({ timeout: 20_000 });
  expect(((await read('positions')) as Array<{ quantity: number }>).filter((p) => p.quantity !== 0)).toEqual([]);
});

test('an order whose answer is lost and that is sent again is placed once', async ({ page }) => {
  const { read } = await trader(page, 'tradelost');
  await page.goto('/trade?symbol=TESTONE');
  const form = ticket(page);
  await form.getByLabel('Product').selectOption('CNC');
  await form.getByLabel('Quantity').fill('10');

  /** The tunnel: the request reaches the real server, and its answer does not come back. */
  const loseTheAnswer = (address: string) => page.route(address, async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
  await loseTheAnswer('**/sim/orders');
  const buy = form.getByRole('button', { name: 'Buy 10 on paper' });
  await buy.click();
  await expect(form.getByText('No answer arrived', { exact: false })).toBeVisible({ timeout: 20_000 });
  expect(await read('orders')).toHaveLength(1);

  await form.getByRole('button', { name: 'Back to the order' }).click();
  await buy.click();
  await expect(form.getByText('Bought 10 TESTONE at 100.00 on paper. It had arrived the first time, so no second order was placed.')).toBeVisible({ timeout: 20_000 });
  expect(await read('orders')).toHaveLength(1);

  // A second one that is meant as a second one.
  await form.getByRole('button', { name: 'New order' }).click();
  await buy.click();
  await expect(form.getByText('Bought 10 TESTONE at 100.00 on paper.', { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(await read('orders')).toHaveLength(2);

  // The same for closing a part of what is held.
  await page.goto('/portfolio?view=positions');
  await page.getByRole('row', { name: /TESTONE/ }).getByRole('button', { name: /^Manage .*TESTONE/ }).click();
  const w = page.getByRole('dialog', { name: /TESTONE/ });
  await w.getByRole('group', { name: 'What to do' }).getByRole('button', { name: 'Close part', exact: true }).click();
  await w.getByLabel('Quantity to close').fill('4');
  await loseTheAnswer('**/sim/positions/*/exit?*');
  await w.getByRole('button', { name: 'Sell 4 on paper' }).click();
  await expect(w.getByText(/not known whether it worked/)).toBeVisible({ timeout: 20_000 });
  await w.getByRole('button', { name: 'Sell 4 on paper' }).click();
  await expect(w.getByText('Your order had arrived the first time, so no second one was placed.')).toBeVisible({ timeout: 20_000 });
  expect(((await read('positions')) as Array<{ quantity: number }>).map((p) => p.quantity)).toEqual([16]);
});

test('a limit order waits, changes and is taken back; too large a one says what is missing', async ({ page }) => {
  const { read } = await trader(page, 'tradelimit');
  await page.goto('/trade?symbol=TESTONE');
  const form = ticket(page);
  await form.getByRole('button', { name: 'Limit', exact: true }).click();
  await expect(form.getByLabel('Limit price')).toHaveValue('100.00');
  await form.getByLabel('Limit price').fill('50');
  await form.getByLabel('Quantity').fill('5');
  await form.getByRole('button', { name: 'Buy 5 on paper' }).click();
  await expect(form.getByText(/Limit order to buy 5 at 50\.00 is open/)).toBeVisible({ timeout: 20_000 });

  await form.getByRole('button', { name: 'Change' }).click();
  await form.getByLabel('Limit price').fill('45');
  await form.getByRole('button', { name: 'Save the change' }).click();
  await expect(form.getByText(/buy 5 at 45\.00 is open/)).toBeVisible({ timeout: 20_000 });
  await form.getByRole('button', { name: 'Cancel order' }).click();
  await expect(form.getByRole('button', { name: 'Buy 5 on paper' })).toBeVisible({ timeout: 20_000 });
  expect(((await read('orders')) as Array<{ status: string }>).map((o) => o.status)).toEqual(['CANCELLED']);

  await form.getByRole('button', { name: 'Market', exact: true }).click();
  await form.getByLabel('Quantity').fill('90000');
  await form.getByRole('button', { name: 'Buy 90000 on paper' }).click();
  await expect(form.getByText(/^Not placed\. This order needs about ₹18,00,000 and ₹[\d,]+ is available\.$/)).toBeVisible({ timeout: 20_000 });
});

test('asks before sending when the person wants it, and at their own limit', async ({ page }) => {
  const { headers, read } = await trader(page, 'tradeask', 1);
  expect((await page.request.post(`${API}/auth/preferences/trading`, { headers, data: { value: { defaultProductType: 'CNC', defaultQuantityUnit: 'lots', defaultLots: 2, confirmBeforeOrder: true } } })).status()).toBeLessThan(300);
  await page.goto('/trade?symbol=TESTONE');
  const form = ticket(page);
  await expect(form.getByLabel('Product')).toHaveValue('CNC');
  await form.getByRole('button', { name: 'Buy 2 on paper' }).click();
  await expect(form.getByText('2 TESTONE')).toBeVisible();
  await form.getByRole('button', { name: 'Go back' }).click();
  expect(await read('orders')).toEqual([]);
  await form.getByRole('button', { name: 'Buy 2 on paper' }).click();
  await form.getByRole('button', { name: 'Place paper order' }).click();
  await expect(form.getByText(/^Bought 2 TESTONE/)).toBeVisible({ timeout: 20_000 });

  const day = (await (await page.request.get(`${API}/discipline/today`, { headers })).json()) as { session: unknown };
  test.skip(!day.session, 'limits count only on a trading day');
  await form.getByRole('button', { name: 'New order' }).click();
  await expect(form.getByText('0 of 1')).toBeVisible();
  await expect(form.getByText(/You set 1 orders for today/)).toBeVisible();
  await form.getByRole('button', { name: 'Buy 2 on paper' }).click();
  await form.getByRole('button', { name: 'Place paper order' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('trade count you set');
  expect(await read('orders')).toHaveLength(1);
});

test('without a lot size nothing can be ordered, and the ticket says why', async ({ page }) => {
  await trader(page, 'tradelot');
  await page.goto('/trade?symbol=RELIANCE');
  const form = ticket(page);
  await expect(form.getByText(/StartOva cannot read the lot size/)).toBeVisible({ timeout: 30_000 });
  await expect(form.getByRole('button', { name: /on paper$/ })).toHaveCount(0);
  await form.getByRole('button', { name: 'Try again' }).click();
  await expect(form.getByText(/StartOva cannot read the lot size/)).toBeVisible({ timeout: 12_000 });
});

test('option chain: choose a contract, its figures, a strategy, and an order in its own price', async ({ page }) => {
  await trader(page, 'tradechain');
  await page.goto('/trade?view=optionChain');
  const expiry = page.getByRole('group', { name: 'Expiry' });
  await expect(expiry.getByRole('button')).toHaveCount(4, { timeout: 30_000 });
  await expect(page.getByText(/^Put\/call ratio [\d.]+, max pain [\d,]+, lot 65$/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('group', { name: 'Columns' }).getByRole('button', { name: 'Greeks' }).click();
  await expect(page.getByRole('columnheader', { name: 'Call Delta' })).toBeVisible();

  const act = page.getByRole('group', { name: 'With the chosen contract' });
  await expect(act.getByRole('button', { name: 'Buy' })).toBeDisabled();
  await page.getByRole('button', { name: /^Select .* 10,100 Call$/ }).press('Enter');
  await act.getByRole('button', { name: 'Analyse' }).click();
  const side = page.getByRole('dialog', { name: /10,100 Call/ });
  await expect(side.getByText('Implied volatility', { exact: true })).toBeVisible();
  await expect(side).not.toContainText(/\b(buy|sell|target|stop-loss)\b/i);
  await side.getByRole('button', { name: 'Close' }).click();

  await act.getByRole('button', { name: 'Strategy' }).click();
  await page.getByRole('button', { name: /^Select .* 10,200 Call$/ }).click();
  await act.getByRole('button', { name: 'Strategy' }).click();
  const basket = page.getByTestId('strategy-basket');
  await basket.getByRole('group', { name: 'Side of 10200 CE' }).getByRole('button', { name: 'Short' }).click();
  await basket.getByRole('button', { name: 'Show the result at expiry' }).click();
  await expect(basket.getByRole('img', { name: /^Result of .* Best case \+₹[\d,]+, worst case −₹[\d,]+\.$/ })).toBeVisible();
  await page.reload();
  await expect(basket.getByText('10,200 Call')).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: /^Select .* 10,100 Call$/ }).click();
  await act.getByRole('button', { name: 'Buy' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('10,100 Call');
  await expect(page.getByTestId('contract-facts').getByText('Time value')).toBeVisible();
  const form = ticket(page);
  await form.getByRole('button', { name: 'Buy 65 on paper' }).click();
  // Filled at the price of the option and not of the index.
  await expect(form.getByText(/^Bought 65 NIFTY .* 10,100 Call at \d{1,3}\.\d\d on paper\.$/)).toBeVisible({ timeout: 20_000 });
  await blotter(page).getByRole('row', { name: /10100/ }).getByRole('button', { name: /^NIFTY/ }).click();
  await expect(page.getByTestId('chosen-position').getByRole('link', { name: 'See on chart' })).toHaveAttribute('href', /strike=10100&type=CE&expiry=/);
});

test('option chain: one click on a price opens the chart of that contract, and Back the same expiry', async ({ page }) => {
  await trader(page, 'tradeopen');
  await page.goto('/trade?view=optionChain');
  const second = page.getByRole('group', { name: 'Expiry' }).getByRole('button').nth(1);
  await second.click({ timeout: 30_000 });
  for (const [side, type] of [['Call', 'CE'], ['Put', 'PE']]) {
    await page.getByRole('button', { name: new RegExp(` 10,100 ${side}, .*open the chart$`) }).click({ timeout: 30_000 });
    await expect(page).toHaveURL(new RegExp(`symbol=NIFTY&strike=10100&type=${type}&expiry=\\d{4}-\\d\\d-\\d\\d$`));
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`10,100 ${side}`);
    await expect(page.getByTestId('contract-facts')).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(second).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
  }
});

for (const [width, height] of [[1536, 864], [1920, 1080], [1280, 640]] as const) {
  test(`the chart uses the window, ${width} by ${height}`, async ({ page }) => {
    await trader(page, 'tradesize');
    await page.setViewportSize({ width, height });
    for (const address of ['/trade?symbol=NIFTY', '/trade?symbol=TESTONE']) {
      await page.goto(address);
      const frame = page.locator('[data-testid="trade-chart"] [data-chart-frame]');
      await expect(frame.locator('canvas').first()).toBeVisible({ timeout: 60_000 });
      await expect.poll(async () => {
        const box = (await frame.boundingBox())!;
        // Down to the window's end, or 500 px where the window is too low for that.
        return box.height >= 499 && (box.height < 501 || Math.abs(height - box.y - box.height) <= 24);
      }).toBe(true);
    }
    // The menu lies over the chart and its drawing tools.
    const menu = page.getByRole('navigation', { name: 'Main' });
    if (height > 760 && (await menu.getAttribute('data-open')) === 'false') {
      await menu.getByRole('link', { name: 'Markets', exact: true }).hover();
      const part = menu.getByRole('link', { name: 'Institutional flow' });
      await expect(part).toBeVisible();
      expect(await part.evaluate((el) => { const b = el.getBoundingClientRect(); return [0.05, 0.3, 0.9].every((x) => el.contains(document.elementFromPoint(b.x + b.width * x, b.y + b.height / 2))); })).toBe(true);
    }
  });
}

test('layouts: closed, moved by keyboard, back after a reload and on another computer', async ({ page, browser }) => {
  const { person } = await trader(page, 'tradelayout');
  await page.goto('/trade');
  const news = page.locator('[data-panel="news"]');
  await expect(news).toBeVisible({ timeout: 30_000 });
  await news.getByRole('button', { name: 'News: move or close' }).press('Enter');
  await page.keyboard.press('Escape');
  await expect(news.getByRole('button', { name: 'News: move or close' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Move below the chart' }).click();
  await expect(page.locator('[data-place="below"] [data-panel="news"]')).toBeVisible();

  await page.getByRole('button', { name: /^Closed panels, / }).click();
  const saved = page.waitForResponse((r) => r.url().endsWith('/auth/preferences/layout') && r.ok());
  await page.getByRole('button', { name: 'Open Watchlist' }).click();
  await page.getByRole('button', { name: 'Close Intelligence' }).click();
  await saved;
  await page.getByRole('button', { name: 'Back to the chart' }).click();
  await expect(page.locator('[data-panel="watchlist"]')).toBeVisible();
  await expect(page.locator('[data-panel="sentinel"]')).toHaveCount(0);
  await page.waitForTimeout(1500);

  const elsewhere = await browser.newContext();
  const other = await elsewhere.newPage();
  await other.goto('/login?next=%2Ftrade');
  await other.getByLabel('Email address').fill(person.email);
  await other.getByLabel('Password', { exact: true }).fill(person.password);
  await other.getByLabel('Password', { exact: true }).press('Enter');
  await expect(other.locator('[data-place="below"] [data-panel="news"]')).toBeVisible({ timeout: 30_000 });
  await expect(other.locator('[data-panel="watchlist"]')).toBeVisible();
  await elsewhere.close();

  await page.goto('/trade?layouts=1');
  await page.getByRole('button', { name: /^Swing/ }).click();
  await expect(page.getByRole('button', { name: 'Reset this layout' })).toBeDisabled();
});

test('indicators and the time of a candle are still there after a reload, and Tara sees the same chart', async ({ page }) => {
  await trader(page, 'tradechart');
  await page.goto('/trade?symbol=TESTTWO');
  await expect(page.locator('[data-chart-engine="vela"] canvas').first()).toBeVisible({ timeout: 30_000 });
  const quick = page.getByRole('group', { name: 'Indicators' });
  await quick.getByRole('button', { name: 'RSI' }).click();
  await expect(quick.getByRole('button', { name: 'RSI' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Indicators, \d+$/ }).click();
  const window = page.getByRole('dialog', { name: /^Indicators/ });
  await window.getByRole('searchbox').fill('ichimoku');
  await window.getByRole('checkbox', { name: 'Ichimoku Cloud' }).check();
  await window.getByRole('button', { name: 'Ichimoku Cloud as a favourite' }).click();
  await window.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('group', { name: 'Time of one candle' }).getByRole('button', { name: '15m' }).click();
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(quick.getByRole('button', { name: 'RSI' })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
  await expect(page.getByRole('group', { name: 'Time of one candle' }).getByRole('button', { name: '15m' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Indicators, \d+$/ }).click();
  await window.getByRole('button', { name: 'My favourites' }).click();
  await expect(window.getByRole('checkbox')).toHaveCount(1);
  await expect(window.getByRole('checkbox', { name: 'Ichimoku Cloud' })).toBeChecked();
});

test('the search above the chart finds indicators and drawing tools, and Tara uses the same ones', async ({ page }) => {
  test.setTimeout(240_000);
  await trader(page, 'tradesearch');
  await page.setViewportSize({ width: 1536, height: 864 });
  await page.goto('/trade?symbol=TESTTWO');
  const plot = page.locator('[data-chart-engine="vela"]').first();
  await expect(plot.locator('canvas').first()).toBeVisible({ timeout: 60_000 });
  const search = page.getByRole('combobox', { name: 'Search indicators and drawing tools' });
  const quick = page.getByRole('group', { name: 'Indicators' });
  const on = (name: string, is: boolean) => expect(quick.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', String(is), { timeout: 15_000 });
  /** The tools drawn on the chart, as this browser keeps them. */
  const drawn = () => page.evaluate(() => Object.values({ ...localStorage }).join(' ').match(/fixedrangevp|anchoredvwap/g)?.length ?? 0);

  // In the one row above the chart: a second one would take its height from the chart.
  expect(Math.abs((await search.boundingBox())!.y - (await quick.boundingBox())!.y)).toBeLessThan(6);
  await search.fill('bb');
  await expect(page.getByRole('option').first()).toContainText('Bollinger');
  await search.press('Enter');
  await on('Bollinger', true);
  await search.fill('zzzz');
  await expect(page.getByText('Nothing here is called “zzzz”.')).toBeVisible();
  await search.fill('fixed range');
  await page.getByRole('option', { name: /^Fixed Range Volume Profile/ }).click();
  await expect(page.getByTestId('chart-tool-armed')).toContainText('Fixed Range Volume Profile: click on the chart');
  const box = (await plot.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(drawn).toBe(1);
  await expect(page.getByTestId('chart-tool-armed')).toHaveCount(0);

  await page.locator('header').getByRole('button', { name: 'Ask Tara' }).click();
  const talk = page.locator('[aria-live="polite"]').last();
  const ask = async (text: string, answer: RegExp) => {
    const before = (await talk.innerText()).length;
    await page.getByRole('textbox', { name: 'Message Tara' }).fill(text);
    await page.getByRole('textbox', { name: 'Message Tara' }).press('Enter');
    await expect.poll(async () => (await talk.innerText()).slice(before).replace(/\s+/g, ' '), { timeout: 30_000 }).toMatch(answer);
  };
  await ask('search for momentum indicators', /For “momentum” I found .*Momentum/);
  await ask('draw fixed range volume profile', /The volume profile covers the part you see: \d+ bars/);
  await expect.poll(drawn).toBe(2);
  await ask('add anchored vwap from the low', /The anchored VWAP starts at the lowest bar on screen/);
  await expect.poll(drawn).toBe(3);
  await ask('undo that', /I took back what I placed last/);
  await expect.poll(drawn).toBe(2);
  await ask('add volume profile', /The volume profile is on the chart/);
  await on('VPVR', true);

  // All of the volume goes; what the person drew stays until it is named.
  await ask('remove volume', /Removed the volume bars, the volume profile at the right and the range profile I drew\. The range profile that is left is a drawing you made/);
  await on('Volume', false);
  await on('VPVR', false);
  await expect.poll(drawn).toBe(1);
  await ask('I still see it', /is a drawing you made/);
  await ask('remove the fixed range volume profile', /Removed the Fixed Range Volume Profile/);
  await expect.poll(drawn).toBe(0);
  await ask('add volume profile', /The volume profile is on the chart/);
  await ask('remove draw volume from right side', /Removed Volume Profile/);
  await on('VPVR', false);
  await ask('give me the gann fan tool', /The Gann Fan tool is ready\. Click on the chart/);
  await expect(page.getByTestId('chart-tool-armed')).toContainText('Gann Fan');
});

test('a phone: the page fits, and an order has its own page with Back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await trader(page, 'tradephone');
  await page.goto('/trade?symbol=TESTONE');
  await page.getByTestId('phone-order-bar').getByRole('button', { name: 'Sell on paper' }).click();
  const form = ticket(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Paper order' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Sell', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await form.getByRole('button', { name: 'Sell 1 on paper' }).click();
  await expect(form.getByText('Sold 1 TESTONE at 100.00 on paper.')).toBeVisible({ timeout: 20_000 });
  await form.getByRole('button', { name: 'See position' }).click();
  await expect(blotter(page).getByText('Short 1, by you')).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('Buy and Sell always lead to the form and to the side that was pressed', async ({ page }) => {
  await trader(page, 'tradeside');
  await page.goto('/trade?symbol=TESTONE');
  const form = ticket(page);
  const side = (name: string) => form.getByRole('button', { name, exact: true });
  const sell = async () => {
    await page.getByTestId('trade-chart').getByRole('button', { name: 'Full screen' }).click();
    await page.getByRole('button', { name: 'Sell on paper' }).click();
  };
  await sell();
  await expect(side('Sell')).toHaveAttribute('aria-pressed', 'true');
  // Changed in the form, then the same button outside once more.
  await side('Buy').click();
  await expect(page).not.toHaveURL(/action=/);
  await sell();
  await expect(side('Sell')).toHaveAttribute('aria-pressed', 'true');

  // A layout without the form and without the lists still answers a press.
  await page.getByRole('button', { name: /^Layout: / }).click();
  await page.getByRole('button', { name: /^Minimal/ }).click();
  await page.getByRole('button', { name: 'Back to the chart' }).click();
  await expect(form).toHaveCount(0);
  await sell();
  await expect(side('Sell')).toHaveAttribute('aria-pressed', 'true');
  await side('Buy').click();
  await form.getByLabel('Product').selectOption('CNC');
  await form.getByLabel('Quantity').fill('1');
  await form.getByRole('button', { name: 'Buy 1 on paper' }).click();
  await form.getByRole('button', { name: 'See position' }).click({ timeout: 20_000 });
  await expect(blotter(page).getByRole('row', { name: /TESTONE/ })).toBeVisible();

  // Put back from another page: the account keeps that one, and not the one before.
  await page.goto('/news');
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox');
  // The page hears the keys only once its script runs, so they are pressed again until the search opens.
  await expect(async () => {
    if (!(await search.isVisible())) await page.keyboard.press('Control+k');
    await expect(search).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await search.fill('Reset the layout');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1_500);
  await page.goto('/trade?symbol=TESTONE');
  await expect(page.getByRole('button', { name: 'Layout: Minimal' })).toBeVisible({ timeout: 30_000 });
});
