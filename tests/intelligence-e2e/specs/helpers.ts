import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

export const API = process.env.E2E_API_URL || 'http://localhost:4100';

/** Fictional, per-run account. example.com only. */
export function newPerson(tag: string) {
  const id = randomUUID().slice(0, 8);
  return {
    firstName: 'E2E',
    lastName: tag,
    email: `e2e-intel-${tag}-${id}@example.com`,
    // Generated per run for a throwaway account on an isolated database.
    password: `E2e-${id}-pw9`,
  };
}

async function fillDisciplineGate(page: Page) {
  // Scoped to the modal: a busy page (prices on the Intelligence screen) has other "1,000"-like buttons.
  const modal = page.getByRole('dialog').filter({ hasText: 'Your trading rules' });
  await modal.getByRole('button', { name: '1 hour', exact: true }).click();
  await modal.getByRole('button', { name: '3', exact: true }).first().click();
  await modal.getByRole('button', { name: '₹10,000', exact: true }).click();
  await modal.getByRole('button', { name: 'Save my rules' }).click();
}

const gateHandled = new WeakSet<Page>();

/**
 * Same discipline gate as billing-e2e: an existing feature, filled the way a user would.
 * The gate can open seconds after the page (it waits for the session to load), so it is
 * also answered whenever it appears in front of a later action.
 */
export async function passDisciplineGate(page: Page) {
  const dialog = page.getByText('Your trading rules');
  if (!gateHandled.has(page)) {
    gateHandled.add(page);
    // The modal itself (role=dialog), so the handler only fires while it is open.
    const modal = page.getByRole('dialog').filter({ hasText: 'Your trading rules' });
    await page.addLocatorHandler(
      modal,
      async () => {
        await fillDisciplineGate(page);
        await modal.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {});
      },
      { noWaitAfter: true },
    );
  }
  // The handler answers it: it runs before auto-waiting assertions too, so filling it here
  // as well would race the handler and wait for buttons the handler already closed.
  if (await dialog.isVisible({ timeout: 4000 }).catch(() => false)) {
    await expect(dialog).toBeHidden({ timeout: 30_000 });
  }
}

/** Sign up through the real form and verify through the link the server produced. */
export async function registerAndVerify(page: Page, person: ReturnType<typeof newPerson>) {
  await page.goto('/?auth=signup#auth');
  const form = page.locator('form').filter({ has: page.getByText('Confirm password') });
  await form.getByLabel('First name').fill(person.firstName);
  await form.getByLabel('Last name').fill(person.lastName);
  await form.getByLabel('Email address').fill(person.email);
  await form.getByLabel('Password', { exact: true }).fill(person.password);
  await form.getByLabel('Confirm password').fill(person.password);
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/verify-email\?sent=1/);
  const link = page.getByRole('link', { name: /verification link/i });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible();
}

/** The bearer token the web app stored for this session. */
export async function accessToken(page: Page): Promise<string> {
  const token = await page.evaluate(
    () => sessionStorage.getItem('startova_token') ?? localStorage.getItem('startova_token'),
  );
  if (!token) throw new Error('No access token in the browser session; is the user signed in?');
  return token;
}

/**
 * Give this account StartOva Intelligence for 30 days, the way an operator
 * would: `POST /entitlements/admin/subscriptions` behind the operator token.
 *
 * Replaces the public setup code these journeys used to redeem; that code was
 * retired on 2026-12-22. The operator token is the isolated stack's own
 * (`E2E_ADMIN_API_TOKEN`), never a shared or production one.
 */
export async function grantIntelligence(request: APIRequestContext, token: string): Promise<void> {
  await grantPlan(request, token, 'intelligence');
}

/** Same operator grant for any plan code (e.g. a legacy `sentinel_pro` subscriber). */
export async function grantPlan(request: APIRequestContext, token: string, planCode: string): Promise<void> {
  const adminToken = process.env.E2E_ADMIN_API_TOKEN;
  if (!adminToken) throw new Error('Set E2E_ADMIN_API_TOKEN to the isolated stack operator token.');
  const me = await request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  expect(me.status(), await me.text()).toBe(200);
  const { id: userId } = (await me.json()) as { id: string };
  const grant = await request.post(`${API}/entitlements/admin/subscriptions`, {
    headers: { 'x-admin-token': adminToken },
    data: { userId, planCode, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString() },
  });
  expect(grant.status(), await grant.text()).toBeLessThan(300);
  const caps = await request.get(`${API}/entitlements/me`, { headers: { Authorization: `Bearer ${token}` } });
  expect(((await caps.json()) as { capabilities: string[] }).capabilities).toContain('sentinel');
}

/**
 * One real question to Sentinel for this person, asked the way the API asks: at the internal service, with the stack's
 * own service token. Customers have no such route since AI Sentinel was retired. Null when the stack has no Sentinel.
 */
export async function askSentinelFor(request: APIRequestContext, token: string) {
  const sentinel = process.env.E2E_SENTINEL_URL;
  const key = process.env.E2E_SERVICE_TOKEN;
  if (!sentinel || !key) return null;
  const { id: userId } = (await (await request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: string };
  return request.post(`${sentinel}/intelligence/reason`, {
    headers: { 'x-service-token': key },
    data: { userId, symbol: 'NIFTY', timeframe: '15m', query: 'How is NIFTY structured on the 15 minute chart?' },
    timeout: 180_000,
  });
}
