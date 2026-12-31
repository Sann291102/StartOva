import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The footprint inside StartOva Intelligence, through the real browser, API and database.
 * The packets are TEST DATA: `npm run footprint:demo -w @startova/market-data-service`,
 * with the API's FOOTPRINT_FEED_URL pointing at it.
 *
 * E2E_FOOTPRINT_USERS names two addresses for the test ("one@example.com,two@example.com"),
 * made on the first run: the first gets the subscription here, the second never does. E2E_FOOTPRINT_STATE names the state the
 * demo was started in, when it is not a plain open market: closed, disconnected or auth; or unreachable, when it was stopped.
 */
const [INSIDE, INSIDE_NO_PLAN] = (process.env.E2E_FOOTPRINT_USERS ?? '').split(',').map((s) => s.trim());
const PASSWORD = 'E2e-footprint-pw9';
const STATE = process.env.E2E_FOOTPRINT_STATE ?? 'open';
const SHOTS = process.env.E2E_SHOTS;
test.skip(!INSIDE || !INSIDE_NO_PLAN, 'E2E_FOOTPRINT_USERS is not set: this stack records no footprint.');

/** The two addresses live as long as the throwaway database, so a second run signs in. */
async function enter(page: Page, request: APIRequestContext, email: string) {
  const known = await request.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
  if (!known.ok()) { await registerAndVerify(page, { ...newPerson('footprint'), email, password: PASSWORD }); await page.context().clearCookies(); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); }
  await enterAs(page, email, PASSWORD);
}
const ask = async (request: APIRequestContext, token: string | null, path: string) => request.get(`${API}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const tiles = (page: Page) => page.getByTestId('fp-tile');
/** Four shares as the person's own charts: without a choice the futures of the indices come first. */
const SHARES = ['NSE:TESTONE', 'BSE:TESTONE', 'NSE:TESTTWO', 'NSE:TESTTHREE'];
const chooseShares = (page: Page) => page.evaluate((keys) => localStorage.setItem('startova.footprint', JSON.stringify({ charts: keys.map((key) => ({ key, minutes: 5 })), steps: null, ratio: 3 })), SHARES);
const DATA = ['/footprint/status', '/footprint/bars?charts=NSE:TESTONE:5', '/footprint/candles?key=NSE:TESTONE&tf=5'];

test.describe('open market', () => {
  test.skip(STATE !== 'open', 'the demo runs in another state');

  test('four live charts, NSE and BSE apart, with settings, search, zoom and one chart alone', async ({ page, request }) => {
    await page.setViewportSize({ width: 1536, height: 864 });
    await enter(page, request, INSIDE!);
    const token = await accessToken(page);
    await grantIntelligence(request, token);
    await page.goto('/intelligence');
    await passDisciplineGate(page);
    await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'Footprint' }).click();
    await expect(page).toHaveURL(/view=footprint/);

    await expect(tiles(page)).toHaveCount(4);
    expect(await tiles(page).evaluateAll((all) => all.map((t) => t.getAttribute('data-key')))).toEqual(['NSE_FNO:NIFTY-TEST-FUT', 'NSE:TESTONE', 'BSE:TESTONE', 'NSE:TESTTWO']);
    await chooseShares(page);
    await page.reload();
    await expect(tiles(page).first()).toHaveAttribute('data-key', SHARES[0]!);
    for (const t of await tiles(page).all()) await expect(t).toHaveAttribute('data-rows', 'true');
    await expect(page.locator('[data-chart-engine="vela"] canvas').first()).toBeVisible();
    await expect(page.getByTestId('fp-estimated')).toBeVisible();
    await expect(page.getByTestId('fp-test-data')).toBeVisible();
    // The licence of the chart engine: its credit is on the screen.
    await expect(page.getByTestId('fp-vela')).toBeVisible();
    await shot(page, 'desktop-light');

    // It moves by itself.
    const last = tiles(page).first().getByTestId('fp-last');
    const before = await last.textContent();
    await expect.poll(() => last.textContent(), { timeout: 15_000 }).not.toBe(before);

    // The same shares, whatever the length of the candle; and the two exchanges are two markets.
    const sum = async (chart: string) => {
      const from = Date.now(); const res = await ask(request, token, `/footprint/bars?charts=${chart}`); expect(res.status(), String(from)).toBe(200);
      const { charts } = await res.json(); const closed = charts[0].bars.filter((b: { time: number }) => new Date(b.time + 5.5 * 3_600_000).getUTCHours() < 11);
      return closed.reduce((n: number, b: { rows: number[][] }) => n + b.rows.reduce((m, r) => m + r[1]! + r[2]!, 0), 0);
    };
    const [one, five, fifteen, bse] = await Promise.all(['NSE:TESTONE:1', 'NSE:TESTONE:5', 'NSE:TESTONE:15', 'BSE:TESTONE:5'].map(sum));
    expect(one).toBeGreaterThan(0);
    expect(five).toBe(one);
    expect(fifteen).toBe(one);
    expect(bse).not.toBe(one);

    // A candle length and a stock of one chart, and nothing else changes.
    await tiles(page).nth(1).getByRole('button', { name: '1m', exact: true }).click();
    await expect(tiles(page).nth(1)).toHaveAttribute('data-minutes', '1');
    await expect(tiles(page).nth(0)).toHaveAttribute('data-minutes', '5');
    await tiles(page).nth(3).getByRole('button', { name: /^Change the instrument/ }).click();
    const pick = page.getByRole('dialog', { name: 'Choose an instrument' });
    await pick.getByRole('tab', { name: 'Shares' }).click();
    await pick.getByLabel('Search instruments').fill('four');
    await expect(pick.getByTestId('fp-found').getByRole('button')).toHaveCount(2);
    await shot(page, 'desktop-search');
    await pick.getByRole('button', { name: /TESTFOUR.*BSE/ }).click();
    await expect(tiles(page).nth(3)).toHaveAttribute('data-key', 'BSE:TESTFOUR');
    // Nothing is recorded of it: the candles of its last session stand there, and it says so.
    const plain = tiles(page).nth(3);
    await expect(plain.getByTestId('fp-plain')).toContainText(/^Normal candles of \d+ \w+\. No footprint was recorded then/);
    await expect(plain).toHaveAttribute('data-rows', 'false');
    await plain.getByTestId('fp-hint').click();
    await expect(plain.getByTestId('fp-candle-plain')).toContainText('Shares traded');
    await expect(plain.getByTestId('fp-candle-empty')).toContainText('No footprint was recorded for this candle');
    await shot(page, 'desktop-plain');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Chart settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Chart settings' });
    await settings.getByLabel('Row height').selectOption('10');
    await settings.getByLabel('Imbalance ratio').selectOption('4');
    await expect(page.getByTestId('fp-legend')).toContainText('at least 4 times');
    await shot(page, 'desktop-settings');
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();

    // Zoomed out there is no room for numbers: normal candles, and a word about it.
    const first = tiles(page).first();
    const box = (await first.locator('[data-chart-engine="vela"]').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 12 && (await first.getAttribute('data-rows')) === 'true'; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(150); }
    await expect(first).toHaveAttribute('data-rows', 'false');
    await expect(first.getByTestId('fp-hint')).toContainText('zoom in for all');
    await shot(page, 'desktop-zoomed-out');

    // The choices are still there after a reload.
    await page.reload();
    await expect(tiles(page).nth(1)).toHaveAttribute('data-minutes', '1');
    await expect(tiles(page).nth(3)).toHaveAttribute('data-key', 'BSE:TESTFOUR');
    await expect(page.getByTestId('fp-legend')).toContainText('at least 4 times');
    await page.evaluate(() => localStorage.removeItem('startova.footprint'));
    await page.reload();

    await page.getByRole('button', { name: 'Dark stage' }).click();
    await expect(tiles(page).first()).toHaveAttribute('data-rows', 'true');
    await shot(page, 'desktop-dark');
    await tiles(page).nth(2).getByRole('button', { name: /alone$/ }).click();
    await expect(tiles(page)).toHaveCount(1);
    await shot(page, 'desktop-alone');
    await page.getByRole('button', { name: 'Show all four charts' }).click();
    await expect(tiles(page)).toHaveCount(4);
  });

  test('zoomed out, a click opens the footprint of that candle alone; zoomed in, all are open', async ({ page, request }) => {
    await page.setViewportSize({ width: 1536, height: 864 });
    await enter(page, request, INSIDE!);
    const token = await accessToken(page);
    await grantIntelligence(request, token);
    await chooseShares(page);
    await page.goto('/intelligence?view=footprint');
    await passDisciplineGate(page);
    const tile = tiles(page).first(), card = tile.getByTestId('fp-candle'), plot = tile.locator('[data-chart-engine="vela"]');
    await expect(tile).toHaveAttribute('data-rows', 'true');
    const box = (await plot.boundingBox())!;
    const x = (part: number) => box.x + box.width * part, y = box.y + box.height * 0.5;
    const zoom = async (way: 1 | -1, until: 'true' | 'false') => {
      await page.mouse.move(x(0.75), y);
      for (let i = 0; i < 16 && (await tile.getAttribute('data-rows')) !== until; i++) { await page.mouse.wheel(0, way * 300); await page.waitForTimeout(150); }
      await expect(tile).toHaveAttribute('data-rows', until);
    };

    // All are open: a click has nothing to add.
    await page.mouse.click(x(0.5), y);
    await page.waitForTimeout(400);
    await expect(card).toHaveCount(0);

    await zoom(1, 'false');
    await expect(tile.getByTestId('fp-hint')).toContainText('Click a candle');
    await page.mouse.click(x(0.6), y);
    await expect(card).toBeVisible();
    await shot(page, 'candle-open');
    // The numbers are those of that candle, whichever one the click has met.
    const time = Number(await card.getAttribute('data-time'));
    const { charts } = await (await ask(request, token, '/footprint/bars?charts=NSE:TESTONE:5')).json();
    const rows: number[][] = charts[0].bars.find((b: { time: number }) => b.time === time).rows;
    const sums = card.getByTestId('fp-candle-sums');
    await expect(sums).toHaveAttribute('data-sold', String(rows.reduce((n, r) => n + r[1]!, 0)));
    await expect(sums).toHaveAttribute('data-bought', String(rows.reduce((n, r) => n + r[2]!, 0)));
    await expect(card.locator('[data-poc]')).toHaveCount(1);
    // The card stays inside its own chart, and only this chart has one.
    const c = (await card.boundingBox())!;
    expect(c.x >= box.x && c.y >= box.y && c.x + c.width <= box.x + box.width && c.y + c.height <= box.y + box.height).toBe(true);
    await expect(page.getByTestId('fp-candle')).toHaveCount(1);

    // Another candle takes its place; the keys go on from there; a drag moves the chart and picks nothing.
    await page.mouse.click(x(0.3), y);
    await expect.poll(() => card.getAttribute('data-time')).not.toBe(String(time));
    const second = Number(await card.getAttribute('data-time'));
    expect(second).toBeLessThan(time);
    await page.keyboard.press('ArrowRight');
    await expect(card).toHaveAttribute('data-time', String(second + 300_000));
    await page.mouse.move(x(0.8), y); await page.mouse.down(); await page.mouse.move(x(0.86), y, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(400);
    await expect(card).toHaveAttribute('data-time', String(second + 300_000));
    await card.getByRole('button', { name: 'Earlier candle' }).click();
    await expect(card).toHaveAttribute('data-time', String(second));
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);

    // Without a mouse: the hint opens the newest candle, which is still growing.
    await tile.getByTestId('fp-hint').press('Enter');
    await expect(card).toContainText('still growing');
    // The whole candle is in the card without scrolling.
    expect(await card.locator('[data-rows-list]').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
    await shot(page, 'candle-newest');
    const now = async () => `${await sums.getAttribute('data-bought')}|${await sums.getAttribute('data-sold')}`;
    let grown = await now();
    await expect.poll(async () => {
      // A candle may end just now; the next one is the newest then.
      if (!(await card.textContent())!.includes('still growing')) { await tile.getByTestId('fp-hint').press('Enter'); grown = await now(); }
      return (await now()) !== grown;
    }, { timeout: 15_000 }).toBe(true);

    await zoom(-1, 'true');
    await expect(card).toHaveCount(0);
    await shot(page, 'candle-all-open');
  });

  test('opened for one stock: its own footprint first, normal candles where nothing is recorded, my own charts untouched', async ({ page, request }) => {
    await page.setViewportSize({ width: 1536, height: 864 });
    await enter(page, request, INSIDE!);
    await grantIntelligence(request, await accessToken(page));
    await page.goto('/intelligence?view=footprint&stock=TESTONE');
    await passDisciplineGate(page);
    const first = tiles(page).first();
    await expect(first).toHaveAttribute('data-key', 'NSE:TESTONE');
    await expect(first).toHaveAttribute('data-rows', 'true');
    expect(Number(await first.getAttribute('data-recorded'))).toBeGreaterThan(0);
    await expect(page.getByTestId('fp-of-stock')).toHaveAttribute('data-stock', 'TESTONE');
    // A change here is not kept as a choice of the person.
    await first.getByRole('button', { name: '1m', exact: true }).click();
    await expect(first).toHaveAttribute('data-minutes', '1');
    expect(await page.evaluate(() => localStorage.getItem('startova.footprint'))).toBeNull();
    await page.getByRole('button', { name: 'My own charts' }).click();
    await expect(tiles(page)).toHaveCount(4);
    await expect(tiles(page).first()).toHaveAttribute('data-minutes', '5');

    // A name nobody knows is said so, and nothing is drawn for it.
    await page.goto('/intelligence?view=footprint&stock=NOSUCH');
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).getByTestId('fp-empty')).toContainText('not recorded');
  });

  test('on a phone: one chart at a time, the others one tap away', async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enter(page, request, INSIDE!);
    await grantIntelligence(request, await accessToken(page));
    await chooseShares(page);
    await page.goto('/intelligence?view=footprint');
    await passDisciplineGate(page);
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toHaveAttribute('data-rows', 'true');
    await expect(page.getByTestId('fp-estimated')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await shot(page, 'phone');
    const chart = (await tiles(page).first().locator('[data-chart-engine="vela"]').boundingBox())!;
    await page.mouse.move(chart.x + 200, chart.y + 150);
    for (let i = 0; i < 16 && (await tiles(page).first().getAttribute('data-rows')) === 'true'; i++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(150); }
    await page.mouse.click(chart.x + 200, chart.y + 150);
    await expect(page.getByTestId('fp-candle')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await shot(page, 'phone-candle');
    await page.getByRole('group', { name: 'Your charts' }).getByRole('button', { name: /TESTONE.*BSE/ }).click();
    await expect(tiles(page).first()).toHaveAttribute('data-key', 'BSE:TESTONE');
  });

  test('every subscriber gets in, and nobody without the subscription', async ({ page, request, browser }) => {
    // Without a login.
    for (const path of [...DATA, '/footprint/access']) expect((await ask(request, null, path)).status(), path).toBe(401);
    // The recorder's own address is not reachable through the website.
    expect((await request.get('/feed/footprint/status')).status()).toBe(404);

    // No subscription: the locked page, and closed routes.
    await enter(page, request, INSIDE_NO_PLAN!);
    let token = await accessToken(page);
    for (const path of DATA) { const r = await ask(request, token, path); expect(r.status(), path).toBe(403); expect((await r.json()).reason).toBe('no_sentinel'); }
    expect(await (await ask(request, token, '/footprint/access')).json()).toEqual({ available: false, reason: 'subscription' });
    await page.goto('/intelligence?view=footprint');
    await passDisciplineGate(page);
    await expect(page.getByTestId('intel-locked')).toBeVisible();
    await expect(page.getByTestId('footprint')).toHaveCount(0);
    // The question about trading rules may come after the page; it is answered before the picture.
    await page.waitForTimeout(2_500);
    await passDisciplineGate(page);
    await page.getByTestId('intel-locked').click({ position: { x: 5, y: 5 } });
    await shot(page, 'locked');

    // Somebody who has just got the subscription: the view is there by itself, beside the others.
    const other = await (await browser.newContext()).newPage();
    const person = newPerson('fp-customer');
    await registerAndVerify(other, person);
    await enterAs(other, person.email, person.password);
    token = await accessToken(other);
    expect(await (await ask(request, token, '/footprint/access')).json()).toEqual({ available: false, reason: 'subscription' });
    await grantIntelligence(request, token);
    expect(await (await ask(request, token, '/footprint/access')).json()).toEqual({ available: true });
    for (const path of DATA) expect((await ask(request, token, path)).status(), path).toBe(200);
    await other.goto('/intelligence');
    await passDisciplineGate(other);
    const views = other.getByRole('navigation', { name: 'View' });
    await expect(views.getByRole('link')).toHaveText(['Stage', 'List', 'Agents', 'Institutional Traders', 'Footprint', 'In motion']);
    await expect(views.getByRole('link', { name: 'Stage' })).toHaveAttribute('aria-current', 'page');
    await views.getByRole('link', { name: 'Footprint' }).click();
    await expect(tiles(other).first()).toHaveAttribute('data-rows', 'true');
    // The other views still open for them.
    for (const path of ['/workstation/stage', '/workstation/agents', '/workstation/market']) expect((await ask(request, token, path)).status(), path).toBe(200);
    await views.getByRole('link', { name: 'List' }).click();
    await expect(other).toHaveURL(/view=list/);
    await views.getByRole('link', { name: 'Agents' }).click();
    await expect(other).toHaveURL(/view=agents/);
  });
});

async function enterAs(page: Page, email: string, password: string) {
  if (page.url().startsWith('http') && await page.evaluate(() => !!(sessionStorage.getItem('startova_token') ?? localStorage.getItem('startova_token')))) return;
  await page.goto('/login');
  await page.getByLabel(/^Email/).first().fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /^(Sign|Log) in$/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await accessToken(page);
}

const SAYS: Record<string, [string, RegExp]> = {
  closed: ['Market closed', /The market is closed\. This is the session of/],
  disconnected: ['Not live', /The price feed is disconnected since \d\d:\d\d\. The chart stands still/],
  auth: ['Not live', /the token was refused/],
  // The demo was stopped after the API had heard from it: the saved candles stay.
  unreachable: ['Not live', /The footprint recorder does not answer\. The chart stands still/],
};
test(`the state "${STATE}" is said on every chart`, async ({ page, request }) => {
  test.skip(!SAYS[STATE], 'the demo runs with an open market');
  await page.setViewportSize({ width: 1536, height: 864 });
  await enter(page, request, INSIDE!);
  await grantIntelligence(request, await accessToken(page));
  await page.goto('/intelligence?view=footprint');
  await passDisciplineGate(page);
  await expect(tiles(page)).toHaveCount(4);
  const [tag, text] = SAYS[STATE]!;
  for (const t of await tiles(page).all()) { await expect(t.getByTestId('fp-state')).toHaveText(tag); await expect(t.getByTestId('fp-note')).toHaveText(text); }
  await shot(page, `state-${STATE}`);
  // What is saved can still be opened, candle by candle.
  const tile = tiles(page).first(), box = (await tile.locator('[data-chart-engine="vela"]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 16 && (await tile.getAttribute('data-rows')) === 'true'; i++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(150); }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(tile.getByTestId('fp-candle-sums')).toBeVisible();
  await shot(page, `state-${STATE}-candle`);
});
