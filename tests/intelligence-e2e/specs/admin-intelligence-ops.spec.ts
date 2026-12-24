import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * PR E: the Intelligence Operations page in the standalone admin console,
 * against a RUNNING isolated stack (admin E2E_ADMIN_URL, default
 * http://localhost:3101, proxying to the API on 4100). Nothing is stubbed.
 *
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD  a throwaway operator on that stack
 *
 * It proves: signed out is 401, a customer is refused, the console proxy needs
 * an operator session; an operator reaches the page from the sidebar, it shows
 * the API's own numbers, says the customer Sentinel workspace is retired,
 * carries no customer ids or emails, and offers no control.
 */
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

test.describe('Intelligence Operations (admin only)', () => {
  test('guards: no token is 401, a customer is refused, the console proxy needs a session', async ({ page, request }) => {
    const anon = await request.get(`${API}/admin/intelligence-ops`);
    expect(anon.status()).toBe(401);

    const person = newPerson('intelops');
    await registerAndVerify(page, person);
    const token = await accessToken(page);
    const customer = await request.get(`${API}/admin/intelligence-ops`, { headers: { Authorization: `Bearer ${token}` } });
    expect([401, 403]).toContain(customer.status());

    const proxyAnon = await request.get(`${ADMIN}/api/proxy/intelligence-ops`, { maxRedirects: 0 });
    expect([307, 401]).toContain(proxyAnon.status());
    if (proxyAnon.status() === 307) expect(proxyAnon.headers()['location']).toContain('/login');
  });

  test('an operator sees how Intelligence runs and what is left of the retired workspace', async ({ page }) => {
    test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');

    await page.goto(`${ADMIN}/login`);
    await page.locator('input[type="email"]').fill(OP_EMAIL);
    await page.locator('input[type="password"]').fill(OP_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));

    // Reachable from the sidebar, not only by URL.
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/proxy/intelligence-ops') && r.request().method() === 'GET'),
      page.getByRole('link', { name: 'Intelligence operations', exact: true }).first().click(),
    ]);
    await page.waitForURL(/\/intelligence-ops$/);
    expect(res.status()).toBe(200);
    const ops = await res.json();
    expect(Object.keys(ops).sort()).toEqual(['generatedAt', 'livePush', 'pins', 'runs', 'scan', 'sentinelRetirement', 'switches']);

    const root = page.getByTestId('intelligence-ops');
    await expect(root).toBeVisible();

    // Switches are the API's own; this stack runs retired (SENTINEL_CUSTOMER_SURFACE unset).
    expect(ops.switches.customerSentinel).toBe('retired');
    const switches = page.getByTestId('intelligence-ops-switches');
    await expect(switches.getByText('Retired', { exact: true })).toBeVisible();
    await expect(switches.getByText(ops.switches.structureScan ? 'On' : 'Off', { exact: true }).first()).toBeVisible();

    // Numbers on the page are the API's numbers.
    const metrics = page.getByTestId('intelligence-ops-metrics');
    await expect(metrics).toContainText(ops.scan.symbols.toLocaleString('en-IN'));
    await expect(metrics).toContainText(ops.runs.last24h.total.toLocaleString('en-IN'));
    await expect(page.getByTestId('intelligence-ops-run')).toHaveCount(ops.runs.recent.length);
    expect(ops.runs.recent.length).toBeLessThanOrEqual(20);

    const retirement = page.getByTestId('intelligence-ops-retirement');
    await expect(retirement).toContainText(ops.sentinelRetirement.legacyRows.watchSessions.toLocaleString('en-IN'));
    const carry = page.getByTestId('intelligence-ops-carry-over');
    await expect(carry).toContainText(ops.sentinelRetirement.carryOver.toPin > 0 ? `${ops.sentinelRetirement.carryOver.toPin} watches of ${ops.sentinelRetirement.carryOver.customersToPin} customers` : 'Nothing is left to carry over');

    // Counts only: no customer ids, emails or symbols leave the API.
    const raw = JSON.stringify(ops);
    expect(raw).not.toMatch(/userId|@example\.com|"symbol"/);

    // Read only: no buttons at all on the page.
    await expect(root.getByRole('button')).toHaveCount(0);

    await page.screenshot({ path: 'test-results/intelligence-ops.png', fullPage: true });
  });
});
