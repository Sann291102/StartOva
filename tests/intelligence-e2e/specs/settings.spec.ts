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
  await expect(page.getByRole('region', { name: 'Delete account' })).toContainText('Not available');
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
