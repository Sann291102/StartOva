import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * StartOva Intelligence, M5 phase 3: the add-on gate, against a RUNNING
 * isolated stack. Two stages, because the point is what happens when the
 * gate is switched on:
 *
 *   E2E_ACCESS_STAGE=before  API runs with the gate OFF. Creates an existing
 *                            Sentinel subscriber and writes the throwaway
 *                            account to E2E_LEGACY_FILE.
 *   E2E_ACCESS_STAGE=after   API restarted with INTELLIGENCE_ADDON_GATE=on and
 *                            a cutoff between the two stages. Proves:
 *     1-2. the existing subscriber keeps access, at no charge (no checkout anywhere);
 *     3.   a new Sentinel subscriber is refused with "addon_required" on every route;
 *     4.   an operator grants and revokes from the admin console, with a reason
 *          and an expiry, and each change is in the audit log;
 *     6.   turning the gate on revoked nobody who had access before it.
 *
 * Also: 401 without a token, a customer cannot reach the admin routes, and a
 * change without a valid reason or expiry is refused (400). Nothing is stubbed.
 *
 * Each "after" run leaves an admin grant on the existing subscriber (admin
 * changes are append-only history), so run "before" again for a fresh one.
 */

const STAGE = process.env.E2E_ACCESS_STAGE ?? '';
const LEGACY_FILE = process.env.E2E_LEGACY_FILE ?? '';
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

async function login(request: APIRequestContext, email: string, password: string): Promise<string> {
  const res = await request.post(`${API}/auth/login`, { data: { email, password } });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()).accessToken;
}

async function access(request: APIRequestContext, token: string) {
  const res = await request.get(`${API}/workstation/access`, auth(token));
  expect(res.status()).toBe(200);
  return res.json();
}

async function redeemSentinel(request: APIRequestContext, token: string) {
  const r = await request.post(`${API}/entitlements/redeem`, { ...auth(token), data: { code: 'startovasetup100' } });
  expect(r.status(), await r.text()).toBeLessThan(300);
  expect((await r.json()).capabilities).toContain('sentinel');
}

