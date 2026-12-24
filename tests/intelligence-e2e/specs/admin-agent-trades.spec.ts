import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, passDisciplineGate } from './helpers';

/**
 * An agent's paper trade, from setup to exit, on a RUNNING isolated stack.
 * Nothing is stubbed in the API: the real scanner finds the setup, the real
 * Trader CEO and gates decide, the real order engine fills, and the real
 * position manager exits. The PRICES are TEST DATA from
 * `support/test-data-bridge.mjs`, because the real market does not produce a
 * setup, or hit a stop, on request.
 *
 * Needs: the API with DHAN_LIVE_URL on the test bridge, AUTONOMOUS_OBSERVER_ENABLED,
 * AUTONOMOUS_ENGINE_ENABLED and SQUARE_OFF_SWEEP_ENABLED=true, TRADER_CEO_MODE=active, armed
 * autonomous-brain profiles for NIFTY and BANKNIFTY on one consenting customer
 * account (new for each run: the journey sets its daily limits and then takes a
 * loss, and after a few runs the daily loss limit rightly stops the agent), market
 * hours, and:
 *
 *   E2E_TEST_BRIDGE_URL                          e.g. http://127.0.0.1:4610
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD   console operator
 *   E2E_HOLDER_EMAIL / E2E_HOLDER_PASSWORD       the account the agent trades
 *   E2E_CUSTOMER_EMAIL / E2E_CUSTOMER_PASSWORD   a customer with no agent
 *   E2E_ADMIN_USER_EMAIL / E2E_ADMIN_USER_PASSWORD  a web user with isAdmin
 *   E2E_ADMIN_API_TOKEN                          the stack's operator token
 */
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const BRIDGE = process.env.E2E_TEST_BRIDGE_URL ?? '';
const env = (k: string) => process.env[k] ?? '';
const NAME = 'Intelligence Trading Agent';
/** The brain's pass runs every 60 s. */
const ONE_PASS = 90_000;

async function login(request: APIRequestContext, who: string): Promise<string> {
  const res = await request.post(`${API}/auth/login`, { data: { email: env(`E2E_${who}_EMAIL`), password: env(`E2E_${who}_PASSWORD`) } });
  expect(res.status(), await res.text()).toBeLessThan(300);
  const body = await res.json();
  return body.accessToken ?? body.token ?? body.access_token;
}
const bearer = (t: string) => ({ headers: { Authorization: `Bearer ${t}` } });

