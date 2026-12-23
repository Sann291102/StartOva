import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * M4-B phase 4: the Agent Paper Book in the standalone admin console, against
 * a RUNNING isolated stack (admin E2E_ADMIN_URL, default http://localhost:3101,
 * proxying to the API on 4100). Nothing is stubbed.
 *
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD  a throwaway operator on that stack
 *   E2E_EXPECT_ZONE_ON=1                         the stack runs with ZONE_PAPER_EXECUTION=on,
 *                                                PAPER_EXECUTION_ENABLED=true and an armed zone profile
 *
 * It proves: a signed-out caller and a signed-in customer cannot read the book
 * (401/403), an operator can, the switches the page shows are the API's own,
 * and the page offers no control that opens, closes or arms anything.
 */
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

test.describe('Agent Paper Book (admin only)', () => {
  test('guards: no token is 401, a customer is refused, the console proxy needs a session', async ({ page, request }) => {
    const anon = await request.get(`${API}/admin/execution/zone-book`);
    expect(anon.status()).toBe(401);

    const person = newPerson('paperbook');
    await registerAndVerify(page, person);
    const token = await accessToken(page);
    const customer = await request.get(`${API}/admin/execution/zone-book`, { headers: { Authorization: `Bearer ${token}` } });
    expect([401, 403]).toContain(customer.status());

    // Without an operator session the console never forwards: the page guard
    // redirects to /login (307) or the proxy answers 401.
    const proxyAnon = await request.get(`${ADMIN}/api/proxy/execution/zone-book?days=30`, { maxRedirects: 0 });
    expect([307, 401]).toContain(proxyAnon.status());
    if (proxyAnon.status() === 307) expect(proxyAnon.headers()['location']).toContain('/login');
  });

  test('an operator sees the book, its switches and no trade controls', async ({ page }) => {
    test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');

    await page.goto(`${ADMIN}/login`);
    await page.locator('input[type="email"]').fill(OP_EMAIL);
    await page.locator('input[type="password"]').fill(OP_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));

    // Reachable from the sidebar, not only by URL.
    await page.getByRole('link', { name: 'Paper Book', exact: true }).first().click();
    await page.waitForURL(/\/paper-book$/);
    await expect(page.getByTestId('paper-book')).toBeVisible();

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/proxy/execution/zone-book?days=7') && r.request().method() === 'GET'),
      page.getByRole('button', { name: '7d' }).click(),
    ]);
    expect(res.status()).toBe(200);
    const book = await res.json();
    expect(book.days).toBe(7);
    expect(Object.keys(book.switches).sort()).toEqual(['anyProfileEnabled', 'entriesHalted', 'paperExecutionEnabled', 'squareOffSweep', 'timerRunning', 'zonePaperExecution']);
    expect(book.perCheck).toHaveLength(10);

    const switches = page.getByTestId('paper-book-switches');
    await expect(switches).toBeVisible();
    if (process.env.E2E_EXPECT_ZONE_ON === '1') {
      expect(book.switches).toMatchObject({ zonePaperExecution: true, paperExecutionEnabled: true, timerRunning: true, squareOffSweep: true, anyProfileEnabled: true });
      await expect(switches.getByText('running', { exact: true })).toBeVisible();
      await expect(switches.getByText('armed', { exact: true })).toBeVisible();
    }

    // Every one of the nine checks has its row; counts come from the API, never invented.
    for (const row of book.perCheck) await expect(page.getByTestId(`paper-book-check-${row.key}`)).toBeVisible();
    if (!book.summary.enoughToJudge) await expect(page.getByTestId('paper-book-sample-note')).toBeVisible();

    // Recovery is recorded on its own panel, one chip per act the ledger holds; never mixed into the refusals.
    expect(Array.isArray(book.recovery.counts) && Array.isArray(book.recovery.events)).toBe(true);
    await expect(page.getByTestId('paper-book-recovery')).toBeVisible();
    for (const c of book.recovery.counts) await expect(page.getByTestId(`paper-book-recovery-${c.checkId}`)).toBeVisible();
    const recoveryIds = ['orphan-adopted', 'orphan-booked', 'orphan-flattened', 'orphan-abandoned', 'orphan-unowned', 'carried-over'];
    for (const r of book.refusals) expect(recoveryIds).not.toContain(r.checkId);

    // Read-only: the only buttons are the window picker and per-row Trace.
    const labels = (await page.getByTestId('paper-book').getByRole('button').allInnerTexts()).map((t) => t.trim());
    for (const label of labels) expect(['7d', '30d', '90d', 'Trace']).toContain(label);

    await page.screenshot({ path: 'test-results/paper-book.png', fullPage: true });
  });
});
