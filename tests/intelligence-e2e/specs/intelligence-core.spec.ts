import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The Intelligence core, the full strength boards and the agent votes, against
 * a RUNNING isolated stack (web E2E_BASE_URL, API E2E_API_URL) whose structure
 * scan is on. Nothing is stubbed: the pass record, the boards and the votes are
 * whatever the stack's real scan wrote from its live-feed bridge.
 *
 * It proves:
 *   - the core draws the latest recorded pass: its stage counts and outcome
 *     cards are the pass record's own numbers, and no pass agent is lit
 *     between passes;
 *   - "Replay last pass" is labelled, steps through the recorded stages, lights
 *     nodes only while replaying, and ends by itself;
 *   - the headline indices sit on the board of their side, and one opens on
 *     the chart;
 *   - "Show all" lists every candidate, and a search finds a stock outside the
 *     top 25;
 *   - opening a row shows each agent's vote on its record, matching the API.
 *
 * Say in the report whether the bridge served live ticks or the last
 * session's recorded data.
 */
const PRICE_SHAPED = /\d[\d,]*\.\d{2}/;

interface Stage {
  n: string;
  key: string;
  count: number;
  of: number | null;
}
interface Run {
  runId: string;
  status: string;
  startedAt: string;
  stages: Stage[];
  outcome: { waiting: number; ready: number; invalidatedToday: number } | null;
}
interface Pipeline {
  status: string;
  latest: Run | null;
  lastOk: Run | null;
}

async function subscriber(page: Page, tag: string) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  await grantIntelligence(page.request, token);
  return token;
}

