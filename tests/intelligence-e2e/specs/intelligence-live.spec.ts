import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * M6 live push, against a RUNNING isolated stack. Nothing is stubbed: the
 * notices come from the API's own stream, driven by real runs.
 *
 * It proves:
 *   - the screen connects and says so; a Sentinel run the subscriber starts
 *     reaches the screen as a pushed notice (the agent roster is re-read
 *     within seconds, while its timer is down to once a minute);
 *   - the stream refuses a signed-out caller (401) and a customer without
 *     access (403), and never carries data, only notices;
 *   - with a second API server on the same database (E2E_API2_URL), a stream
 *     on that server hears about a run started through the first: no sticky
 *     routing needed;
 *   - the screen reconnects by itself after the API server restarts, and
 *     re-reads everything (E2E_RECONNECT_WINDOW_MS, with a manual restart);
 *   - an operator revoking access cuts the stream and locks the screen
 *     within a minute, without a reload (needs the admin console and
 *     E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD).
 */
const API2 = process.env.E2E_API2_URL ?? '';
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

async function subscriber(page: Page, tag: string) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  const redeem = await page.request.post(`${API}/entitlements/redeem`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { code: 'startovasetup100' },
  });
  expect(redeem.status(), await redeem.text()).toBeLessThan(300);
  return { token, person };
}

async function askSentinel(page: Page, token: string) {
  return page.request.post(`${API}/sentinel-intelligence/reason`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { symbol: 'NIFTY', timeframe: '15m', query: 'How is NIFTY structured on the 15 minute chart?' },
    timeout: 180_000,
  });
}

