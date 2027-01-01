import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/** Settings against a RUNNING isolated stack; nothing in the app is stubbed. */
test.use({ actionTimeout: 15_000 });

async function person(page: Page, tag: string) {
  const who = newPerson(tag);
  await registerAndVerify(page, who);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } })).status()).toBe(200);
  return { who, headers };
}
async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel(/email/i).first().fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/login/);
}

test('choices are kept in the account and hold on another device', async ({ page }) => {
  const { who } = await person(page, 'setchoice');
  const saved = page.getByText('Saved to your account');
  await page.goto('/settings/trading');
  await page.getByLabel('Product').selectOption('CNC');
  await expect(saved).toBeVisible();
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Appearance' }).click();
  await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: /^Light/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(saved).toBeVisible();
  await page.getByLabel('Colours', { exact: true }).selectOption('blue');
  await expect(saved).toBeVisible();
  await page.goto('/settings/notifications');
  await page.getByRole('switch', { name: 'Billing' }).uncheck();
  await expect(saved).toBeVisible();

  const context = await page.context().browser()!.newContext();
  const other = await context.newPage();
  await signIn(other, who.email, who.password);
  await other.goto('/settings/trading');
  await expect(other.getByLabel('Product')).toHaveValue('CNC');
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'light');
  await other.goto('/settings/appearance');
  await expect(other.getByLabel('Colours', { exact: true })).toHaveValue('blue');
  await other.goto('/settings/notifications');
  await expect(other.getByRole('switch', { name: 'Billing' })).not.toBeChecked();
  await context.close();
});

/** What a person chose earlier. None of it is a default, so a lost choice shows. */
const EARLIER = {
  general: { landingRoute: '/portfolio', numberFormat: 'en-US', dateFormat: 'yyyy-mm-dd', density: 'compact' },
  trading: { defaultProductType: 'CNC', defaultQuantityUnit: 'qty', defaultLots: 5, confirmBeforeOrder: true },
  notifications: { categories: { trade: true, portfolio: false, sentinel: true, research: false, learning: true, broker: false, billing: true, announcement: false }, sound: false, eodSummary: false },
  appearance: { theme: 'light', candleUp: '#2f80ed', candleDown: '#f2994a', hollowUpCandles: true, showChartGrid: false, showCrosshair: false, stageDots: 'off', dotUp: '#2f80ed', dotDown: '#f2994a' },
};
type Headers = Record<string, string>;
async function choseEarlier(page: Page, headers: Headers) {
  for (const [part, value] of Object.entries(EARLIER)) expect((await page.request.post(`${API}/auth/preferences/${part}`, { headers, data: { value } })).ok(), part).toBe(true);
}
const inAccount = async (page: Page, headers: Headers) => (await page.request.get(`${API}/auth/preferences`, { headers })).json();

/** The account is slow: its real answer is held back until `answer()`. `sent` is every choice the page tried to save. */
async function slowAccount(page: Page) {
  let answer = () => {};
  const held = new Promise<void>((done) => { answer = done; });
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/auth/preferences/')) sent.push(new URL(r.url()).pathname); });
  await page.route((url) => url.pathname.endsWith('/auth/preferences'), async (route) => { await held; await route.continue().catch(() => {}); });
  /** Opens a page and comes back when it is waiting for the account. */
  const open = async (path: string) => { await Promise.all([page.waitForRequest((r) => r.url().endsWith('/auth/preferences')), page.goto(path)]); };
  return { answer, sent, open };
}

const PAGES = [
  { path: '/settings/preferences', part: 'general', field: 'Numbers', early: 'en-IN', then: 'Date', to: 'mm-dd-yyyy', key: 'dateFormat' },
  { path: '/settings/trading', part: 'trading', field: 'Product', early: 'NRML', then: 'Lots to start with', to: '3', key: 'defaultLots' },
] as const;
for (const { path, part, field, early, then, to, key } of PAGES) {
  test(`${path}: a choice before the account has answered loses nothing`, async ({ page }) => {
    const { headers } = await person(page, 'setslow');
    await choseEarlier(page, headers);
    const account = await slowAccount(page);
    await account.open(path);
    await expect.soft(page.getByLabel(field, { exact: true })).toBeDisabled();
    // Harder than a person can: the change is made although the field is shut.
    await page.getByLabel(field, { exact: true }).selectOption(early, { force: true });
    await page.waitForTimeout(500);
    expect.soft(account.sent, 'nothing is saved over what is not known yet').toEqual([]);
    account.answer();

    await expect(page.getByLabel(field, { exact: true })).toBeEnabled();
    expect(await inAccount(page, headers)).toMatchObject(EARLIER);
    await page.getByLabel(then, { exact: true }).selectOption(to);
    await expect(page.getByText('Saved to your account')).toBeVisible();
    expect(await inAccount(page, headers)).toMatchObject({ ...EARLIER, [part]: { ...EARLIER[part], [key]: key === 'defaultLots' ? Number(to) : to } });
  });
}

test('/settings/notifications: a choice before the account has answered loses nothing', async ({ page }) => {
  const { headers } = await person(page, 'setslowmsg');
  await choseEarlier(page, headers);
  const account = await slowAccount(page);
  await account.open('/settings/notifications');
  const learning = page.getByRole('switch', { name: 'Learning' });
  await expect.soft(learning).toBeDisabled();
  await learning.click({ force: true });
  await page.waitForTimeout(500);
  expect.soft(account.sent, 'nothing is saved over what is not known yet').toEqual([]);
  account.answer();

  await expect(learning).toBeEnabled();
  await expect(page.getByRole('switch', { name: 'Portfolio' })).not.toBeChecked();
  expect(await inAccount(page, headers)).toMatchObject(EARLIER);
  await learning.uncheck();
  await expect(page.getByText('Saved to your account')).toBeVisible();
  expect(await inAccount(page, headers)).toMatchObject({ ...EARLIER, notifications: { ...EARLIER.notifications, categories: { ...EARLIER.notifications.categories, learning: false } } });
});

