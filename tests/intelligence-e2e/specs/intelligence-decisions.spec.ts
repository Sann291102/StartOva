import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * PR B: decisions and agent detail, against a RUNNING isolated stack (web
 * E2E_BASE_URL, API E2E_API_URL) whose structure scan is on. Nothing is
 * stubbed: the decision list is whatever the stack's last finished pass
 * recorded from its live-feed bridge, and the agent health comes from the
 * agents' own runs in its database.
 *
 * It proves:
 *   - the decision list is the last finished pass's own: its three counts are
 *     the pass's stage 06/07/08 counts, and each row is one of the API's rows;
 *   - the filters split the list into "every gating check holds" and "held
 *     back", and every held-back row names the checks that hold it back;
 *   - opening a row shows its record's gating checks and who agrees and who
 *     disagrees, matching GET /workstation/evidence;
 *   - an agent's drawer shows its health from its own runs, its schedule and,
 *     for a pipeline agent, its votes in the last pass, matching the API;
 *   - an unknown agent is a 404, and nothing here shows price-shaped text.
 *
 * Say in the report whether the bridge served live ticks or the last
 * session's recorded data (after 15:30 IST the pass is a closed-market pass).
 */
const PRICE_SHAPED = /\d[\d,]*\.\d{2}/;

interface Row {
  symbol: string;
  side: 'bull' | 'bear';
  stage: 'setup' | 'risk' | 'decision';
  gate: { held: number; of: number; blocking: Array<{ key: string }> };
  votes: { agree: number; disagree: number; abstain: number };
}
interface Decisions {
  status: string;
  pass: { runId: string } | null;
  counts: { setups: number; risk: number; ready: number } | null;
  rows: Row[];
}

async function subscriber(page: Page, tag: string) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  const redeem = await page.request.post(`${API}/entitlements/redeem`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { code: 'startovasetup100' },
  });
  expect(redeem.status(), await redeem.text()).toBeLessThan(300);
  return token;
}