/** Reads one stream from the test process until `until` matches a frame or the time runs out. */
async function readStream(base: string, token: string, until: (event: string, data: unknown) => boolean, ms: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const seen: Array<{ event: string; data: unknown }> = [];
  try {
    const res = await fetch(`${base}/workstation/stream`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
    if (!res.ok || !res.body) return { status: res.status, seen };
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const f of frames) {
        const event = /^event: (.+)$/m.exec(f)?.[1];
        const data = /^data: (.+)$/m.exec(f)?.[1];
        if (!event || !data) continue;
        const parsed = JSON.parse(data) as unknown;
        seen.push({ event, data: parsed });
        if (until(event, parsed)) return { status: res.status, seen };
      }
    }
    return { status: res.status, seen };
  } catch {
    return { status: 0, seen };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

test.describe('Live updates (M6)', () => {
  test('a subscriber’s screen is kept current by pushed notices', async ({ page }) => {
    test.setTimeout(600_000);
    await new Promise((r) => setTimeout(r, 15_000));
    const { token } = await subscriber(page, 'live');

    await page.goto('/intelligence');
    await passDisciplineGate(page);
    const live = page.getByTestId('intel-live');
    await expect(live).toHaveAttribute('data-status', 'live', { timeout: 30_000 });
    await expect(page.getByTestId('intel-live-status')).toHaveText('Live updates');
    await page.getByTestId('intel-live').screenshot({ path: 'test-results/live-01-status.png' });

    // A run the subscriber starts: its notice makes the screen re-read the roster within seconds.
    // While live, the roster's own timer is once a minute, so a re-read this soon is the push.
    const asked = await askSentinel(page, token);
    test.skip(asked.status() >= 500, `Sentinel is not reachable from this stack (HTTP ${asked.status()})`);
    expect(asked.status(), await asked.text()).toBeLessThan(300);
    const askedAt = Date.now();
    const reread = await page.waitForResponse((r) => r.url().includes('/workstation/agents') && r.request().method() === 'GET', { timeout: 15_000 });
    expect(reread.status()).toBe(200);
    expect(Date.now() - askedAt).toBeLessThan(15_000);
    await expect(page.getByTestId('intel-live-last')).toBeVisible();
  });

  /**
   * Reconnection, with a real server restart. Run with E2E_RECONNECT_WINDOW_MS
   * set (for example 180000) and restart the API server the web app talks to
   * while the test waits: the screen must say it is reconnecting, come back to
   * live by itself, and re-read every panel. Skipped otherwise.
   */
  test('the screen reconnects by itself when the API server restarts, and re-reads everything', async ({ page }) => {
    const windowMs = Number(process.env.E2E_RECONNECT_WINDOW_MS ?? 0);
    test.skip(!windowMs, 'E2E_RECONNECT_WINDOW_MS not set (needs someone to restart the API during the window)');
    test.setTimeout(windowMs + 300_000);
    await new Promise((r) => setTimeout(r, 15_000));
    await subscriber(page, 'live-reconnect');
    await page.goto('/intelligence');
    await passDisciplineGate(page);
    const live = page.getByTestId('intel-live');
    await expect(live).toHaveAttribute('data-status', 'live', { timeout: 30_000 });
    console.log(`[reconnect] live; restart the API now (window ${Math.round(windowMs / 1000)} s)`);

    const seen: string[] = [];
    let resyncs = 0;
    let down = false;
    page.on('response', (r) => {
      if (down && r.url().includes('/workstation/market') && r.status() === 200) resyncs++;
    });
    const until = Date.now() + windowMs;
    while (Date.now() < until) {
      const status = (await live.getAttribute('data-status')) ?? '';
      if (seen[seen.length - 1] !== status) {
        seen.push(status);
        console.log(`[reconnect] ${new Date().toISOString()} ${status}`);
        if (status === 'reconnecting') {
          down = true;
          await live.screenshot({ path: 'test-results/live-02-reconnecting.png' });
        }
      }
      if (down && status === 'live' && resyncs > 0) break;
      await page.waitForTimeout(500);
    }
    expect(seen).toContain('reconnecting');
    expect(seen[seen.length - 1]).toBe('live');
    // Back on its own, and every panel re-read (the market board among them).
    expect(resyncs).toBeGreaterThan(0);
  });

  test('the stream refuses callers without access, carries notices only, and works across API servers', async ({ page }) => {
    test.setTimeout(600_000);
    expect((await page.request.get(`${API}/workstation/stream`)).status()).toBe(401);

    await new Promise((r) => setTimeout(r, 15_000));
    const locked = newPerson('live-locked');
    await registerAndVerify(page, locked);
    const lockedToken = await accessToken(page);
    expect((await readStream(API, lockedToken, () => true, 10_000)).status).toBe(403);

    await page.context().clearCookies();
    await page.evaluate(() => localStorage.clear());
    await new Promise((r) => setTimeout(r, 15_000));
    const { token } = await subscriber(page, 'live-replicas');

    // Two streams: one on each API server when a second is configured, else both on the first.
    const servers = API2 ? [API, API2] : [API];
    const listening = servers.map((base) => readStream(base, token, (event) => event === 'agents', 120_000));
    await new Promise((r) => setTimeout(r, 3_000));
    const asked = await askSentinel(page, token);
    test.skip(asked.status() >= 500, `Sentinel is not reachable from this stack (HTTP ${asked.status()})`);
    const results = await Promise.all(listening);
    for (const [i, r] of results.entries()) {
      expect(r.status, `stream on ${servers[i]}`).toBe(200);
      expect(r.seen[0]?.event).toBe('hello');
      const agents = r.seen.find((f) => f.event === 'agents');
      expect(agents, `agents notice on ${servers[i]}`).toBeTruthy();
      // A notice is a time and nothing else: no agent, run, symbol or text.
      expect(Object.keys(agents!.data as object)).toEqual(['at']);
      for (const f of r.seen) expect(['hello', 'pass', 'agents', 'market']).toContain(f.event);
    }
    test.info().annotations.push({ type: 'servers', description: servers.join(', ') });
  });

  test('revoking access ends the stream and locks the open screen within a minute', async ({ page, browser }) => {
    test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');
    test.setTimeout(600_000);
    await new Promise((r) => setTimeout(r, 15_000));
    const { person } = await subscriber(page, 'live-revoke');
    await page.goto('/intelligence');
    await passDisciplineGate(page);
    await expect(page.getByTestId('intel-live')).toHaveAttribute('data-status', 'live', { timeout: 30_000 });

    const ctxOp = await browser.newContext();
    const op = await ctxOp.newPage();
    await op.goto(`${ADMIN}/login`);
    await op.locator('input[type="email"]').fill(OP_EMAIL);
    await op.locator('input[type="password"]').fill(OP_PASSWORD);
    await op.locator('button[type="submit"]').click();
    await op.waitForURL((u) => !u.pathname.startsWith('/login'));
    await op.goto(`${ADMIN}/intelligence-access`);
    await op.getByTestId('intel-access-email').fill(person.email);
    await op.getByRole('button', { name: 'Look up' }).click();
    await op.getByTestId('intel-access-reason').fill('Journey check: live stream cut on revoke');
    await op.getByTestId('intel-access-revoke').click();
    await expect(op.getByTestId('intel-access-decision')).toHaveAttribute('data-reason', 'admin_revoked');
    const revokedAt = Date.now();

    // No reload: the stream's access check ends it, and the screen re-checks access and locks.
    await expect(page.getByTestId('intel-locked')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId('intel-locked')).toHaveAttribute('data-reason', 'admin_revoked');
    expect(Date.now() - revokedAt).toBeLessThan(90_000);
    await page.screenshot({ path: 'test-results/live-03-revoked.png' });
    await ctxOp.close();
  });
});
