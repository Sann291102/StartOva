import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * PR D: the customer AI Sentinel workspace is retired into StartOva
 * Intelligence (owner decision 2026-12-21). Against a RUNNING isolated stack,
 * nothing stubbed, with SENTINEL_CUSTOMER_SURFACE unset (retired).
 *
 * It proves:
 *   - a subscriber opening /sentinel lands on /intelligence; the sidebar no
 *     longer lists AI Sentinel; the top bar's shortcut opens Intelligence;
 *   - the customer Sentinel routes answer 410 with where the feature went,
 *     still 401 when signed out, and spend no quota;
 *   - a customer without the plan still reaches the plans on /sentinel (the
 *     plan unlocks Intelligence), and the page no longer offers retired
 *     features;
 *   - Intelligence keeps working for the subscriber (access says yes);
 *   - with E2E_CARRY_EMAIL / E2E_CARRY_PASSWORD / E2E_CARRY_PINS, a customer
 *     whose watches were carried over by scripts/sentinel-carry-over.ts sees
 *     those symbols under "My watch" on the evidence panel.
 */
const CARRY_EMAIL = process.env.E2E_CARRY_EMAIL ?? '';
const CARRY_PASSWORD = process.env.E2E_CARRY_PASSWORD ?? '';
const CARRY_PINS = (process.env.E2E_CARRY_PINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

async function subscriber(page: Page, tag: string) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  const redeem = await page.request.post(`${API}/entitlements/redeem`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { code: 'startovasetup100' },
  });
  expect(redeem.status(), await redeem.text()).toBeLessThan(300);
  return { token, person };
}

test.describe.configure({ mode: 'serial' });

test('a subscriber is sent from /sentinel to Intelligence, and Sentinel has left the sidebar', async ({ page }) => {
  test.setTimeout(180_000);
  const { token } = await subscriber(page, 'retired');

  await page.goto('/sentinel');
  await passDisciplineGate(page);
  await expect(page).toHaveURL(/\/intelligence/, { timeout: 30_000 });
  await expect(page.getByTestId('intel-screen')).toBeVisible({ timeout: 60_000 });

  const nav = page.getByRole('navigation').first();
  await expect(nav.getByRole('link', { name: /Intelligence/ }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'AI Sentinel' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Open Intelligence' })).toHaveAttribute('href', '/intelligence');

  const access = await page.request.get(`${API}/workstation/access`, { headers: { Authorization: `Bearer ${token}` } });
  expect(access.status()).toBe(200);
  expect((await access.json()).allowed).toBe(true);

  // The pages that used to link to or embed Sentinel still build and load, and none calls a retired route.
  const retiredCalls: string[] = [];
  page.on('request', (r) => {
    if (/\/api\/(sentinel|sentinel-py)\//.test(r.url()) || /:4100\/(sentinel|sentinel-py)\//.test(r.url())) retiredCalls.push(r.url());
  });
  for (const path of ['/trade', '/notifications', '/settings/how-to-use', '/settings/subscription', '/backtesting', '/community']) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByText(/Module not found|Unhandled Runtime Error/)).toHaveCount(0);
  }
  await expect(page.locator('main')).toBeVisible();
  expect(retiredCalls, retiredCalls.join('\n')).toEqual([]);
});

test('customer Sentinel routes answer 410 with where the feature went', async ({ page }) => {
  test.setTimeout(180_000);
  const { token } = await subscriber(page, 'retired-api');
  const auth = { Authorization: `Bearer ${token}` };

  const usageBefore = await page.request.get(`${API}/entitlements/me`, { headers: auth });
  const before = usageBefore.ok() ? JSON.stringify(await usageBefore.json()) : null;

  for (const [method, path] of [
    ['get', '/sentinel/journal'],
    ['post', '/sentinel/observe'],
    ['get', '/sentinel/observations'],
    ['get', '/sentinel-py/watch'],
    ['post', '/sentinel-py/watch'],
    ['get', '/sentinel-py/strategies'],
  ] as const) {
    const res = await page.request[method](`${API}${path}`, { headers: auth, data: method === 'post' ? {} : undefined });
    expect(res.status(), `${method.toUpperCase()} ${path}`).toBe(410);
    const body = await res.json();
    expect(body.movedTo).toBe('/intelligence');
    expect(String(body.message)).toContain('StartOva Intelligence');

    const anon = await page.request[method](`${API}${path}`, { data: method === 'post' ? {} : undefined });
    expect(anon.status(), `signed out ${method.toUpperCase()} ${path}`).toBe(401);
  }

  // A retired route is turned away before the quota guard, so nothing is counted.
  const usageAfter = await page.request.get(`${API}/entitlements/me`, { headers: auth });
  if (before !== null && usageAfter.ok()) expect(JSON.stringify(await usageAfter.json())).toBe(before);
});

test('a customer without the plan still reaches the plans, which no longer offer retired features', async ({ page }) => {
  test.setTimeout(180_000);
  await registerAndVerify(page, newPerson('noplan'));
  await page.goto('/sentinel');
  await passDisciplineGate(page);
  await expect(page.getByRole('heading', { name: 'A second set of eyes on the market.' })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/sentinel/);
  await expect(page.getByText('This plan unlocks StartOva Intelligence')).toBeVisible();
  for (const gone of ['Your own strategy, watched for you', 'It watches your behaviour too', 'It reaches you when the tab is closed']) {
    await expect(page.getByText(gone)).toHaveCount(0);
  }
});

test('carried-over watches show as pins on the evidence panel', async ({ page }) => {
  test.skip(!CARRY_EMAIL || !CARRY_PASSWORD || CARRY_PINS.length === 0, 'needs E2E_CARRY_EMAIL, E2E_CARRY_PASSWORD and E2E_CARRY_PINS');
  test.setTimeout(180_000);
  const login = await page.request.post(`${API}/auth/login`, { data: { email: CARRY_EMAIL, password: CARRY_PASSWORD } });
  expect(login.status(), await login.text()).toBeLessThan(300);
  const token = (await login.json()).accessToken as string;
  const pins = await page.request.get(`${API}/workstation/pins`, { headers: { Authorization: `Bearer ${token}` } });
  expect(pins.status()).toBe(200);
  const symbols = ((await pins.json()).pins as { symbol: string }[]).map((p) => p.symbol);
  for (const s of CARRY_PINS) expect(symbols).toContain(s);

  await page.goto('/#auth');
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: /^Sign in$/ }) });
  await form.getByLabel('Email address').fill(CARRY_EMAIL);
  await form.getByLabel('Password', { exact: true }).fill(CARRY_PASSWORD);
  await form.getByRole('button', { name: /^Sign in$/ }).click();
  await page.waitForURL((u) => !u.hash.includes('auth'), { timeout: 30_000 });
  await page.goto('/intelligence');
  await passDisciplineGate(page);
  const watch = page.getByTestId('intel-evidence-pins');
  await expect(watch).toBeVisible({ timeout: 60_000 });
  for (const s of CARRY_PINS) await expect(watch.getByRole('button', { name: s, exact: true })).toBeVisible();
});