test.describe('Decisions and agent detail', () => {
  test('a subscriber reads why each setup sits where it does, and what each agent did', async ({ page }) => {
    test.setTimeout(900_000);
    // Signup is throttled to a few a minute on this API; earlier specs may have spent it.
    await new Promise((r) => setTimeout(r, 15_000));
    const token = await subscriber(page, 'decisions');
    const auth = { headers: { Authorization: `Bearer ${token}` } };
    const get = async <T>(path: string) => {
      const res = await page.request.get(`${API}${path}`, auth);
      expect(res.status(), path).toBe(200);
      return (await res.json()) as T;
    };

    // Wait out a running pass so the page and the API read the same finished pass.
    await expect
      .poll(async () => (await get<{ latest: { status: string } | null }>('/workstation/pipeline')).latest?.status ?? 'none', {
        timeout: 300_000,
        intervals: [5_000],
      })
      .not.toBe('running');
    const d = await get<Decisions>('/workstation/decisions');
    test.skip(d.status !== 'ok', `No finished pass with recorded decisions on this stack yet (${d.status}).`);
    const counts = d.counts!;

    // The list's counts are the pass's own stage 06/07/08 counts.
    const pipe = await get<{ lastOk: { runId: string; stages: Array<{ n: string; count: number }> } | null }>('/workstation/pipeline');
    if (pipe.lastOk?.runId === d.pass?.runId) {
      const stage = (n: string) => pipe.lastOk!.stages.find((s) => s.n === n)?.count;
      expect([counts.setups, counts.risk, counts.ready]).toEqual([stage('06'), stage('07'), stage('08')]);
    }
    expect(counts.setups).toBe(d.rows.length);
    expect(PRICE_SHAPED.test(JSON.stringify(d.rows))).toBe(false);
    for (const r of d.rows) {
      expect(r.gate.held + r.gate.blocking.length).toBe(r.gate.of);
      expect(r.stage === 'setup').toBe(r.gate.blocking.length > 0);
    }

    await page.goto('/intelligence');
    await passDisciplineGate(page);
    const panel = page.getByTestId('intel-decisions');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('intel-decisions-pass')).toHaveAttribute('data-run', d.pass!.runId, { timeout: 60_000 });
    await expect(page.getByTestId('intel-decisions-count-setups')).toHaveText(String(counts.setups));
    await expect(page.getByTestId('intel-decisions-count-risk')).toHaveText(String(counts.risk));
    await expect(page.getByTestId('intel-decisions-count-ready')).toHaveText(String(counts.ready));
    const rows = panel.getByTestId('intel-decision-row');
    await expect(rows).toHaveCount(Math.min(d.rows.length, 40));
    // The first row on screen is the API's first row (furthest along first).
    if (d.rows.length) {
      await expect(rows.first()).toHaveAttribute('data-symbol', d.rows[0].symbol);
      await expect(rows.first()).toHaveAttribute('data-stage', d.rows[0].stage);
    }
    if (d.rows.length > 40) {
      await panel.getByTestId('intel-decisions-show-all').click();
      await expect(rows).toHaveCount(d.rows.length);
    }
    await panel.screenshot({ path: 'test-results/decisions-01-list.png' });

    // Filters: every gating check holds, and held back (each held-back row says why).
    await panel.getByTestId('intel-decisions-filter-holding').click();
    await expect(rows).toHaveCount(Math.min(counts.risk, d.rows.length > 40 ? counts.risk : 40));
    for (const stage of await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-stage')))) expect(stage).not.toBe('setup');
    await panel.getByTestId('intel-decisions-filter-held_back').click();
    const heldBack = counts.setups - counts.risk;
    await expect(rows).toHaveCount(d.rows.length > 40 ? heldBack : Math.min(heldBack, 40));
    if (heldBack > 0) {
      await expect(rows.first().getByTestId('intel-decision-blocking')).toBeVisible();
      await expect(rows.first()).toHaveAttribute('data-stage', 'setup');
    }
    await panel.getByTestId('intel-decisions-filter-all').click();
    expect(PRICE_SHAPED.test(await panel.innerText())).toBe(false);

    // Opening a row shows its record's gating checks and who agrees, as the evidence API says.
    if (d.rows.length) {
      const pick = d.rows[0];
      await rows.first().click();
      const votes = page.getByTestId('intel-agent-evidence');
      await expect(votes).toContainText(pick.symbol);
      const ev = await get<{ status: string; sides: Record<string, { status: string; gate?: { held: number; of: number } }> }>(
        `/workstation/evidence/${encodeURIComponent(pick.symbol)}`,
      );
      const side = ev.sides?.[pick.side];
      if (side && side.status !== 'none' && side.gate) {
        await expect(page.getByTestId('intel-votes-gate')).toHaveAttribute('data-held', String(side.gate.held));
        await expect(page.getByTestId('intel-votes-gate')).toHaveAttribute('data-of', String(side.gate.of));
        await expect(page.getByTestId('intel-votes-groups')).toContainText('Agree');
        await expect(page.getByTestId('intel-votes-assessed')).toContainText('IST');
      }
      expect(PRICE_SHAPED.test(await votes.innerText())).toBe(false);
      await votes.screenshot({ path: 'test-results/decisions-02-votes.png' });
    }

    // ---- An agent's drawer: health from its own runs, schedule, votes in the last pass.
    const detail = await get<{
      health: { status: string; runs24h: number };
      schedule: { cadenceMs: number | null };
      findings: unknown[];
      votes: { setups: number; byCheck: Array<{ check: string; agree: number }> } | null;
    }>('/workstation/agents/intelligence/zone-detector');
    expect(detail.health.runs24h).toBeGreaterThan(0);
    expect(detail.schedule.cadenceMs).toBe(300_000);
    await page.getByTestId('intel-agent-card-zone-detector').click();
    const drawer = page.getByTestId('intel-agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('intel-agent-health')).toHaveAttribute('data-status', detail.health.status);
    await expect(drawer.getByTestId('intel-agent-health-counts')).toContainText(`${detail.health.runs24h} runs`);
    await expect(drawer.getByTestId('intel-agent-schedule')).toContainText('Every 5 min');
    if (detail.votes) {
      await expect(drawer.getByTestId('intel-agent-votes')).toHaveAttribute('data-setups', String(detail.votes.setups));
      for (const c of detail.votes.byCheck) {
        await expect(drawer.getByTestId(`intel-agent-vote-${c.check}`)).toContainText(`${c.agree} agree`);
      }
    }
    await expect(drawer.getByTestId('intel-agent-finding')).toHaveCount(detail.findings.length);
    expect(PRICE_SHAPED.test(await drawer.innerText())).toBe(false);
    await drawer.screenshot({ path: 'test-results/decisions-03-agent-drawer.png' });
    await page.keyboard.press('Escape');

    // An agent that is not on the roster, or a system that does not exist.
    expect((await page.request.get(`${API}/workstation/agents/intelligence/no-such-agent`, auth)).status()).toBe(404);
    expect((await page.request.get(`${API}/workstation/agents/live-broker/orders`, auth)).status()).toBe(400);
  });

  /**
   * A Sentinel agent's drawer shows a run that really happened: the subscriber
   * asks Sentinel one question through the API, Sentinel's agents report to
   * the API's telemetry ingest, and the drawer reads that run back (Sentinel
   * reports the question as it understood it, so the run is matched by time).
   * A second subscriber sees the agent's health but never the first one's run.
   * Needs the stack's Sentinel service running; without it the test is skipped
   * and says so.
   */
  test("a Sentinel agent's drawer shows the subscriber's own real run, and no one else's", async ({ page, browser, baseURL }) => {
    test.setTimeout(600_000);
    await new Promise((r) => setTimeout(r, 15_000));
    const token = await subscriber(page, 'sentinel-run');
    const auth = { headers: { Authorization: `Bearer ${token}` } };
    const askedAt = Date.now();
    const asked = await page.request.post(`${API}/sentinel-intelligence/reason`, {
      ...auth,
      data: { symbol: 'NIFTY', timeframe: '15m', query: 'How is NIFTY structured on the 15 minute chart?' },
      timeout: 180_000,
    });
    test.skip(asked.status() >= 500, `Sentinel is not reachable from this stack (HTTP ${asked.status()})`);
    expect(asked.status(), await asked.text()).toBeLessThan(300);
    const run = (await asked.json()) as { runId: string };
    expect(run.runId).toBeTruthy();

    // Telemetry is forwarded asynchronously: wait for the run to land.
    type Detail = {
      health: { status: string; runs24h: number; lastRunAt: string | null };
      findings: Array<{ at: string; detail: string }>;
      votes: unknown;
    };
    const path = '/workstation/agents/sentinel/market-intelligence';
    const ours = (f: { at: string }) => new Date(f.at).getTime() >= askedAt - 2_000;
    let detail: Detail | null = null;
    await expect
      .poll(
        async () => {
          const res = await page.request.get(`${API}${path}`, auth);
          if (res.status() !== 200) return false;
          detail = (await res.json()) as Detail;
          return detail.findings.some(ours);
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 5_000] },
      )
      .toBe(true);
    const d = detail as unknown as Detail;
    expect(d.health.status).toBe('reporting');
    expect(new Date(d.health.lastRunAt ?? 0).getTime()).toBeGreaterThanOrEqual(askedAt - 2_000);
    const mine = d.findings.filter(ours);
    expect(d.votes).toBeNull(); // a Sentinel agent owns no gating check

    await page.goto('/intelligence');
    await passDisciplineGate(page);
    await page.getByTestId('intel-agent-card-market-intelligence').click();
    const drawer = page.getByTestId('intel-agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('intel-agent-health')).toHaveAttribute('data-status', 'reporting');
    await expect(drawer.getByTestId('intel-agent-findings')).toContainText(mine[0].detail);
    await expect(drawer.getByTestId('intel-agent-votes')).toHaveCount(0);
    expect(PRICE_SHAPED.test(await drawer.innerText())).toBe(false);
    await drawer.screenshot({ path: 'test-results/decisions-04-sentinel-drawer.png' });

    // Another subscriber: the same agent, the same health counts, not the question.
    await new Promise((r) => setTimeout(r, 15_000));
    const other = await browser.newContext({ baseURL });
    const otherPage = await other.newPage();
    const otherToken = await subscriber(otherPage, 'sentinel-other');
    const theirs = await otherPage.request.get(`${API}${path}`, { headers: { Authorization: `Bearer ${otherToken}` } });
    expect(theirs.status()).toBe(200);
    const theirDetail = (await theirs.json()) as Detail;
    expect(theirDetail.health.runs24h).toBeGreaterThan(0);
    // Sentinel's watch sweep runs market-wide only in market hours; this
    // stack's subscriber asked after the close, so any line from it is a leak.
    expect(theirDetail.findings.filter(ours)).toEqual([]);
    await other.close();
  });
});
