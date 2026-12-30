import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * M5 phase 4: the customer paper autopilot (owner decision O-C), against a
 * RUNNING isolated stack. Nothing is stubbed. Two stages, one per setting of
 * the API's PAPER_AUTOPILOT switch:
 *
 *   E2E_AUTOPILOT=off   the API runs with PAPER_AUTOPILOT off (the default)
 *   E2E_AUTOPILOT=on    the API runs with PAPER_AUTOPILOT=on
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD  a throwaway operator (grants Intelligence access, reads the paper book)
 *
 * Paper only: no step here, and no code path behind it, reaches a broker.
 * The journey starts the autopilot and pauses it again; whether the zone
 * agent then opens a paper trade depends on the market and the platform
 * switches, and is not asserted.
 */
const STAGE = process.env.E2E_AUTOPILOT ?? '';
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });
const LIMITS = { capitalAllocationPct: 10, riskPerTradePct: 0.5, maxOpenPositions: 1, maxOrdersPerDay: 3, maxLossPerDay: 5000 };

async function operatorLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.locator('input[type="email"]').fill(OP_EMAIL);
  await page.locator('input[type="password"]').fill(OP_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

async function status(request: APIRequestContext, token: string) {
  const res = await request.get(`${API}/paper-autopilot`, auth(token));
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}

test.describe('Paper autopilot (M5 phase 4)', () => {
  test('off: hidden from customers; pause and withdraw still answer', async ({ page, request }) => {
    test.skip(STAGE !== 'off', 'E2E_AUTOPILOT=off only');
    expect((await request.get(`${API}/paper-autopilot`)).status()).toBe(401);

    const person = newPerson('autopilot-off');
    await registerAndVerify(page, person);
    const token = await accessToken(page);
    expect((await request.get(`${API}/paper-autopilot`, auth(token))).status()).toBe(404);
    expect((await request.post(`${API}/paper-autopilot/consent`, { ...auth(token), data: { termsVersion: 'autopilot-terms-v2' } })).status()).toBe(404);
    expect((await request.put(`${API}/paper-autopilot/limits`, { ...auth(token), data: LIMITS })).status()).toBe(404);
    expect((await request.post(`${API}/paper-autopilot/start`, auth(token))).status()).toBe(404);
    // Risk-reducing actions never disappear behind the switch.
    expect((await request.post(`${API}/paper-autopilot/pause`, auth(token))).status()).toBe(201);
    expect((await request.post(`${API}/paper-autopilot/withdraw`, auth(token))).status()).toBe(201);
  });

  test('on: terms, limits, start, pause, withdraw; own account only; admins see it', async ({ browser, page, request }) => {
    test.skip(STAGE !== 'on', 'E2E_AUTOPILOT=on only');
    test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');

    const a = newPerson('autopilot-a');
    await registerAndVerify(page, a);
    const tokenA = await accessToken(page);

    // Without Intelligence access: the status says so, and nothing can be switched on.
    let s = await status(request, tokenA);
    expect(s.access.allowed).toBe(false);
    expect(s.paperOnly).toBe(true);
    expect((await request.post(`${API}/paper-autopilot/consent`, { ...auth(tokenA), data: { termsVersion: s.terms.version } })).status()).toBe(403);

    // An operator grants Intelligence access from the console (reason + expiry, audited).
    const opCtx = await browser.newContext();
    const op = await opCtx.newPage();
    await operatorLogin(op);
    const grant = await op.request.post(`${ADMIN}/api/proxy/intelligence-access/grant`, {
      data: { email: a.email, reason: 'Autopilot journey, throwaway account', expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
    });
    expect(grant.status(), await grant.text()).toBeLessThan(300);

    // Owner decision 2026-12-30: Intelligence access is all it takes; there is no add-on to hold or to buy.
    s = await status(request, tokenA);
    expect(s.access.allowed).toBe(true);
    expect(JSON.stringify(s)).not.toMatch(/add-?on/i);
    expect(s.consent.current).toBe(false);
    expect(s.running).toBe(false);
    // Order of steps is enforced: no limits and no start before the terms.
    expect((await request.put(`${API}/paper-autopilot/limits`, { ...auth(tokenA), data: LIMITS })).status()).toBe(409);
    expect((await request.post(`${API}/paper-autopilot/start`, auth(tokenA))).status()).toBe(409);
    expect((await request.post(`${API}/paper-autopilot/consent`, { ...auth(tokenA), data: { termsVersion: 'autopilot-terms-v1' } })).status()).toBe(400);

    // The screen: agree to the terms, then save limits, then start, through the real UI.
    await page.goto('/intelligence?view=agents');
    await passDisciplineGate(page);
    const panel = page.getByTestId('intel-autopilot');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('intel-autopilot-terms')).toContainText('No real money is used');
    await expect(panel.getByRole('button', { name: 'Agree' })).toBeDisabled();
    await expect(panel.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/legal/privacy');
    await panel.getByRole('checkbox').check();
    await panel.getByRole('button', { name: 'Agree' }).click();
    await expect(panel.getByTestId('intel-autopilot-limits')).toBeVisible();

    // Out of bounds is refused by the server, whatever the form allows.
    expect((await request.put(`${API}/paper-autopilot/limits`, { ...auth(tokenA), data: { ...LIMITS, capitalAllocationPct: 50 } })).status()).toBe(400);
    expect((await request.put(`${API}/paper-autopilot/limits`, { ...auth(tokenA), data: { ...LIMITS, riskPerTradePct: 0.3 } })).status()).toBe(400);

    await expect(panel.getByRole('button', { name: 'Start, save your limits first' })).toBeDisabled();
    await panel.getByLabel('Open paper trades at once').fill('2');
    await panel.getByRole('button', { name: 'Save limits' }).click();
    await expect.poll(async () => (await status(request, tokenA)).mandate?.maxOpenPositions).toBe(2);
    await panel.getByRole('button', { name: 'Start autopilot' }).click();
    await expect(panel.getByTestId('intel-autopilot-status')).toHaveAttribute('data-running', 'yes');
    await panel.screenshot({ path: 'test-results/m5-autopilot-running.png' });

    // The customer view carries no stock, price, level or result.
    s = await status(request, tokenA);
    expect(s.running).toBe(true);
    expect(JSON.stringify(s)).not.toMatch(/entryPrice|stopPrice|targetPrice|realizedPnl|symbol/);

    // Another customer reads only their own autopilot and cannot start it without access.
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    const b = newPerson('autopilot-b');
    await registerAndVerify(pageB, b);
    const tokenB = await accessToken(pageB);
    const sb = await status(request, tokenB);
    expect(sb.running).toBe(false);
    expect(sb.mandate).toBeNull();
    expect((await request.post(`${API}/paper-autopilot/start`, auth(tokenB))).status()).toBe(403);
    // B's pause touches nothing of A's.
    expect((await request.post(`${API}/paper-autopilot/pause`, auth(tokenB))).status()).toBe(201);
    expect((await status(request, tokenA)).running).toBe(true);

    // Admins see the customer's autopilot profile in the paper book; the console cannot create one.
    const book = await op.request.get(`${ADMIN}/api/proxy/execution/zone-book?days=7`);
    expect(book.status()).toBe(200);
    const meA = await (await request.get(`${API}/auth/me`, auth(tokenA))).json();
    expect(JSON.stringify(await book.json())).toContain(`autopilot-${meA.id}`);
    const reserved = await op.request.post(`${ADMIN}/api/proxy/execution/profiles`, {
      data: { name: `autopilot-${meA.id}`, agent: 'zone-structure', symbol: 'NSE_FNO_STOCKS', accountUserId: meA.id, accountScope: 'USER_PAPER', reason: 'Should be refused' },
    });
    expect(reserved.status()).toBe(400);

    // Pause, then withdraw, through the screen.
    await panel.getByRole('button', { name: 'Pause autopilot' }).click();
    await expect(panel.getByTestId('intel-autopilot-status')).toHaveAttribute('data-running', 'no');
    await panel.getByRole('button', { name: 'Withdraw consent' }).click();
    await expect(panel.getByTestId('intel-autopilot-terms')).toBeVisible();
    await expect(panel.getByRole('checkbox')).not.toBeChecked();
    s = await status(request, tokenA);
    expect(s.consent.given).toBe(false);
    expect(s.running).toBe(false);
    await page.screenshot({ path: 'test-results/m5-autopilot.png', fullPage: false });

    // Over the write limit: 429.
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await request.post(`${API}/paper-autopilot/pause`, auth(tokenB))).status());
    expect(codes).toContain(429);

    await ctxB.close();
    await opCtx.close();
  });
});