async function pipeline(request: APIRequestContext, token: string): Promise<Pipeline> {
  const res = await request.get(`${API}/workstation/pipeline`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(200);
  return (await res.json()) as Pipeline;
}

test.describe('Intelligence core, full boards and agent votes', () => {
  test('a subscriber watches the recorded pass, replays it, lists every stock and reads the votes', async ({ page }) => {
    // A pass over the whole universe can take a few minutes while the shared Dhan budget is busy.
    test.setTimeout(900_000);
    // Signup is throttled to a few a minute on this API; earlier specs may have spent it.
    await new Promise((r) => setTimeout(r, 15_000));
    const token = await subscriber(page, 'core');
    const auth = { headers: { Authorization: `Bearer ${token}` } };

    // Wait out a pass that is running right now, so the page and the API agree on one finished pass.
    await expect
      .poll(async () => (await pipeline(page.request, token)).latest?.status ?? 'none', { timeout: 300_000, intervals: [5_000] })
      .not.toBe('running');
    const p = await pipeline(page.request, token);
    expect(p.status).toBe('ok');
    test.skip(!p.latest, 'No Intelligence pass recorded on this stack yet (structure scan off, or market closed since boot).');

    await page.goto('/intelligence');
    await passDisciplineGate(page);
    const core = page.getByTestId('intel-core');
    await expect(core).toBeVisible();
    // If a new pass started meanwhile, wait for it to finish and compare with that one.
    await expect(core).not.toHaveAttribute('data-mode', 'live', { timeout: 300_000 });
    const now = await pipeline(page.request, token);
    const run = now.latest!;
    await expect(core).toHaveAttribute('data-mode', 'last');
    // The discipline gate can open a few seconds after the page; answer it before clicking anything.
    await passDisciplineGate(page);

    // Stage counts are the pass record's own.
    for (const s of run.stages) {
      const text = s.of !== null ? `${s.count}/${s.of}` : `${s.count}`;
      if (run.status === 'ok') await expect(page.getByTestId(`intel-stage-${s.n}-count`)).toHaveText(text);
    }
    if (run.outcome) {
      await expect(page.getByTestId('intel-outcome-retesting')).toContainText(String(run.outcome.ready));
      await expect(page.getByTestId('intel-outcome-waiting')).toContainText(String(run.outcome.waiting));
      await expect(page.getByTestId('intel-outcome-invalidated')).toContainText(String(run.outcome.invalidatedToday));
    }
    // Between passes no pass agent is lit.
    for (const name of ['universe-scan', 'structure-engine', 'zone-detector', 'decision-synthesis']) {
      await expect(page.getByTestId(`intel-node-${name}`)).toHaveAttribute('data-lit', 'false');
    }
    await core.screenshot({ path: 'test-results/core-01-last-pass.png' });

    // Replay: labelled, stepping through recorded stages, then ending by itself.
    if (now.lastOk) {
      // Replay is offered only between passes; wait out a pass that started meanwhile.
      await expect(core).toHaveAttribute('data-mode', 'last', { timeout: 300_000 });
      await page.getByTestId('intel-core-replay').click();
      await expect(core).toHaveAttribute('data-mode', 'replay');
      await expect(page.getByTestId('intel-core-replay-banner')).toContainText('REPLAY');
      await expect(page.getByTestId('intel-core-replay-banner')).toContainText('not live');
      await expect(core.locator('[data-view="active"]').first()).toBeVisible();
      await expect(core.locator('[data-lit="true"]').first()).toBeVisible();
      await core.screenshot({ path: 'test-results/core-02-replay.png' });
      await expect(page.getByTestId('intel-core-replay-banner')).toHaveCount(0, { timeout: 20_000 });
      await expect(core).toHaveAttribute('data-mode', /last|live/);
    }

    // ---- The boards: headline indices on their side, every stock on request.
    const market = await (await page.request.get(`${API}/workstation/market?rows=all`, auth)).json();
    test.skip(market.status !== 'ok', `No market snapshot on this stack (${market.status}).`);
    const bull = page.getByTestId('intel-board-bull');
    const bear = page.getByTestId('intel-board-bear');
    const indexButtons = page.getByTestId('intel-board-index');
    const sided = (market.indices as Array<{ symbol: string; changePct: number | null }>).filter((i) => i.changePct !== null);
    await expect(indexButtons).toHaveCount(sided.length);
    const nifty = sided.find((i) => i.symbol === 'NIFTY');
    if (nifty) {
      const board = nifty.changePct! >= 0 ? bull : bear;
      const button = board.locator('[data-testid="intel-board-index"][data-symbol="NIFTY"]');
      await expect(button).toContainText(/nifty 50/i);
      // The structure line under the index says what the server sent: the state, or the reason there is none.
      const read = (market.indexStructure as Array<{ symbol: string; bull: { status: string; reason?: string }; bear: { status: string; reason?: string } }>)
        .find((s) => s.symbol === 'NIFTY')?.[nifty.changePct! >= 0 ? 'bull' : 'bear'];
      await expect(button).not.toContainText('Structure not read yet');
      if (read?.status === 'unavailable' && read.reason === 'scan_off') await expect(button).toContainText('Structure scan is off on this server');
      await button.click();
      await expect(page.getByTestId('intel-chart-workspace')).toContainText('NIFTY');
    }

    const candidates: number = market.boards.bull.candidates;
    const allBull = market.boards.bull.rows as Array<{ symbol: string }>;
    if (candidates > 25) {
      await expect(bull.getByTestId('intel-board-bull-listed')).toContainText(`Top 25 of ${candidates}`);
      await bull.getByTestId('intel-board-bull-show-all').click();
      await expect(bull.getByTestId('intel-board-row')).toHaveCount(allBull.length, { timeout: 30_000 });
      await expect(bull.getByTestId('intel-board-bull-listed')).toContainText(`All ${candidates} listed`);
      await bull.getByTestId('intel-board-bull-show-all').click();
      await expect(bull.getByTestId('intel-board-row')).toHaveCount(25, { timeout: 30_000 });
      // A search covers every candidate, not just the top 25.
      const deep = allBull[allBull.length - 1].symbol;
      await bull.getByRole('searchbox').fill(deep);
      await expect(bull.getByTestId('intel-board-row').filter({ hasText: deep }).first()).toBeVisible({ timeout: 30_000 });
      await bull.getByRole('searchbox').fill('');
    }

    // ---- Agent votes for the row the customer opens.
    const first = bull.getByTestId('intel-board-row').first();
    if ((await first.count()) > 0) {
      const symbol = allBull[0].symbol;
      await bull.getByTestId('intel-board-row').filter({ hasText: symbol }).first().locator('button').first().click();
      const votesPanel = page.getByTestId('intel-agent-evidence');
      await expect(votesPanel).toContainText(symbol);
      const ev = await (await page.request.get(`${API}/workstation/evidence/${encodeURIComponent(symbol)}`, auth)).json();
      const side = ev.sides?.bull;
      if (side && side.status !== 'none' && side.consensus) {
        await expect(votesPanel.locator('[data-testid^="intel-vote-"]')).toHaveCount(side.consensus.votes.length);
        expect(side.consensus.votes.length).toBe(10);
        const voted = side.consensus.agree + side.consensus.disagree;
        if (side.consensus.agreementPct !== null) {
          await expect(page.getByTestId('intel-votes-agreement')).toContainText(`${side.consensus.agree} of ${voted} agree`);
        }
      } else {
        await expect(votesPanel).toBeVisible();
      }
      // No price-shaped text in the votes.
      expect(PRICE_SHAPED.test(await votesPanel.innerText())).toBe(false);
      await votesPanel.screenshot({ path: 'test-results/core-03-votes.png' });
    }
    await bull.screenshot({ path: 'test-results/core-04-bull-board.png' });
  });
});
