import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, registerAndVerify } from './helpers';

/**
 * "Open in Footprints", the picker and the operator's page, through the real browser,
 * API and database. Prices are TEST DATA from `test-feed.mjs`; the footprints are TEST
 * DATA too, made by the real recorder and collector:
 *
 *   npm run footprint:demo -w @startova/market-data-service -- 4641
 *
 * with the API's FOOTPRINT_FEED_URL pointing at it. The demo collects one expiry of NIFTY
 * at one strike on each side of 10,100; the other contracts wait until somebody opens them.
 * E2E_FOOTPRINT_OPEN=1 says that this stack has it. The operator's part needs
 * E2E_OPERATOR_EMAIL, E2E_OPERATOR2_EMAIL and E2E_OPERATOR_PASSWORD as admin-console does.
 */
test.skip(process.env.E2E_FOOTPRINT_OPEN !== '1', 'E2E_FOOTPRINT_OPEN is not set: this stack records no footprint.');
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };

/** A signed-in person whose trading rules are set, so that no window opens in between. */
async function person(page: Page, request: APIRequestContext, tag: string, subscriber = true) {
  await registerAndVerify(page, newPerson(tag));
  const token = await accessToken(page), headers = { Authorization: `Bearer ${token}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 390, maxTrades: 20, maxLoss: 500_000 } })).status()).toBe(200);
  if (subscriber) await grantIntelligence(request, token);
  return { headers };
}
const button = (page: Page) => page.getByTestId('open-footprints').getByRole('button');
const opened = (page: Page) => page.getByTestId('fp-opened');
const tile = (page: Page) => page.getByTestId('fp-tile');
const time = (page: Page, name: string) => page.getByRole('group', { name: 'Time of one candle' }).or(page.getByRole('radiogroup', { name: 'Time of one candle' })).getByText(name, { exact: true });
/** The expiries of the test feed: the demo has the same ones. */
const expiries = async (page: Page) => ((await (await page.request.get('/feed/optionchain/expirylist?symbol=NIFTY')).json()) as { expiries: string[] }).expiries;

test('an index opens its future with the time of the chart, and says that an index has no trades', async ({ page, request }) => {
  await person(page, request, 'fpindex');
  await page.goto('/trade?symbol=NIFTY');
  await time(page, '15m').click();
  await expect(button(page)).toHaveText('Open in Footprints');
  await expect(button(page)).toBeEnabled();
  await shot(page, 'open-1-trade');
  await button(page).click();

  await expect(page).toHaveURL(/\/intelligence\?view=footprint&key=NSE_FNO%3ANIFTY-TEST-FUT&time=15m/);
  await expect(opened(page)).toHaveAttribute('data-state', 'RECORDING');
  await expect(opened(page)).toContainText('NIFTY itself is an index and has no trades');
  await expect(opened(page)).toContainText(/minutes are saved/);
  await expect(tile(page)).toHaveCount(1);
  await expect(tile(page)).toHaveAttribute('data-key', 'NSE_FNO:NIFTY-TEST-FUT');
  await expect(tile(page)).toHaveAttribute('data-minutes', '15');
  await expect.poll(async () => Number(await tile(page).getAttribute('data-recorded'))).toBeGreaterThan(5);
  await expect(page.locator('[data-chart-engine="vela"] canvas').first()).toBeVisible();
  await shot(page, 'open-2-index');

  // The address is enough: a reload shows the same, and My own charts leads away from it.
  await page.reload();
  await expect(tile(page)).toHaveAttribute('data-minutes', '15');
  await page.getByRole('button', { name: 'My own charts' }).click();
  await expect(tile(page)).toHaveCount(4);
  await expect(page).not.toHaveURL(/key=/);
});

test('an option that is not collected is asked for once and begins to record', async ({ page, request }) => {
  const { headers } = await person(page, request, 'fpoption');
  const third = (await expiries(page))[2]!, key = `NSE_FNO:NIFTY-${third.replaceAll('-', '')}-10250-PE`;
  const stand = async () => (await (await page.request.get(`${API}/footprint/instrument?key=${key}&time=5m`, { headers })).json()) as { collected: boolean; canStart: boolean; coverageState: string };
  const before = await stand();
  await page.goto(`/trade?symbol=NIFTY&strike=10250&type=PE&expiry=${third}`);
  await time(page, '5m').click();
  await expect(button(page)).toBeEnabled();
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/footprint/open')) sent.push(r.postData() ?? ''); });
  await button(page).dblclick();
  await expect(opened(page)).toHaveAttribute('data-key', key);
  expect(sent).toHaveLength(1);
  // The browser names what the chart shows, and never an id of the provider.
  expect(JSON.parse(sent[0]!)).toEqual({ symbol: 'NIFTY', expiry: third, strike: 10250, side: 'PE', time: '5m' });
  await expect(opened(page)).toHaveAttribute('data-collected', 'true');
  await expect(opened(page)).toContainText('10,250 Put');
  await expect(opened(page)).toHaveAttribute('data-state', 'RECORDING', { timeout: 30_000 });
  await expect.poll(async () => Number(await tile(page).getAttribute('data-recorded')), { timeout: 30_000 }).toBeGreaterThan(0);
  await shot(page, 'open-3-option');
  // On a second run of the same demo it is collected from the first one.
  if (!before.collected) expect(before).toMatchObject({ canStart: true, coverageState: 'NOT_COLLECTED' });
  expect(await stand()).toMatchObject({ collected: true, canStart: false });
  await page.getByRole('button', { name: 'Its future' }).click();
  await expect(tile(page)).toHaveAttribute('data-key', 'NSE_FNO:NIFTY-TEST-FUT');
});

test('a share keeps one hour; a day becomes one hour, and that is said', async ({ page, request }) => {
  await person(page, request, 'fpshare');
  await page.goto('/trade?symbol=TESTTWO');
  await time(page, '1H').click();
  await button(page).click();
  await expect(tile(page)).toHaveAttribute('data-key', 'NSE:TESTTWO');
  await expect(tile(page)).toHaveAttribute('data-minutes', '60');
  await expect(opened(page)).not.toContainText('one hour at most');
  await page.goto('/trade?symbol=TESTTWO');
  await time(page, '1D').click();
  await button(page).click();
  await expect(tile(page)).toHaveAttribute('data-minutes', '60');
  await expect(opened(page)).toContainText('one hour at most');
});

test('what has no footprint stays on its chart with the reason; a fault can be tried again', async ({ page, request }) => {
  await person(page, request, 'fpnone');
  await page.goto('/trade?symbol=SENSEX');
  await button(page).click();
  await expect(page.getByTestId('open-footprints-error')).toContainText('There is no footprint of SENSEX');
  await expect(page).toHaveURL(/\/trade\?symbol=SENSEX/);

  // The API is away: the chart stays, the button offers another try, and that one works when it is back.
  await page.goto('/trade?symbol=TESTONE');
  await page.route('**/footprint/open', (r) => r.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ statusCode: 502, message: 'The footprint recorder does not answer right now. Try again in a moment.' }) }));
  await button(page).click();
  await expect(page.getByTestId('open-footprints-error')).toContainText('does not answer right now');
  await expect(button(page)).toHaveText('Try again: Open in Footprints');
  await expect(page).toHaveURL(/\/trade\?symbol=TESTONE/);
  await page.unroute('**/footprint/open');
  await button(page).click();
  await expect(tile(page)).toHaveAttribute('data-key', 'NSE:TESTONE');

  // A key that nobody lists is said so, with a way back, and no chart is drawn for it.
  await page.goto('/intelligence?view=footprint&key=NSE_FNO:NOSUCH-JAN2027-FUT&time=5m');
  await expect(page.getByTestId('fp-not-opened')).toContainText('no footprint');
  await expect(tile(page)).toHaveCount(0);
});

test('the picker finds a contract by words with a comma, starts it, and the choice stays', async ({ page, request }) => {
  await person(page, request, 'fppick');
  await page.goto('/intelligence?view=footprint');
  await expect(tile(page)).toHaveCount(4);
  await tile(page).nth(1).getByRole('button', { name: /^Change the instrument/ }).click();
  const pick = page.getByRole('dialog', { name: 'Choose an instrument' });
  const found = pick.getByTestId('fp-found').getByRole('button');
  // Without a word: what is collected. 10,050 to 10,150, calls and puts.
  await expect(found.first()).toContainText('Recording');
  await pick.getByLabel('Search instruments').fill('NIFTY 10,300 ce');
  await expect(found).toHaveCount(3);
  await expect(found.first()).toContainText('10,300 Call');
  await shot(page, 'open-4-picker');
  const key = (await found.nth(1).getAttribute('data-key'))!;
  await found.nth(1).click();
  await expect(pick).toBeHidden();
  await expect(tile(page).nth(1)).toHaveAttribute('data-key', key);
  await page.reload();
  await expect(tile(page).nth(1)).toHaveAttribute('data-key', key);

  // The lists lead from the underlying to the expiry and the strike.
  await tile(page).nth(2).getByRole('button', { name: /^Change the instrument/ }).click();
  await expect(pick.getByLabel('Expiry')).toBeDisabled();
  await pick.getByLabel('Underlying').selectOption('NIFTY');
  await pick.getByLabel('Expiry').selectOption({ index: 1 });
  await pick.getByLabel('Strike').selectOption('10100');
  await pick.getByLabel('Option side').selectOption('PE');
  await expect(found).toHaveCount(1);
  await pick.getByLabel('Search instruments').fill('nosuch');
  await expect(pick.getByTestId('fp-none')).toBeVisible();
});

test('the button is there on a phone and in the record of a stock, and leads somebody without a pass to the offer', async ({ page, request, browser }) => {
  await person(page, request, 'fpphone');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/trade?symbol=TESTONE');
  await expect(button(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await button(page).click();
  await expect(tile(page)).toHaveAttribute('data-key', 'NSE:TESTONE');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, 'open-5-phone');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/intelligence?symbol=TESTTWO');
  await button(page).click();
  await expect(tile(page)).toHaveAttribute('data-key', 'NSE:TESTTWO');

  const other = await (await browser.newContext()).newPage();
  const { headers } = await person(other, request, 'fpfree', false);
  expect((await other.request.post(`${API}/footprint/open`, { headers, data: { symbol: 'NIFTY', time: '5m' } })).status()).toBe(403);
  await other.goto('/trade?symbol=NIFTY');
  await button(other).click();
  await expect(other).toHaveURL(/\/intelligence$/);
});

test.describe('the operator', () => {
  const OWNER = process.env.E2E_OPERATOR_EMAIL ?? '', SECOND = process.env.E2E_OPERATOR2_EMAIL ?? '', PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';
  test.skip(!OWNER || !SECOND || !PASSWORD, 'the operators of this stack are not set');
  const signIn = async (page: Page, email: string) => {
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('navigation', { name: 'Main', exact: true })).toBeVisible({ timeout: 30_000 });
    await page.goto(`${ADMIN}/footprints`);
    await expect(page.getByTestId('footprints')).toBeVisible();
  };
  const number = (page: Page, kind: string, what: string) => async () => Number((await page.getByTestId(`fp-${kind}-${what}`).textContent())!.replace(/\D/g, ''));
  /** One change: its button, the reason, and yes. */
  const change = async (page: Page, press: () => Promise<void>, yes: string, reason = 'A browser journey') => {
    await press();
    const ask = page.getByRole('dialog');
    await ask.getByLabel('Reason').fill(reason);
    await ask.getByRole('button', { name: yes, exact: true }).click();
    await expect(ask).toBeHidden();
  };

  test('sees the collection, stops options without touching the futures, and keeps the list of shares', async ({ page }) => {
    await signIn(page, OWNER);
    await expect.poll(number(page, 'FUTURE', 'active')).toBe(2);
    await expect.poll(number(page, 'OPTION', 'active')).toBeGreaterThanOrEqual(6);
    const shares = await number(page, 'SHARE', 'active')();
    await expect(page.getByText('TEST DATA')).toBeVisible();
    await shot(page, 'open-6-operator');

    await change(page, () => page.getByRole('button', { name: 'Stop Options' }).click(), 'Stop it');
    await expect.poll(number(page, 'OPTION', 'active'), { timeout: 30_000 }).toBe(0);
    expect(await number(page, 'FUTURE', 'active')()).toBe(2);
    expect(await number(page, 'SHARE', 'active')()).toBe(shares);
    await change(page, () => page.getByRole('button', { name: 'Start Options' }).click(), 'Collect them');
    await expect.poll(number(page, 'OPTION', 'active'), { timeout: 30_000 }).toBeGreaterThanOrEqual(6);

    // Wider options are asked for at once.
    const six = await number(page, 'OPTION', 'active')();
    await page.getByLabel('Expiries, index').fill('2');
    await change(page, () => page.getByRole('button', { name: 'Change the breadth' }).click(), 'Change it');
    await expect.poll(number(page, 'OPTION', 'active'), { timeout: 30_000 }).toBeGreaterThan(six);
    await page.getByLabel('Expiries, index').fill('1');
    await change(page, () => page.getByRole('button', { name: 'Change the breadth' }).click(), 'Change it');

    const list = page.getByTestId('fp-shares');
    await change(page, () => list.getByRole('button', { name: 'Take TESTTHREE off the list' }).click(), 'Take it off');
    await expect(list.locator('[data-share="TESTTHREE"]')).toHaveCount(0);
    await expect.poll(number(page, 'SHARE', 'active'), { timeout: 30_000 }).toBe(shares - 1);
    const add = async (symbol: string) => { await page.getByLabel('Symbol of a share').fill(symbol); await page.getByRole('button', { name: 'Add', exact: true }).click(); };
    await change(page, () => add('testthree'), 'Add it');
    await expect(list.locator('[data-share="TESTTHREE"]')).toHaveCount(1);
    // What is no share is refused with the reason, and the list stays.
    await add('NOSUCHSHARE');
    const ask = page.getByRole('dialog');
    await ask.getByLabel('Reason').fill('A browser journey');
    await ask.getByRole('button', { name: 'Add it', exact: true }).click();
    await expect(ask).toContainText('not on the list of shares');
    await ask.getByRole('button', { name: 'Go back' }).click();

    // It is written down, with the reason.
    const log = (await (await page.request.get(`${ADMIN}/api/proxy/audit-log?hours=1`)).json()) as { rows: Array<{ metadata: { action?: string; reason?: string } | null }> };
    expect(log.rows.filter((r) => r.metadata?.action?.includes('/footprint/') && r.metadata.reason === 'A browser journey').length).toBeGreaterThanOrEqual(6);
  });

  test('another operator sees it and can change nothing', async ({ page }) => {
    await signIn(page, SECOND);
    await expect.poll(number(page, 'FUTURE', 'active')).toBe(2);
    await expect(page.getByRole('button', { name: /^(Stop|Start) / })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change the breadth' })).toHaveCount(0);
    const refused = await page.request.post(`${ADMIN}/api/proxy/footprint/settings`, { data: { options: false, reason: 'not mine to change' } });
    expect(refused.status()).toBe(403);
  });
});
