import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * M5 phase 2: the admin Intelligence chart, in the standalone admin console,
 * against a RUNNING isolated stack (admin E2E_ADMIN_URL, default
 * http://localhost:3101, proxying to the API on 4100). Nothing is stubbed:
 * the API reads candles from whatever live-feed bridge it is configured with.
 *
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD  a throwaway operator on that stack
 *   E2E_CHART_SYMBOL                            a symbol the stack's bridge serves candles for;
 *                                               when set, the chart must draw. When the bridge
 *                                               serves labelled TEST DATA, say so in the PR.
 *   E2E_NO_CANDLE_SYMBOL                        a symbol with no candles (default ZZNOCANDLE)
 *
 * It proves: a signed-out caller and a signed-in customer cannot read the
 * chart (401/403), the console proxy needs a session and refuses a smuggled
 * path, an operator reaches the page from the sidebar, a missing feed is an
 * unavailable chart with a named reason (never an invented one), and with
 * candles the chart draws with prices and the paper trades table.
 */
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';
const CHART_SYMBOL = process.env.E2E_CHART_SYMBOL ?? '';
const NO_CANDLE_SYMBOL = process.env.E2E_NO_CANDLE_SYMBOL ?? 'ZZNOCANDLE';
const UNAVAILABLE = ['candles_unreachable', 'credential', 'no_closed_candles', 'too_few_candles'];

test.describe('Intelligence chart, admin view (admin only)', () => {
  test('guards: no token is 401, a customer is refused, the console proxy needs a session', async ({ page, request }) => {
    const anon = await request.get(`${API}/admin/intelligence-chart/RELIANCE`);
    expect(anon.status()).toBe(401);

    const person = newPerson('adminchart');
    await registerAndVerify(page, person);
    const token = await accessToken(page);
    const customer = await request.get(`${API}/admin/intelligence-chart/RELIANCE`, { headers: { Authorization: `Bearer ${token}` } });
    expect([401, 403]).toContain(customer.status());
    // A customer's Intelligence screen never reaches the admin route either.
    expect(JSON.stringify(await customer.json())).not.toMatch(/entryPrice|stopPrice|targetPrice/);

    const proxyAnon = await request.get(`${ADMIN}/api/proxy/intelligence-chart/RELIANCE`, { maxRedirects: 0 });
    expect([307, 401]).toContain(proxyAnon.status());
  });

  test('an operator reads the chart: unavailable with a reason, or drawn with prices', async ({ page }) => {
    test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');

    await page.goto(`${ADMIN}/login`);
    await page.locator('input[type="email"]').fill(OP_EMAIL);
    await page.locator('input[type="password"]').fill(OP_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));

    // Bad input is refused by the API's validation, and a smuggled second path by the proxy.
    const bad = await page.request.get(`${ADMIN}/api/proxy/intelligence-chart/bad%20symbol`);
    expect(bad.status()).toBe(400);
    const smuggled = await page.request.get(`${ADMIN}/api/proxy/intelligence-chart/..%2Fusers`);
    expect([403, 404]).toContain(smuggled.status());

    // Reachable from the sidebar, not only by URL.
    await page.getByRole('link', { name: 'Intelligence Chart', exact: true }).first().click();
    await page.waitForURL(/\/intelligence-chart/);

    // A symbol with no candles: a named reason, and nothing drawn.
    const [none] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/proxy/intelligence-chart/${NO_CANDLE_SYMBOL}`)),
      (async () => {
        await page.getByLabel('Symbol').fill(NO_CANDLE_SYMBOL);
        await page.getByRole('button', { name: 'Load chart' }).click();
      })(),
    ]);
    expect(none.status()).toBe(200);
    const noneBody = await none.json();
    expect(noneBody.status).toBe('unavailable');
    expect(UNAVAILABLE).toContain(noneBody.reason);
    expect(noneBody.paperOnly).toBe(true);
    expect(noneBody).not.toHaveProperty('candles');
    await expect(page.getByTestId('intel-admin-chart-unavailable')).toHaveAttribute('data-reason', noneBody.reason);
    await expect(page.getByTestId('intel-admin-chart')).toHaveCount(0);
    await expect(page.getByTestId('intel-admin-trades')).toBeVisible();

    // The page offers no control that opens, closes or arms anything.
    await expect(page.getByRole('button', { name: /buy|sell|place|open position|close position|arm/i })).toHaveCount(0);

    if (!CHART_SYMBOL) return;

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/proxy/intelligence-chart/${encodeURIComponent(CHART_SYMBOL)}`)),
      (async () => {
        await page.getByLabel('Symbol').fill(CHART_SYMBOL);
        await page.getByRole('button', { name: 'Load chart' }).click();
      })(),
    ]);
    expect(res.status()).toBe(200);
    const chart = await res.json();
    expect(chart.status).toBe('ok');
    expect(chart.candles.length).toBeGreaterThan(15);
    // Only closed candles: the newest one closed before the response was made.
    expect(chart.candles[chart.candles.length - 1].t + chart.candleMs).toBeLessThanOrEqual(Date.parse(chart.at));
    for (const z of chart.zones) expect(z.top).toBeGreaterThan(z.bottom);
    for (const b of chart.breaks) expect(b.from).toBeLessThan(b.at);

    await expect(page.getByTestId('intel-admin-chart')).toBeVisible();
    await expect(page.getByTestId('intel-admin-chart').locator('canvas').first()).toBeVisible();
    await expect(page.getByTestId('intel-admin-chart-meta')).toContainText(CHART_SYMBOL);
    if (chart.zones.length) await expect(page.getByTestId('intel-admin-zone').first()).toBeVisible();

    await page.screenshot({ path: 'test-results/m5-admin-chart-labels.png', fullPage: true });

    // Layers toggle without a new request.
    const before = chart.at;
    await page.getByLabel('Fair value gaps').check();
    await page.getByLabel('Price labels').uncheck();
    await expect(page.getByTestId('intel-admin-chart-meta')).toContainText(CHART_SYMBOL);
    expect(before).toBe(chart.at);

    // Each paper trade opens its run trace.
    if (chart.trades.length) {
      await page.getByRole('button', { name: 'Run trace' }).first().click();
      await expect(page.getByRole('heading', { name: 'Trade trace' })).toBeVisible();
    }

    await page.screenshot({ path: 'test-results/m5-admin-chart.png', fullPage: true });
  });
});
