import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The footprint inside StartOva Intelligence, through the real browser, API and database.
 * The packets are TEST DATA: `npm run footprint:demo -w @startova/market-data-service`,
 * with the API's FOOTPRINT_FEED_URL pointing at it.
 *
 * FOOTPRINT_INTERNAL_USERS of the API must be the two addresses of
 * E2E_FOOTPRINT_USERS ("one@example.com,two@example.com"): the first gets the
 * subscription here, the second never does. E2E_FOOTPRINT_STATE names the state the
 * demo was started in, when it is not a plain open market: closed, disconnected or auth; or unreachable, when it was stopped.
 */
const [INSIDE, INSIDE_NO_PLAN] = (process.env.E2E_FOOTPRINT_USERS ?? '').split(',').map((s) => s.trim());
const PASSWORD = 'E2e-footprint-pw9';
const STATE = process.env.E2E_FOOTPRINT_STATE ?? 'open';
const SHOTS = process.env.E2E_SHOTS;
test.skip(!INSIDE || !INSIDE_NO_PLAN, 'E2E_FOOTPRINT_USERS is not set: the API of this stack has no footprint list.');

/** The two listed addresses live as long as the throwaway database, so a second run signs in. */
async function enter(page: Page, request: APIRequestContext, email: string) {
  const known = await request.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
  if (!known.ok()) { await registerAndVerify(page, { ...newPerson('footprint'), email, password: PASSWORD }); await page.context().clearCookies(); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); }
  await enterAs(page, email, PASSWORD);
}
const ask = async (request: APIRequestContext, token: string | null, path: string) => request.get(`${API}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const tiles = (page: Page) => page.getByTestId('fp-tile');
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
    expect(await tiles(page).evaluateAll((all) => all.map((t) => t.getAttribute('data-key')))).toEqual(['NSE:TESTONE', 'BSE:TESTONE', 'NSE:TESTTWO', 'NSE:TESTTHREE']);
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
    await tiles(page).nth(3).getByRole('button', { name: /^Change the stock/ }).click();
    const pick = page.getByRole('dialog', { name: 'Choose a stock' });
    await pick.getByLabel('Search the recorded stocks').fill('four');
    await expect(pick.getByTestId('fp-found').getByRole('button')).toHaveCount(2);
    await shot(page, 'desktop-search');
    await pick.getByRole('button', { name: /TESTFOUR.*BSE/ }).click();
    await expect(tiles(page).nth(3)).toHaveAttribute('data-key', 'BSE:TESTFOUR');
    // Nothing has traded in it: it says so.
    await expect(tiles(page).nth(3).getByTestId('fp-empty')).toContainText('No footprint for TESTFOUR yet');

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
    await expect(first.getByTestId('fp-state')).toContainText('Zoom in');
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

  test('on a phone: one chart at a time, the others one tap away', async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enter(page, request, INSIDE!);
    await grantIntelligence(request, await accessToken(page));
    await page.goto('/intelligence?view=footprint');
    await passDisciplineGate(page);
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toHaveAttribute('data-rows', 'true');
    await expect(page.getByTestId('fp-estimated')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await shot(page, 'phone');
    await page.getByRole('group', { name: 'Your charts' }).getByRole('button', { name: /TESTONE.*BSE/ }).click();
    await expect(tiles(page).first()).toHaveAttribute('data-key', 'BSE:TESTONE');
  });

  test('nobody gets in without the subscription, or without being on the list', async ({ page, request, browser }) => {
    // Without a login.
    for (const path of [...DATA, '/footprint/access']) expect((await ask(request, null, path)).status(), path).toBe(401);
    // The recorder's own address is not reachable through the website.
    expect((await request.get('/feed/footprint/status')).status()).toBe(404);

    // On the list, no subscription: the locked page of today, and closed routes.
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

    // A subscriber who is not on the list: Intelligence as before, without the view.
    const other = await (await browser.newContext()).newPage();
    const person = newPerson('fp-customer');
    await registerAndVerify(other, person);
    await enterAs(other, person.email, person.password);
    token = await accessToken(other);
    await grantIntelligence(request, token);
    for (const path of DATA) { const r = await ask(request, token, path); expect(r.status(), path).toBe(403); expect((await r.json()).reason).toBe('not_open'); }
    await other.goto('/intelligence?view=footprint');
    await passDisciplineGate(other);
    const views = other.getByRole('navigation', { name: 'View' });
    await expect(views.getByRole('link')).toHaveText(['Stage', 'List', 'Agents']);
    await expect(views.getByRole('link', { name: 'Stage' })).toHaveAttribute('aria-current', 'page');
    await expect(other.getByTestId('footprint')).toHaveCount(0);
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
});
