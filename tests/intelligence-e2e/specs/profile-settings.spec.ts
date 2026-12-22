import { expect, test } from '@playwright/test';
import { API, accessToken, grantPlan, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Task 2: Profile shows identity, account status and purchased services;
 * Settings keeps security, notifications, preferences, appearance, privacy
 * and application configuration, with no responsibility on both. Against a
 * RUNNING isolated stack (web and API from this branch, real Postgres),
 * nothing stubbed.
 */

// A real 1x1 PNG; the page re-encodes it before upload.
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test('Profile holds identity and plans; Settings holds security and preferences', async ({ page, context }) => {
  test.setTimeout(300_000);
  const person = newPerson('profile');
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  const me = (await (await page.request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: string };

  // ── Identity, for a new free account ──────────────────────────────────
  await page.goto('/profile');
  await passDisciplineGate(page);
  await expect(page.getByTestId('profile-page')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('profile-email')).toHaveText(person.email);
  await expect(page.getByTestId('profile-name')).toHaveText(`${person.firstName} ${person.lastName}`);
  await expect(page.getByTestId('profile-account-id')).toHaveText(me.id);
  await expect(page.getByTestId('profile-status')).toContainText('Active');
  await expect(page.getByTestId('profile-identity').getByText('Verified', { exact: true })).toBeVisible();
  // The discipline gate can open late; its handler answers it inside this wait.
  await expect(page.getByTestId('profile-free')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('profile-payments')).toContainText('No payments yet.');
  await expect(page.getByRole('heading', { name: 'Billing details' })).toBeVisible();

  // ── Picture: chosen, resized in the browser, stored, shown ────────────
  await expect(page.getByTestId('profile-initials')).toBeVisible();
  await page.getByTestId('avatar-input').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await expect(page.getByText('Picture updated.')).toBeVisible();
  await expect(page.getByTestId('profile-avatar')).toBeVisible();
  const stored = (await (await page.request.get(`${API}/account/avatar`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { mime: string };
  expect(['image/webp', 'image/jpeg']).toContain(stored.mime);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByTestId('profile-initials')).toBeVisible();

  // ── Name ──────────────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Edit name' }).click();
  await page.getByLabel('First name').fill('Asha');
  await page.getByLabel('Last name').fill('Rao');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByTestId('profile-name')).toHaveText('Asha Rao');
  await page.reload();
  await expect(page.getByTestId('profile-name')).toHaveText('Asha Rao', { timeout: 60_000 });

  // ── A plan, as the server decides it ──────────────────────────────────
  await grantPlan(page.request, token, 'intelligence');
  await page.reload();
  const plan = page.locator('[data-testid="profile-plan"][data-plan="intelligence"][data-state="active"]');
  await expect(plan).toBeVisible({ timeout: 60_000 });
  await expect(plan.getByTestId('plan-remaining')).toHaveText(/^(29|30) days?/);
  await expect(plan.getByTestId('plan-renewal')).toContainText('Granted by StartOva');
  await expect(page.getByTestId('profile-history')).toContainText('Active');

  // ── Settings no longer carries identity, plans or billing ─────────────
  await page.goto('/settings/preferences');
  await passDisciplineGate(page);
  const settingsNav = page.getByRole('navigation').filter({ has: page.getByRole('link', { name: /Appearance/ }) }).first();
  await expect(settingsNav.getByRole('link', { name: /Security/ })).toBeVisible({ timeout: 60_000 });
  await expect(settingsNav.getByRole('link', { name: /^Subscription/ })).toHaveCount(0);
  await expect(settingsNav.getByRole('link', { name: /^Billing/ })).toHaveCount(0);

  // Preferences now holds the learning level.
  await expect(page.getByRole('heading', { name: 'Learning level' })).toBeVisible();
  // The account's saved level is filled in from the session; choose only after it has been.
  await expect(page.getByLabel('Experience level')).toHaveValue('beginner');
  await page.getByLabel('Experience level').selectOption('intermediate');
  await expect(page.getByLabel('Experience level')).toHaveValue('intermediate');
  await page.getByRole('button', { name: 'Save learning level' }).click();
  await expect(page.getByText('Saved to your account.')).toBeVisible();
  const after = (await (await page.request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { experienceLevel: string };
  expect(after.experienceLevel).toBe('intermediate');

  // Security keeps password and sessions; identity is not repeated there.
  await page.goto('/settings/account');
  await expect(page.getByRole('heading', { name: 'Security', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: /Change password/ })).toBeVisible();
  await expect(page.getByText('Profile photo')).toHaveCount(0);
  await expect(page.getByLabel('Experience level')).toHaveCount(0);

  // Old links land on the matching Profile section.
  await page.goto('/settings/subscription');
  await expect(page).toHaveURL(/\/profile#subscriptions$/, { timeout: 60_000 });
  await page.goto('/settings/billing?card=added');
  await expect(page).toHaveURL(/\/profile\?card=added#billing$/, { timeout: 60_000 });
  await expect(page.getByText('Card saved.')).toBeVisible({ timeout: 60_000 });

  // Signed out, Profile is not shown: the routing guard sends the visitor to
  // the landing page, and nothing of the account appears.
  await context.clearCookies();
  await page.evaluate(() => {
    sessionStorage.clear();
    localStorage.clear();
  });
  await page.goto('/profile');
  await expect(page).not.toHaveURL(/\/profile/, { timeout: 60_000 });
  await expect(page.getByTestId('profile-page')).toHaveCount(0);
  await expect(page.getByText(person.email)).toHaveCount(0);
});