async function openConsole(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.locator('input[type="email"]').fill(env('E2E_OPERATOR_EMAIL'));
  await page.locator('input[type="password"]').fill(env('E2E_OPERATOR_PASSWORD'));
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

test.describe.serial('Agent paper trades, end to end (TEST DATA prices)', () => {
  test.skip(!BRIDGE || !env('E2E_OPERATOR_EMAIL') || !env('E2E_HOLDER_EMAIL'), 'the TEST DATA bridge or accounts are not configured');

  test('guards: 401 without a token, refused for a customer, nothing leaks into their own list', async ({ request }) => {
    const customer = await login(request, 'CUSTOMER');
    for (const path of ['positions', 'agent-activity']) {
      expect((await request.get(`${API}/admin/execution/${path}`)).status()).toBe(401);
      const asCustomer = await request.get(`${API}/admin/execution/${path}`, { headers: { Authorization: `Bearer ${customer}`, 'x-admin-token': env('E2E_ADMIN_API_TOKEN') } });
      expect(asCustomer.status()).toBe(403);
    }
    expect(await (await request.get(`${API}/sim/positions`, bearer(customer))).json()).toEqual([]);
  });

  test('the open trade is on every positions screen, with its agent; the refused one is not a trade', async ({ page, request }) => {
    await request.post(`${BRIDGE}/test/move?symbol=NIFTY&points=0`);
    await openConsole(page);
    await page.goto(`${ADMIN}/agent-trades`);
    const row = page.getByRole('row').filter({ has: page.locator('[data-testid="agent-position"][data-symbol="NIFTY"]') });
    await expect(row).toBeVisible({ timeout: ONE_PASS });
    await expect(row).toContainText(NAME);
    await expect(row).toContainText('Monitoring');
    await expect(row).toContainText('Pattern Recognition Agent');
    await expect(row).toContainText('Trader CEO, then the execution gates');
    await expect(row).toContainText(env('E2E_HOLDER_EMAIL'));

    // The same verdict, two outcomes. BANKNIFTY got TRADE and was refused.
    const nifty = page.getByRole('row').filter({ has: page.locator('[data-testid="agent-opportunity"][data-symbol="NIFTY"][data-stage="OPEN"]') }).first();
    await expect(nifty).toContainText('Trader CEO: Trade');
    const refused = page.getByRole('row').filter({ has: page.locator('[data-testid="agent-opportunity"][data-symbol="BANKNIFTY"]') }).first();
    await expect(refused.getByTestId('agent-opportunity')).toHaveAttribute('data-stage', 'REFUSED', { timeout: ONE_PASS });
    await expect(refused).toContainText('Trader CEO: Trade');
    await expect(refused).toContainText('No order');
    await expect(refused).toContainText('Refused by the execution gates');
    await expect(refused).toContainText('below the 2:1');
    await expect(page.getByRole('row').filter({ has: page.locator('[data-testid="agent-position"][data-symbol="BANKNIFTY"]') })).toHaveCount(0);
    await page.screenshot({ path: 'test-results/agent-trades-open.png', fullPage: true });

    // Same numbers on every surface: console list, trade ledger, the holder's own account.
    const op = await page.request.get(`${ADMIN}/api/proxy/execution/positions`);
    const [listed] = ((await op.json()) as Array<Record<string, unknown>>).filter((p) => p.symbol === 'NIFTY');
    const activity = await (await page.request.get(`${ADMIN}/api/proxy/execution/agent-activity?hours=24`)).json();
    expect(activity.funnel.openNow).toBe(1);
    const holder = await login(request, 'HOLDER');
    const [own] = await (await request.get(`${API}/sim/positions`, bearer(holder))).json();
    expect(own).toMatchObject({ symbol: listed.contractSymbol, quantity: listed.quantity, avgPrice: listed.entryPrice, agent: { id: 'autonomous-brain', name: NAME } });

    // The two console screens that said "no position" now list it.
    await page.goto(`${ADMIN}/orders`);
    await expect(page.getByText(listed.contractSymbol as string).first()).toBeVisible();
    await expect(page.getByText(NAME).first()).toBeVisible();
    await page.goto(`${ADMIN}/execution`);
    await expect(page.getByText(listed.contractSymbol as string).first()).toBeVisible();
  });

  test('the account holder sees whose position it is; Intelligence shows verdict outcomes to admins only', async ({ page, request }) => {
    await page.goto('/?auth=signin#auth');
    await page.getByLabel('Email address').fill(env('E2E_HOLDER_EMAIL'));
    await page.getByLabel('Password', { exact: true }).fill(env('E2E_HOLDER_PASSWORD'));
    await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL((u) => u.pathname !== '/');
    await page.goto('/portfolio?view=positions');
    await passDisciplineGate(page);
    await expect(page.getByRole('table', { name: 'Open positions' }).getByText('Agent', { exact: true }).first()).toHaveAttribute('title', new RegExp(`${NAME}, monitoring`));
    await page.screenshot({ path: 'test-results/portfolio-agent-position.png' });

    const admin = await login(request, 'ADMIN_USER');
    const customer = await login(request, 'CUSTOMER');
    const read = async (t: string) => (await request.get(`${API}/workstation/agents/autonomous/trader-ceo`, bearer(t))).json();
    const forAdmin = await read(admin);
    expect(forAdmin.afterVerdict.find((v: { symbol: string }) => v.symbol === 'NIFTY')).toMatchObject({ verdict: 'TRADE', stage: 'OPEN' });
    expect(forAdmin.afterVerdict.find((v: { symbol: string }) => v.symbol === 'BANKNIFTY')).toMatchObject({ verdict: 'TRADE', stage: 'REFUSED' });
    expect(JSON.stringify(forAdmin.findings)).toContain('not an order');
    const forCustomer = await read(customer);
    expect(forCustomer).toMatchObject({ findings: [], findingsWithheld: true, afterVerdict: null });
    const agents = await (await request.get(`${API}/workstation/agents`, bearer(customer))).json();
    expect(agents.find((a: { name: string }) => a.name === 'autonomous-brain').detail).toBeNull();
  });

  test('with no price the position stays open and unpriced; the stop then closes it on screen', async ({ page, request }) => {
    test.setTimeout(300_000);
    await openConsole(page);
    await page.goto(`${ADMIN}/agent-trades`);
    const row = page.getByRole('row').filter({ has: page.locator('[data-testid="agent-position"][data-symbol="NIFTY"]') });
    await expect(row).toBeVisible();

    await request.post(`${BRIDGE}/test/outage?on=1`);
    // No price: shown as unknown, never as zero.
    await expect(row.getByTestId('agent-position-price')).toHaveText('–', { timeout: 20_000 });
    await request.post(`${BRIDGE}/test/move?symbol=NIFTY&points=-80`);
    await request.post(`${BRIDGE}/test/outage?on=0`);
    await expect(row).toHaveCount(0, { timeout: ONE_PASS });
    // The counts below follow the list at once, not on their own timer.
    await expect(page.getByRole('row').filter({ has: page.getByTestId('agent-row-autonomous-brain') })).toContainText('Completed', { timeout: 2_500 });
    const closed = page.getByRole('row').filter({ has: page.locator('[data-testid="agent-opportunity"][data-symbol="NIFTY"][data-stage="CLOSED"]') }).first();
    await expect(closed).toBeVisible({ timeout: 15_000 });
    await expect(closed).toContainText('Position closed');
    await expect(closed).toContainText('exit: stop');
    await page.screenshot({ path: 'test-results/agent-trades-closed.png', fullPage: true });

    const holder = await login(request, 'HOLDER');
    const orders = await (await request.get(`${API}/sim/orders`, bearer(holder))).json();
    const exit = orders.find((o: { side: string }) => o.side === 'SELL');
    expect(exit).toMatchObject({ source: 'AGENT', agentName: NAME, role: 'EXIT', exitReason: 'STOP', status: 'FILLED' });
    expect(await (await request.get(`${API}/sim/positions`, bearer(holder))).json()).toEqual([]);
  });

  test('the halt shows as halted and can be lifted from the console', async ({ page }) => {
    await openConsole(page);
    await page.goto(`${ADMIN}/execution`);
    await page.getByRole('button', { name: 'Halt new entries' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Halt new entries' }).click();
    await expect(page.getByTestId('entries')).toHaveText('Halted');
    await page.getByRole('button', { name: 'Allow new entries' }).click();
    await page.getByLabel('Reason').fill('Journey is over');
    await page.getByRole('dialog').getByRole('button', { name: 'Allow new entries' }).click();
    await expect(page.getByTestId('entries')).toHaveText('Allowed');
  });
});
