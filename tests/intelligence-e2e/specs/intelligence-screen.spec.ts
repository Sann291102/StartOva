import { expect, test, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * StartOva Intelligence, milestone 1, against the real API and a real
 * (throwaway) database.
 *
 * Telemetry used here is TEST DATA: it is sent through the real service ingest
 * route with trigger `e2e-test`, so the screen shows it labelled as such. It
 * exists to prove the customer projection never shows another user's run or
 * detail line. Market prices on this stack come from the seed and are labelled
 * "Simulated" by the screen.
 */

const SERVICE_TOKEN = process.env.E2E_SERVICE_TOKEN ?? '';

async function me(request: APIRequestContext, token: string): Promise<{ id: string }> {
  const res = await request.get(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(200);
  const body = await res.json();
  return { id: body.id ?? body.user?.id };
}

async function ingest(request: APIRequestContext, batch: Record<string, unknown>) {
  const res = await request.post(`${API}/internal/telemetry/ingest`, {
    headers: { 'x-service-token': SERVICE_TOKEN },
    data: { source: 'sentinel', instanceId: 'e2e', sentAt: Date.now(), dropped: 0, aiCalls: [], heartbeats: [], edges: [], ...batch },
  });
  expect(res.status(), await res.text()).toBe(202);
}

test.describe('StartOva Intelligence screen', () => {
  test.skip(SERVICE_TOKEN.length < 24, 'E2E_SERVICE_TOKEN (the stack’s SENTINEL_SERVICE_TOKEN) is not set: blocked by environment');

  test('guards, privacy of the projection, and the milestone-1 screen', async ({ browser, request }) => {
    // ---- two real accounts: B without the capability, A with it.
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    const personB = newPerson('other');
    await registerAndVerify(pageB, personB);
    const tokenB = await accessToken(pageB);
    const userB = await me(request, tokenB);

    // Signup is throttled to a few a minute on this API.
    await new Promise((r) => setTimeout(r, 15_000));

    const ctxA = await browser.newContext();
    const page = await ctxA.newPage();
    const personA = newPerson('subscriber');
    await registerAndVerify(page, personA);
    const tokenA = await accessToken(page);
    const userA = await me(request, tokenA);

    // A redeems the public setup code, the real product path to Sentinel Pro.
    const redeem = await request.post(`${API}/entitlements/redeem`, {
      headers: { Authorization: `Bearer ${tokenA}` },
      data: { code: 'startovasetup100' },
    });
    expect(redeem.status(), await redeem.text()).toBeLessThan(300);

    // ---- guards
    expect((await request.get(`${API}/workstation/agents`)).status()).toBe(401);
    expect((await request.get(`${API}/workstation/activity`, { headers: { Authorization: 'Bearer not-a-token' } })).status()).toBe(401);
    expect((await request.get(`${API}/workstation/agents`, { headers: { Authorization: `Bearer ${tokenB}` } })).status()).toBe(403);
    expect((await request.get(`${API}/workstation/core`, { headers: { Authorization: `Bearer ${tokenA}` } })).status()).toBe(200);

    // Bounded, validated query parameters.
    const authA = { Authorization: `Bearer ${tokenA}` };
    expect((await request.get(`${API}/workstation/activity?limit=1000`, { headers: authA })).status()).toBe(400);
    expect((await request.get(`${API}/workstation/activity?system=startova-ai`, { headers: authA })).status()).toBe(400);
    expect((await request.get(`${API}/workstation/activity?cursor=${encodeURIComponent("' OR 1=1 --")}`, { headers: authA })).status()).toBe(400);

    // ---- labelled test telemetry through the real ingest route
    const tag = randomUUID().slice(0, 8);
    const runMarket = `e2e-market-${tag}`;
    const runA = `e2e-a-${tag}`;
    const runB = `e2e-b-${tag}`;
    const t0 = Date.now();
    await ingest(request, {
      runStarts: [
        { runId: runMarket, system: 'sentinel', trigger: 'e2e-test', symbol: 'NIFTY', at: t0 - 3000 },
        { runId: runA, system: 'sentinel', trigger: 'e2e-test', symbol: 'BANKNIFTY', userId: userA.id, at: t0 - 2000 },
        { runId: runB, system: 'sentinel', trigger: 'e2e-test', symbol: 'FINNIFTY', userId: userB.id, at: t0 - 1000 },
      ],
      activity: [
        { runId: runMarket, system: 'sentinel', agent: 'emotion', state: 'done', detail: `E2E market-wide detail ${tag}`, at: t0 - 2900 },
        { runId: runB, system: 'sentinel', agent: 'emotion', state: 'thinking', detail: `E2E OTHER USER detail ${tag}`, at: t0 - 900 },
      ],
      runEnds: [
        { runId: runMarket, status: 'ok', at: t0 - 2500, durationMs: 500 },
        { runId: runA, status: 'error', at: t0 - 1500, durationMs: 500 },
        { runId: runB, status: 'ok', at: t0 - 500, durationMs: 500 },
      ],
    });

    // The ingest buffers and flushes; wait until A's projection sees the market run.
    await expect
      .poll(
        async () => {
          const res = await request.get(`${API}/workstation/activity?limit=100`, { headers: authA });
          const body = await res.json();
          return (body.items as Array<{ runId: string }>).map((i) => i.runId);
        },
        { timeout: 30_000 },
      )
      .toEqual(expect.arrayContaining([runMarket, runA]));

    const activity = await (await request.get(`${API}/workstation/activity?limit=100`, { headers: authA })).json();
    const ids = (activity.items as Array<{ runId: string }>).map((i) => i.runId);
    expect(ids).not.toContain(runB);
    const own = activity.items.find((i: { runId: string }) => i.runId === runA);
    expect(own.own).toBe(true);
    expect(own.failed).toBe(true);
    expect(Object.keys(own)).not.toContain('error');

    const agentsRaw = await (await request.get(`${API}/workstation/agents`, { headers: authA })).text();
    expect(agentsRaw).not.toContain('OTHER USER');
    expect(agentsRaw).toContain(`E2E market-wide detail ${tag}`);

    // Market and agent filters (current design HTML): validated, and never a way round the privacy rule.
    const bySymbol = async (symbol: string) =>
      ((await (await request.get(`${API}/workstation/activity?limit=100&symbol=${symbol}`, { headers: authA })).json()).items as Array<{
        runId: string;
      }>).map((i) => i.runId);
    expect(await bySymbol('NIFTY')).toContain(runMarket);
    expect(await bySymbol('NIFTY')).not.toContain(runA);
    expect(await bySymbol('BANKNIFTY')).toContain(runA);
    expect(await bySymbol('FINNIFTY')).not.toContain(runB);
    expect((await request.get(`${API}/workstation/activity?agent=${encodeURIComponent('Bad Agent!')}`, { headers: authA })).status()).toBe(400);
    expect((await request.get(`${API}/workstation/activity?symbol=${encodeURIComponent('<script>')}`, { headers: authA })).status()).toBe(400);
    const byAgent = await (await request.get(`${API}/workstation/activity?agent=no-such-agent`, { headers: authA })).json();
    expect(byAgent.items).toEqual([]);

    // ---- B sees the locked view, never the workstation
    await pageB.goto('/intelligence');
    await passDisciplineGate(pageB);
    await expect(pageB.getByTestId('intel-locked')).toBeVisible();
    await expect(pageB.getByTestId('intel-screen')).toHaveCount(0);

    // ---- A sees the screen
    await page.goto('/intelligence');
    await passDisciplineGate(page);
    await expect(page.getByTestId('intel-screen')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'StartOva Intelligence' })).toBeVisible();
    await expect(page.getByTestId('intel-paper-mode')).toContainText('live execution off');

    // Rail: eleven tiles, two disabled with the reason.
    const rail = page.getByTestId('intel-market-rail');
    await expect(rail.locator('[data-testid^="intel-tile-"]')).toHaveCount(11);
    await expect(page.getByTestId('intel-tile-BANKEX')).toContainText("Not in StartOva's instrument map yet");
    await expect(page.getByTestId('intel-tile-MIDCPNIFTY')).toHaveAttribute('aria-disabled', 'true');

    // Selecting a market moves the brief.
    await page.getByTestId('intel-tile-BANKNIFTY').click();
    await expect(page.getByTestId('intel-market-brief')).toContainText('BANKNIFTY');

    // Core: real roster count and real run counts.
    await expect(page.getByTestId('intel-core-built')).not.toContainText('—');
    await expect(page.getByTestId('intel-core-runs')).not.toContainText('—');

    // Activity: the labelled test run and A's own run; never B's.
    const stream = page.getByTestId('intel-activity');
    await expect(stream.getByText('NIFTY', { exact: true }).first()).toBeVisible();
    await expect(stream.getByText('Yours').first()).toBeVisible();
    await expect(stream.locator('li').getByText('FINNIFTY', { exact: true })).toHaveCount(0);

    // Agent network: roster cards, five proposed cards, the drawer.
    const network = page.getByTestId('intel-agent-network');
    await expect(network.locator('[data-testid^="intel-proposed-card-"]')).toHaveCount(5);
    await expect(network.getByTestId('intel-agent-card-orchestrator')).toBeVisible();
    await expect(network.getByTestId('intel-agent-card-emotion')).toContainText(`E2E market-wide detail ${tag}`);
    await expect(page.getByText(`E2E OTHER USER detail ${tag}`)).toHaveCount(0);
    await network.getByTestId('intel-proposed-card-OB').click();
    await expect(page.getByTestId('intel-agent-drawer')).toContainText('Proposed. Not in the repository.');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('intel-agent-drawer')).toHaveCount(0);
    // A built agent's drawer: catalog inputs and outputs, and its run history.
    await network.getByTestId('intel-agent-card-orchestrator').click();
    await expect(page.getByTestId('intel-agent-drawer')).toContainText('Inputs');
    await expect(page.getByTestId('intel-agent-runs')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('intel-agent-drawer')).toHaveCount(0);

    // Activity filters on screen: BANKNIFTY shows A's own run only.
    await stream.getByTestId('intel-activity-market').selectOption('BANKNIFTY');
    await expect(stream.getByText('Yours').first()).toBeVisible();
    await expect(stream.locator('li').getByText('NIFTY', { exact: true })).toHaveCount(0);
    await stream.getByTestId('intel-activity-market').selectOption('');

    // Panels without a backend say so; nothing is filled with sample data.
    // The boards were built in milestone 2 (covered by intelligence-m2-market.spec.ts).
    await expect(page.getByTestId('intel-board-bull').getByTestId('not-built-yet')).toHaveCount(0);
    // Milestone 4 replaced the decision placeholder with the evidence record (intelligence-m4-evidence.spec.ts).
    await expect(page.getByTestId('intel-evidence')).toBeVisible();
    await expect(page.getByTestId('intel-agent-evidence').getByTestId('not-built-yet')).toBeVisible();
    // No placeholder may claim a milestone that has shipped (M3 structure, M4 records).
    await expect(page.getByTestId('intel-screen').getByText(/^(Milestone 3|Milestones 3–4|After milestone 4)$/)).toHaveCount(0);
    await expect(page.getByText(/sample data/i)).toHaveCount(0);

    // Section screenshots for the PR and the progress log (the workspace pane scrolls,
    // so a full-page shot of the window would miss most of the screen).
    await page.getByTestId('intel-command-bar').screenshot({ path: 'test-results/m1-01-command-bar.png' });
    await page.getByTestId('intel-market-rail').screenshot({ path: 'test-results/m1-02-market-rail.png' });
    await page.getByTestId('intel-market-brief').screenshot({ path: 'test-results/m1-03-market-brief.png' });
    await page.getByTestId('intel-sentinel-core').screenshot({ path: 'test-results/m1-04-sentinel-core.png' });
    await page.getByTestId('intel-activity').screenshot({ path: 'test-results/m1-05-activity.png' });
    await page.getByTestId('intel-agent-network').screenshot({ path: 'test-results/m1-06-agent-network.png' });

    // ---- 429 last, so the throttle cannot interfere with the screen above.
    let throttled = false;
    for (let i = 0; i < 400 && !throttled; i++) {
      const res = await request.get(`${API}/workstation/core`, { headers: authA });
      if (res.status() === 429) throttled = true;
    }
    expect(throttled).toBe(true);

    await ctxA.close();
    await ctxB.close();
  });
});
