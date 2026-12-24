import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The last pass on the agents' page and the agents' votes on a record, against a
 * RUNNING isolated stack whose structure scan is on. Nothing is stubbed: the pass,
 * its counts and the votes are whatever the stack's own scan wrote. Say in the
 * report whether the prices were live, recorded, or TEST DATA.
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

test.describe('The last pass and the votes', () => {
  test('a subscriber reads the recorded pass step by step, and who agrees on a record', async ({ page }) => {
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

    await page.goto('/intelligence?view=agents');
    await passDisciplineGate(page);
    const pass = page.getByTestId('intel-pass');
    await expect(pass).toBeVisible();
    await expect(pass).not.toHaveAttribute('data-status', 'running', { timeout: 300_000 });
    const now = await pipeline(page.request, token);
    const run = now.lastOk ?? now.latest!;
    for (const s of run.stages) await expect(pass.locator(`[data-testid="intel-step"][data-key="${s.key}"]`)).toHaveAttribute('data-count', String(s.count));
    // A step says what it counts; the last three list their records.
    await pass.locator('[data-key="liquidity"]').click();
    await expect(pass.getByRole('heading', { level: 2 })).toContainText('swept an earlier swing');
    await expect(page.getByTestId('intel-open-records')).toHaveCount(0);

    // ---- The votes on the record of the strongest stock.
    const market = await (await page.request.get(`${API}/workstation/market`, auth)).json();
    test.skip(market.status !== 'ok', `No market snapshot on this stack (${market.status}).`);
    const symbol = (market.boards.bull.rows as Array<{ symbol: string }>)[0]?.symbol;
    if (symbol) {
      const ev = await (await page.request.get(`${API}/workstation/evidence/${encodeURIComponent(symbol)}`, auth)).json();
      const side = ev.sides?.bull;
      await page.goto(`/intelligence?symbol=${encodeURIComponent(symbol)}`);
      await expect(page.getByTestId('intel-checks')).toBeVisible({ timeout: 60_000 });
      if (side && side.status !== 'none' && side.consensus) {
        const votes = page.getByTestId('intel-votes');
        await expect(votes).toHaveAttribute('data-agree', String(side.consensus.agree));
        await expect(votes).toHaveAttribute('data-disagree', String(side.consensus.disagree));
        expect(side.consensus.votes.length).toBe(10);
        expect(PRICE_SHAPED.test(await votes.innerText())).toBe(false);
      }
    }
  });
});