async function operatorLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.locator('input[type="email"]').fill(OP_EMAIL);
  await page.locator('input[type="password"]').fill(OP_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

test.describe('StartOva Intelligence access (M5 phase 3)', () => {
  test('before: an existing Sentinel subscriber, with the gate off', async ({ page, request }) => {
    test.skip(STAGE !== 'before', 'E2E_ACCESS_STAGE=before only');
    expect(LEGACY_FILE, 'E2E_LEGACY_FILE must name a scratch file').not.toBe('');
    const person = newPerson('m5-legacy');
    await registerAndVerify(page, person);
    const token = await accessToken(page);
    expect(await access(request, token)).toMatchObject({ allowed: false, reason: 'no_sentinel', gate: 'off' });
    await redeemSentinel(request, token);
    expect(await access(request, token)).toMatchObject({ allowed: true, reason: 'sentinel', gate: 'off', checkout: 'not_available' });
    expect((await request.get(`${API}/workstation/agents`, auth(token))).status()).toBe(200);
    // A throwaway example.com account on the isolated stack, kept for the second stage.
    writeFileSync(LEGACY_FILE, JSON.stringify({ email: person.email, password: person.password }));
  });

  test('after: the gate is on; existing keeps access, new needs the add-on, admins grant and revoke', async ({ browser, request }) => {
    test.skip(STAGE !== 'after', 'E2E_ACCESS_STAGE=after only');
    test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');
    test.setTimeout(420_000);
    const legacy = JSON.parse(readFileSync(LEGACY_FILE, 'utf8')) as { email: string; password: string };

    // ---- 401 without a token, on the data routes and the access route
    expect((await request.get(`${API}/workstation/access`)).status()).toBe(401);
    expect((await request.get(`${API}/workstation/agents`)).status()).toBe(401);

    // ---- rules 1, 2, 6: the existing subscriber keeps access after the switch, at no charge
    const legacyToken = await login(request, legacy.email, legacy.password);
    const before = await access(request, legacyToken);
    expect(before).toMatchObject({ allowed: true, reason: 'existing_sentinel', gate: 'on', checkout: 'not_available' });
    for (const path of ['agents', 'core', 'market', 'evidence/RELIANCE', 'chart/RELIANCE', 'pins']) {
      expect((await request.get(`${API}/workstation/${path}`, auth(legacyToken))).status(), path).toBe(200);
    }

    // ---- rule 3: a new Sentinel subscriber needs the add-on
    const ctxN = await browser.newContext();
    const pageN = await ctxN.newPage();
    const fresh = newPerson('m5-new');
    await registerAndVerify(pageN, fresh);
    const newToken = await accessToken(pageN);
    await redeemSentinel(request, newToken);
    expect(await access(request, newToken)).toMatchObject({ allowed: false, reason: 'addon_required', gate: 'on', checkout: 'not_available' });
    for (const path of ['agents', 'market', 'chart/RELIANCE', 'pins']) {
      const res = await request.get(`${API}/workstation/${path}`, auth(newToken));
      expect(res.status(), path).toBe(403);
      expect(await res.text()).toContain('addon_required');
    }
    // The locked view says why, and offers no checkout or plan link.
    await pageN.goto('/intelligence');
    await passDisciplineGate(pageN);
    const locked = pageN.getByTestId('intel-locked');
    await expect(locked).toBeVisible();
    await expect(locked).toHaveAttribute('data-reason', 'addon_required');
    await expect(pageN.getByTestId('intel-locked-reason')).toContainText('not on sale yet');
    await expect(locked.getByRole('link')).toHaveCount(0);
    await expect(locked.getByRole('button')).toHaveCount(0);

    // ---- admin routes: a customer cannot reach them
    expect((await request.get(`${API}/admin/intelligence-access?email=${encodeURIComponent(fresh.email)}`)).status()).toBe(401);
    expect([401, 403]).toContain((await request.post(`${API}/admin/intelligence-access/grant`, { ...auth(newToken), data: { email: fresh.email, reason: 'self grant attempt', expiresAt: new Date(Date.now() + 86_400_000).toISOString() } })).status());

    // ---- rule 4: an operator grants from the console, with a reason and an expiry
    const ctxOp = await browser.newContext();
    const op = await ctxOp.newPage();
    await operatorLogin(op);
    await op.getByRole('link', { name: 'Intelligence Access', exact: true }).first().click();
    await op.waitForURL(/\/intelligence-access$/);
    await op.getByTestId('intel-access-email').fill(fresh.email);
    await op.getByRole('button', { name: 'Look up' }).click();
    const decision = op.getByTestId('intel-access-decision');
    await expect(decision).toHaveAttribute('data-reason', 'addon_required');
    // Buttons stay disabled until the reason is long enough.
    await op.getByTestId('intel-access-reason').fill('short');
    await expect(op.getByTestId('intel-access-grant')).toBeDisabled();
    // The API refuses a bad reason or a past expiry even when the page is bypassed.
    const bad = await op.request.post(`${ADMIN}/api/proxy/intelligence-access/grant`, { data: { email: fresh.email, reason: 'short', expiresAt: new Date(Date.now() + 86_400_000).toISOString() } });
    expect(bad.status()).toBe(400);
    const past = await op.request.post(`${ADMIN}/api/proxy/intelligence-access/grant`, { data: { email: fresh.email, reason: 'Beta tester, journey', expiresAt: new Date(Date.now() - 86_400_000).toISOString() } });
    expect(past.status()).toBe(400);

    await op.getByTestId('intel-access-reason').fill('Beta tester for the M5 journey');
    await op.getByTestId('intel-access-grant').click();
    await expect(op.getByTestId('intel-access-done')).toContainText('granted');
    await expect(decision).toHaveAttribute('data-reason', 'admin_grant');
    await expect(op.getByTestId('intel-access-history-row')).toHaveCount(1);
    await op.screenshot({ path: test.info().outputPath('m5-access-admin.png'), fullPage: true });

    expect(await access(request, newToken)).toMatchObject({ allowed: true, reason: 'admin_grant' });
    expect((await request.get(`${API}/workstation/agents`, auth(newToken))).status()).toBe(200);
    await pageN.reload();
    await passDisciplineGate(pageN);
    await expect(pageN.getByTestId('intel-screen')).toBeVisible();

    // ---- rule 4: revoke the existing subscriber; it wins over their Sentinel access
    await op.getByTestId('intel-access-email').fill(legacy.email);
    await op.getByRole('button', { name: 'Look up' }).click();
    await expect(decision).toHaveAttribute('data-reason', 'existing_sentinel');
    await op.getByTestId('intel-access-reason').fill('Journey check: revoke wins over Sentinel');
    await op.getByTestId('intel-access-revoke').click();
    await expect(decision).toHaveAttribute('data-reason', 'admin_revoked');
    expect(await access(request, legacyToken)).toMatchObject({ allowed: false, reason: 'admin_revoked' });
    expect((await request.get(`${API}/workstation/agents`, auth(legacyToken))).status()).toBe(403);
    // Lift it again so the account is left as it was found (grant until tomorrow).
    await op.getByTestId('intel-access-reason').fill('Journey check: restore access');
    await op.getByTestId('intel-access-grant').click();
    await expect(decision).toHaveAttribute('data-reason', 'admin_grant');

    // ---- the audit log names each change
    const audit = await op.request.get(`${ADMIN}/api/proxy/audit?hours=1&limit=200`);
    expect(audit.status()).toBe(200);
    const events = ((await audit.json()) as Array<{ eventType: string; metadata?: { reason?: string; actorEmail?: string } }>).filter((e) => e.eventType.startsWith('intelligence.access.'));
    const reasons = events.map((e) => e.metadata?.reason);
    expect(reasons).toEqual(expect.arrayContaining(['Beta tester for the M5 journey', 'Journey check: revoke wins over Sentinel', 'Journey check: restore access']));
    expect(events.every((e) => e.metadata?.actorEmail === OP_EMAIL)).toBe(true);

    await ctxOp.close();
    await ctxN.close();
  });
});
