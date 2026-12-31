import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * The operator console against a RUNNING isolated stack, nothing stubbed: the frame,
 * lock and sign-out, roles, one customer, the emergency stop, and the record of it all.
 *
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD   a throwaway owner on that stack
 *   E2E_OPERATOR2_EMAIL                          a second one with the same password, whose role this journey changes
 */
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OWNER = process.env.E2E_OPERATOR_EMAIL ?? '';
const SECOND = process.env.E2E_OPERATOR2_EMAIL ?? '';
const PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';
test.skip(!OWNER || !PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');
test.use({ actionTimeout: 15_000 });

async function signIn(page: Page, email = OWNER) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main', exact: true })).toBeVisible({ timeout: 30_000 });
}
const menu = (page: Page) => page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('listitem').locator('> a');
const post = (page: Page, path: string, data: object = {}) => page.request.post(`${ADMIN}/api/proxy/${path}`, { data });
const PAGES = ['/', '/people', '/people/roles', '/intelligence-access', '/billing', '/messages', '/email-templates', '/execution', '/paper-book', '/orders', '/agent-trades', '/notebook', '/notebook?view=entries', '/notebook?view=verdicts', '/notebook?view=performance', '/intelligence-ops', '/intelligence-chart', '/ai', '/lab', '/cognition', '/learning-platform', '/system', '/price-display', '/footprints', '/audit', '/knowledge', '/rules'];

test('every page opens with its own heading, nothing breaks, and the old addresses lead somewhere', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  const broken: string[] = [];
  page.on('pageerror', (e) => broken.push(e.message));
  page.on('response', (r) => { if (r.url().includes('/api/proxy/') && r.status() >= 400) broken.push(`${r.status()} ${r.url()}`); });
  for (const path of PAGES) {
    await page.goto(`${ADMIN}${path}`);
    await expect(page.locator('main h1'), path).toHaveCount(1);
    await expect(page.locator('main h1'), path).toBeVisible();
    // What was still loading has ended, and nothing says that it could not be read.
    await expect(page.getByText(/cannot be read right now/), path).toHaveCount(0);
    expect(await page.evaluate(() => { const m = document.querySelector('main')!; return m.scrollWidth - m.clientWidth; }), `${path} is not wider than the window`).toBeLessThanOrEqual(0);
  }
  for (const [old, now] of [['/agents', '/ai'], ['/health', '/system'], ['/observability', '/system'], ['/reasoning', '/notebook']]) {
    await page.goto(`${ADMIN}${old}`);
    await expect(page).toHaveURL(`${ADMIN}${now}`);
  }
  expect(broken).toEqual([]);

  const headers = (await page.request.get(`${ADMIN}/login`)).headers();
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-frame-options']).toBe('DENY');
});