test('the theme in the top bar, chosen before the account has answered, keeps the candle colours', async ({ page }) => {
  const { headers } = await person(page, 'setslowtheme');
  await choseEarlier(page, headers);
  const account = await slowAccount(page);
  await account.open('/settings/preferences');
  await page.getByRole('button', { name: 'Change theme' }).click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await page.waitForTimeout(500);
  account.answer();
  await expect(page.getByLabel('Numbers', { exact: true })).toBeEnabled();
  const { appearance } = await inAccount(page, headers);
  expect({ ...appearance, theme: 'any' }).toEqual({ ...EARLIER.appearance, theme: 'any' });
});

test('without a connection the choices say so, stay shut, and come back with "Try again"', async ({ page }) => {
  const { headers } = await person(page, 'setnoline');
  await choseEarlier(page, headers);
  for (const [path, control] of [['/settings/preferences', page.getByLabel('Numbers', { exact: true })], ['/settings/trading', page.getByLabel('Product', { exact: true })], ['/settings/notifications', page.getByRole('switch', { name: 'Learning' })], ['/settings/appearance', page.getByRole('switch', { name: 'Show grid' })], ['/settings/privacy', page.getByRole('switch', { name: 'Send anonymous usage' })]] as const) {
    const account = await slowAccount(page);
    await account.open(path);
    // A real lost connection: the request leaves the page and finds no network.
    await page.context().setOffline(true);
    account.answer();
    await expect(page.getByText('Your choices could not be read right now'), path).toBeVisible();
    await expect(control, path).toBeDisabled();
    await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(control, path).toBeEnabled();
    await expect(page.getByText('Your choices could not be read right now')).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
  expect(await inAccount(page, headers)).toMatchObject(EARLIER);
});

test('a changed password signs the other device out at once and keeps this one', async ({ page }) => {
  const { who } = await person(page, 'setsecure');
  const context = await page.context().browser()!.newContext();
  const other = await context.newPage();
  await signIn(other, who.email, who.password);
  const token = await accessToken(other);
  await page.goto('/settings/account');
  await expect(page.getByRole('button', { name: /^Sign out \d other session/ })).toBeVisible();
  await page.getByLabel('Current password').fill('Not-right-1');
  await page.getByLabel('New password', { exact: true }).fill('New-only-22');
  await page.getByLabel('New password again').fill('New-only-23');
  await expect(page.getByText('The two are not the same.')).toBeVisible();
  await page.getByLabel('New password again').fill('New-only-22');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'incorrect' })).toBeVisible();
  await page.getByLabel('Current password').fill(who.password);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Your password is changed.')).toBeVisible();
  // The token of the other device is over, not only its renewal.
  expect((await other.request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(401);
  await page.goto('/settings/account');
  await expect(page.getByText('This device')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Sign out/ })).toHaveCount(0);
  await context.close();
});

test('data can be taken, what does not exist says so, and guards hold', async ({ page }) => {
  const { who, headers } = await person(page, 'settrust');
  await page.goto('/settings/privacy');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download everything (JSON)' }).click()]);
  expect(JSON.parse(await readFile((await download.path())!, 'utf8'))).toMatchObject({ profile: { email: who.email } });
  await page.getByRole('button', { name: 'Holdings (CSV)' }).click();
  await expect(page.getByText('There is nothing in this list yet')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Delete account' })).toContainText('Delete account');
  await expect(page.getByRole('button', { name: 'Delete account' })).toBeVisible();
  await page.goto('/settings/account');
  await expect(page.getByText('Two-factor authentication')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible();
  await page.goto('/settings/integrations?link=failed');
  await expect(page.getByRole('alert').filter({ hasText: 'Google was not linked' })).toBeVisible();
  await expect(page.getByText('For one-time sign-in codes')).toBeVisible();

  expect((await page.request.get(`${API}/auth/links`)).status()).toBe(401);
  expect(await (await page.request.get(`${API}/auth/links`, { headers })).json()).toEqual({ password: true, google: false, phone: null });
  // A token alone is not enough for a new way in.
  for (const path of ['google', 'phone/request']) expect((await page.request.post(`${API}/auth/links/${path}`, { headers, data: path === 'google' ? {} : { phone: '+919000000001' } })).status(), path).toBe(403);
  // A customer cannot suspend anybody.
  expect([401, 403]).toContain((await page.request.post(`${API}/admin/users/suspend`, { headers, data: { email: who.email, reason: 'TEST DATA' } })).status());
});

test('every part opens, fits a phone, and has one main heading', async ({ page }) => {
  await person(page, 'setparts');
  await page.setViewportSize({ width: 390, height: 844 });
  const parts = [['', 'Overview'], ['/account', 'Security'], ['/preferences', 'Preferences'], ['/appearance', 'Appearance'], ['/trading', 'Trading'], ['/notifications', 'Notifications'], ['/privacy', 'Privacy'], ['/integrations', 'Integrations'], ['/how-to-use', 'How to use'], ['/help', 'Help'], ['/legal', 'Legal'], ['/legal/risk-disclosure', 'Risk Disclosure'], ['/about', 'About']] as const;
  for (const [path, title] of parts) {
    await page.goto(`/settings${path}`);
    await expect(page.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
});