test('on a phone: what needs you, the emergency stop, and every page under More', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${ADMIN}/`);
  await expect(page.getByRole('list', { name: 'Needs you' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Emergency stop' })).toBeVisible();
  const bar = page.getByRole('navigation', { name: 'Main, phone' });
  await bar.getByRole('button', { name: 'More' }).click();
  await page.getByRole('link', { name: 'Price display' }).last().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Price display' })).toBeVisible();
  for (const path of ['/', '/people', '/execution', '/audit', '/ai', '/orders']) {
    await page.goto(`${ADMIN}${path}`);
    await expect(page.locator('main h1')).toBeVisible();
    expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, document.querySelector('main')!.scrollWidth - document.querySelector('main')!.clientWidth)), path).toBeLessThanOrEqual(0);
  }
});

test('lock keeps the place and opens nothing; sign-out ends it', async ({ page }) => {
  await signIn(page);
  await page.goto(`${ADMIN}/audit?group=signin`);
  await page.getByRole('button', { name: 'Lock' }).click();
  await expect(page.getByRole('heading', { name: 'Console locked' })).toBeVisible();
  // The locked session holds nothing that the server would accept.
  expect((await page.request.get(`${ADMIN}/api/proxy/me`)).status()).toBe(401);
  await page.goto(`${ADMIN}/people`);
  await expect(page).toHaveURL(/\/locked\?from=%2Fpeople/);
  await page.getByLabel('Password').fill('Wrong-password-1');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('That password is not right.');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Operator sign in' })).toBeVisible();
  expect((await page.request.get(`${ADMIN}/api/proxy/me`)).status()).toBe(401);
  // Only a page of the console itself is a way on.
  await page.goto(`${ADMIN}/login?from=//example.com/x`);
  await page.getByLabel('Email address').fill(OWNER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${ADMIN}/`);
});

async function customer(browser: Browser, tag: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  return { page, person, token: await accessToken(page) };
}

test('one customer: found by search, shown without positions, signed out, suspended and opened again', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { person, token } = await customer(browser, 'desk');
  const mine = () => page.request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  expect((await mine()).status()).toBe(200);
  await signIn(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox', { name: 'Search pages and customers' }).fill(person.email);
  await page.getByRole('dialog', { name: 'Search' }).getByRole('button', { name: new RegExp(person.email) }).click();
  await expect(page.getByRole('heading', { level: 1, name: person.email })).toBeVisible();
  const desk = page.getByTestId('customer');
  await expect(desk).toContainText('Counts only. Their positions stay private.');
  await expect(desk).toContainText('Account created');

  // No reason, no action: the button waits for one, and so does the server.
  const id = page.url().split('/').pop()!;
  expect((await post(page, `customers/${id}/sign-out`)).status()).toBe(400);
  expect((await mine()).status()).toBe(200);
  await desk.getByRole('button', { name: 'Sign out every device' }).click();
  const ask = page.getByRole('dialog', { name: 'Sign out every device?' });
  await expect(ask.getByRole('button', { name: 'Sign out every device' })).toBeDisabled();
  await ask.getByLabel('Reason').fill('Lost their phone, journey');
  await ask.getByRole('button', { name: 'Sign out every device' }).click();
  await expect(page.getByText('Every device is signed out.')).toBeVisible();
  expect((await mine()).status()).toBe(401);
  await expect(desk).toContainText('Lost their phone, journey');

  const login = () => page.request.post(`${API}/auth/login`, { data: { email: person.email, password: person.password } });
  expect((await login()).ok()).toBe(true);
  await desk.getByRole('button', { name: 'Suspend the account' }).click();
  await page.getByLabel('Reason').fill('TEST DATA, journey');
  await page.getByRole('button', { name: 'Suspend', exact: true }).click();
  await expect(desk.getByText(/^Suspended since/)).toContainText('TEST DATA, journey');
  expect((await login()).ok()).toBe(false);
  await desk.getByRole('button', { name: 'Open the account again' }).click();
  await page.getByLabel('Reason').fill('Journey is over');
  await page.getByRole('button', { name: 'Open the account', exact: true }).click();
  await expect(page.getByText('The account is open again.')).toBeVisible();
  expect((await login()).ok()).toBe(true);

  // Who did what and why is in the audit log, and the file can be saved.
  await page.goto(`${ADMIN}/audit?group=operators&q=${encodeURIComponent(OWNER)}`);
  const row = page.getByRole('row').filter({ hasText: 'Signed out every device' }).first();
  await expect(row).toContainText(OWNER);
  await expect(row).toContainText('Lost their phone, journey');
  await expect(page.getByRole('row').filter({ hasText: 'Customer opened' }).first()).toBeVisible();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  expect((await file).suggestedFilename()).toMatch(/^startova-audit-.*\.csv$/);
});

test('the emergency stop: at once and without a reason, lifted only with one', async ({ page }) => {
  await signIn(page);
  const state = async () => (await (await page.request.get(`${ADMIN}/api/proxy/execution/control`)).json()) as { entriesHalted: boolean };
  if ((await state()).entriesHalted) await post(page, 'execution/halt', { halted: false, reason: 'Journey starts clean' });
  // From any page: the search opens the question.
  await page.goto(`${ADMIN}/rules`);
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox', { name: 'Search pages and customers' }).fill('halt');
  await page.getByRole('dialog', { name: 'Search' }).getByRole('button', { name: /Halt new entries/ }).click();
  const ask = page.getByRole('dialog', { name: 'Halt new entries?' });
  await ask.getByRole('button', { name: 'Go back' }).click();
  expect((await state()).entriesHalted).toBe(false);
  await page.getByRole('button', { name: 'Halt new entries' }).click();
  await ask.getByRole('button', { name: 'Halt new entries' }).click();
  await expect(page.getByTestId('entries')).toHaveText('Halted');
  expect((await state()).entriesHalted).toBe(true);
  await page.goto(`${ADMIN}/`);
  await expect(page.getByRole('list', { name: 'Needs you' })).toContainText('New paper entries are halted');

  expect((await post(page, 'execution/halt', { halted: false })).status()).toBe(400);
  expect((await state()).entriesHalted).toBe(true);
  await page.getByRole('button', { name: 'Allow new entries' }).click();
  await page.getByLabel('Reason').fill('Journey is over');
  await page.getByRole('dialog').getByRole('button', { name: 'Allow new entries' }).click();
  await expect(page.getByText('New paper entries are allowed.').first()).toBeVisible();
  expect((await state()).entriesHalted).toBe(false);

  // Closing every position asks for the word itself.
  await page.goto(`${ADMIN}/execution`);
  await page.getByRole('button', { name: 'Flatten all positions' }).click();
  const flatten = page.getByRole('dialog', { name: 'Flatten all agent positions?' });
  await flatten.getByLabel('Reason').fill('Journey');
  await expect(flatten.getByRole('button', { name: 'Flatten all' })).toBeDisabled();
  await flatten.getByRole('button', { name: 'Go back' }).click();
});

test('a role opens its own pages and nothing else, and a change counts at once', async ({ page, browser }) => {
  test.skip(!SECOND, 'E2E_OPERATOR2_EMAIL not set');
  test.setTimeout(180_000);
  await signIn(page);
  await page.goto(`${ADMIN}/people/roles`);
  const role = page.getByLabel(`Role of ${SECOND}`);
  const make = async (name: string) => {
    if ((await role.inputValue()) === name.toLowerCase()) return;
    await role.selectOption({ label: name });
    await page.getByLabel('Reason').fill('Journey of the roles');
    await page.getByRole('button', { name: 'Change the role' }).click();
    await expect(page.getByText('The role is changed.')).toBeVisible();
    await expect(role).toHaveValue(name.toLowerCase());
    await page.getByRole('button', { name: 'Close message' }).click();
  };
  // Nobody changes their own role.
  await expect(page.getByLabel(`Role of ${OWNER}`)).toHaveCount(0);

  await make('Support');
  const other = await (await browser.newContext()).newPage();
  await signIn(other, SECOND);
  await expect(other.getByTestId('operator')).toContainText('Support');
  const names = async () => (await menu(other).evaluateAll((all) => all.map((a) => a.getAttribute('aria-label')))).sort();
  expect(await names()).toEqual(['Audit', 'Footprints', 'Health', 'Messages', 'Overview', 'People', 'Price display']);
  await other.goto(`${ADMIN}/billing`);
  await expect(other.getByRole('heading', { name: 'You cannot open this page' })).toBeVisible();
  const status = async (path: string, data?: object) => (data ? await post(other, path, data) : await other.request.get(`${ADMIN}/api/proxy/${path}`)).status();
  expect(await status('customers')).toBe(200);
  for (const path of ['billing/orders', 'execution/profiles', 'operators', 'intelligence-access?email=nobody@example.com']) expect(await status(path), path).toBe(403);
  for (const path of [`billing/orders/${randomUUID()}/refund`, 'users/suspend', 'users/set-admin', 'execution/halt', 'execution/flatten', 'footprint/settings', 'footprint/shares', 'footprint/shares/remove']) expect(await status(path, { email: OWNER, isAdmin: true, halted: true, reason: 'Should be refused' }), path).toBe(403);

  await make('Agents');
  await other.goto(`${ADMIN}/`);
  await expect(other.getByTestId('operator')).toContainText('Agents');
  expect(await names()).toEqual(expect.arrayContaining(['Execution', 'Orders', 'Notebook', 'Cognition']));
  expect(await names()).not.toContain('People');
  expect(await status('customers')).toBe(403);
  expect(await status('execution/profiles')).toBe(200);
  expect(await status('api-calls')).toBe(403);
  // The orders of agents, never those of customers.
  const orders = (await (await other.request.get(`${ADMIN}/api/proxy/orders?hours=168&limit=500`)).json()) as Array<Record<string, unknown>>;
  expect(orders.filter((o) => !o.executionIntentId && !o.exitOfIntentId && !o.placedByAgent)).toEqual([]);
  expect(await status(`execution/profiles/${randomUUID()}/enabled`, { enabled: true, reason: 'Should be refused' })).toBe(403);

  await make('Billing');
  expect(await status('billing/orders')).toBe(200);
  expect(await status('audit-log')).toBe(403);

  // Closed: the next click is refused.
  await page.getByRole('row').filter({ hasText: SECOND }).getByRole('button', { name: 'Close' }).click();
  await page.getByLabel('Reason').fill('Journey is over');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByText('The console is closed for them.')).toBeVisible();
  expect(await status('me')).toBe(403);
  await page.getByRole('row').filter({ hasText: SECOND }).getByRole('button', { name: 'Open' }).click();
  await page.getByLabel('Reason').fill('Journey is over');
  await page.getByRole('dialog').getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('They can sign in again.')).toBeVisible();
});

test('a copied cookie opens nothing after the lock or the sign-out it was copied before', async ({ page, browser }) => {
  for (const leave of ['lock', 'logout']) {
    await signIn(page);
    const thief = await browser.newContext();
    await thief.addCookies(await page.context().cookies(ADMIN));
    expect((await thief.request.get(`${ADMIN}/api/proxy/me`)).status()).toBe(200);
    expect((await page.request.post(`${ADMIN}/api/auth/${leave}`)).status()).toBe(200);
    expect([401, 403], leave).toContain((await thief.request.get(`${ADMIN}/api/proxy/me`)).status());
    await thief.close();
    await page.context().clearCookies();
  }
});

test('nobody else gets in: no session, a customer, or the console without its second key', async ({ page, browser, request }) => {
  const { token } = await customer(browser, 'nodesk');
  for (const path of ['me', 'attention', 'customers', 'audit-log', 'operators', 'announcements']) {
    expect((await request.get(`${API}/admin/${path}`)).status(), path).toBe(401);
    expect([401, 403], path).toContain((await request.get(`${API}/admin/${path}`, { headers: { Authorization: `Bearer ${token}` } })).status());
    expect((await page.request.get(`${ADMIN}/api/proxy/${path}`)).status(), path).toBe(401);
  }
});
