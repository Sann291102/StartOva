import { expect, test, type APIRequestContext } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * StartOva Intelligence, milestone 2: market breadth, sector strength and the
 * Bullish Strength / Bearish Strength boards, against the real API, a real
 * (throwaway) database and the live-feed bridge's real prices.
 *
 * No test data is involved: the prices are whatever the bridge holds when this
 * runs. Outside market hours that is the last session, and the screen says so.
 * The checks below therefore prove that every figure is computed from the
 * prices it reports, never that any particular stock is on a board.
 *
 * E2E_FEED_URL (default http://127.0.0.1:4600) is read ONLY with GET /quotes,
 * the same read the dashboard makes, to cross-check a row against its source.
 */

const FEED = process.env.E2E_FEED_URL || 'http://127.0.0.1:4600';

type Row = {
  rank: number;
  symbol: string;
  ltp: number;
  changePct: number;
  evidence: Array<{ met: boolean | null }>;
  evidenceMet: number;
  inputs: { previousClose: number; ltp: number; open: number; high: number; low: number; session: string };
};

async function market(request: APIRequestContext, token: string) {
  const res = await request.get(`${API}/workstation/market`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}

test.describe('StartOva Intelligence, milestone 2', () => {
  test('guards, figures that trace to their prices, and the boards on screen', async ({ browser, request }) => {
    test.setTimeout(240_000);

    // ---- two real accounts: B without the capability, A with it.
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    await registerAndVerify(pageB, newPerson('m2-other'));
    const tokenB = await accessToken(pageB);

    await new Promise((r) => setTimeout(r, 15_000)); // signup is throttled on this API

    const ctxA = await browser.newContext();
    const page = await ctxA.newPage();
    await registerAndVerify(page, newPerson('m2-subscriber'));
    const tokenA = await accessToken(page);
    const redeem = await request.post(`${API}/entitlements/redeem`, {
      headers: { Authorization: `Bearer ${tokenA}` },
      data: { code: 'startovasetup100' },
    });
    expect(redeem.status(), await redeem.text()).toBeLessThan(300);

    // ---- guards
    expect((await request.get(`${API}/workstation/market`)).status()).toBe(401);
    expect((await request.get(`${API}/workstation/market`, { headers: { Authorization: 'Bearer not-a-token' } })).status()).toBe(401);
    expect((await request.get(`${API}/workstation/market`, { headers: { Authorization: `Bearer ${tokenB}` } })).status()).toBe(403);

    // ---- the snapshot, checked against itself
    const m = await market(request, tokenA);
    expect(m.status, 'the live-feed bridge must be reachable for this journey').toBe('ok');
    expect(m.rulesVersion).toBe('market-intel-v1');
    const b = m.breadth;

    // ---- Milestone 3: every board row says what structure it has, or why it has none.
    const REASONS = ['not_scanned', 'scan_off', 'old_rules', 'candles_unreachable', 'too_few_candles', 'no_closed_candles'];
    const rows3 = [...m.boards.bull.rows, ...m.boards.bear.rows];
    for (const r of rows3) {
      expect(r.structure, r.symbol).toBeDefined();
      if (r.structure.status === 'ok') {
        expect(['none', 'fresh', 'touched']).toContain(r.structure.ob);
        expect([0, 1, 2]).toContain(r.structure.retest);
        // The newest candle used had closed before the scan, on a 5-minute boundary.
        const closedAt = Date.parse(r.structure.lastClosedAt);
        expect(closedAt % (5 * 60_000)).toBe(0);
        expect(closedAt + 5 * 60_000).toBeLessThanOrEqual(Date.parse(r.structure.scannedAt));
        const text = JSON.stringify(r.structure).toLowerCase();
        for (const word of ['buy', 'sell', 'entry', 'stop-loss', 'target']) expect(text, r.symbol).not.toContain(word);
      } else {
        expect(REASONS).toContain(r.structure.reason);
      }
    }
    if (process.env.E2E_EXPECT_STRUCTURE === '1') {
      expect(m.structure.enabled).toBe(true);
      expect(m.structure.withEvidence).toBeGreaterThan(0);
    }
    expect(b.advancing + b.declining + b.unchanged).toBe(m.universe.ranked);
    expect(b.distribution.reduce((a: number, d: { count: number }) => a + d.count, 0)).toBe(m.universe.ranked);
    expect(m.stages.scanned).toBe(m.universe.ranked);
    expect(m.boards.bull.candidates + m.boards.bear.candidates + b.unchanged).toBe(m.universe.ranked);

    for (const side of ['bull', 'bear'] as const) {
      const rows: Row[] = m.boards[side].rows;
      expect(rows.length).toBeGreaterThan(0);
      rows.forEach((r, i) => {
        expect(r.rank).toBe(i + 1);
        const expected = Math.round(((r.inputs.ltp - r.inputs.previousClose) / r.inputs.previousClose) * 100 * 100) / 100;
        expect(r.changePct, `${r.symbol} change must come from its own inputs`).toBe(expected);
        expect(r.ltp).toBe(r.inputs.ltp);
        expect(r.inputs.session).toBe(m.session);
        expect(side === 'bull' ? r.changePct > 0 : r.changePct < 0).toBe(true);
        expect(r.evidenceMet).toBe(r.evidence.filter((e) => e.met === true).length);
      });
      // Evidence first: the met count never rises down the board.
      for (let i = 1; i < rows.length; i++) expect(rows[i].evidenceMet).toBeLessThanOrEqual(rows[i - 1].evidenceMet);
    }

    // ADR-002: no level, quantity or instruction anywhere in the payload.
    const text = JSON.stringify(m.boards).toLowerCase();
    for (const word of ['"entry', '"stop', '"target', 'quantity', '"qty', 'qualified', 'paper ready']) expect(text).not.toContain(word);

    // ---- one row against its source, when prices are not moving
    if (!m.sessionLive) {
      const feed = await (await request.get(`${FEED}/quotes`)).json();
      const top: Row = m.boards.bull.rows[0];
      const src = (feed.stocks as Array<{ symbol: string; ltp: number; previousClose: number }>).find((q) => q.symbol === top.symbol);
      expect(src, `${top.symbol} must exist in the feed`).toBeTruthy();
      expect(src!.ltp).toBe(top.inputs.ltp);
      expect(src!.previousClose).toBe(top.inputs.previousClose);
    }

    // ---- the screen, as subscriber A
    await page.goto('/intelligence');
    await passDisciplineGate(page);
    // In a live market the ranking moves every few seconds, so the screen is compared
    // with the snapshot the API serves now, not the one checked above a minute ago.
    // (Run outside market hours for a fully stable comparison.)
    const ms = await market(request, tokenA);
    const bull = page.getByTestId('intel-board-bull');
    const bear = page.getByTestId('intel-board-bear');
    await expect(bull.getByRole('heading', { name: /Bullish Strength/ })).toBeVisible();
    await expect(bear.getByRole('heading', { name: /Bearish Strength/ })).toBeVisible();
    await expect(page.getByTestId('intel-board-bull-count')).toHaveText(`${ms.boards.bull.rows.length} / ${ms.boards.bull.candidates}`);
    await expect(page.getByTestId('intel-board-bear-count')).toHaveText(`${ms.boards.bear.rows.length} / ${ms.boards.bear.candidates}`);

    const firstBull = bull.getByTestId('intel-board-row').first();
    await expect(firstBull).toHaveAttribute('data-symbol', ms.boards.bull.rows[0].symbol);
    await expect(bear.getByTestId('intel-board-row').first()).toHaveAttribute('data-symbol', ms.boards.bear.rows[0].symbol);

    // Opening a row shows the prices it was computed from.
    await firstBull.getByRole('button').click();
    const working = firstBull.getByTestId('intel-board-row-working');
    await expect(working).toContainText('Why ranked here');
    await expect(firstBull.getByTestId('intel-board-row-structure')).toBeVisible();
    if (ms.boards.bull.rows[0]?.structure?.status === 'ok') {
      await expect(working.getByTestId('intel-board-row-structure-working')).toContainText('closed 5-minute candles');
    }
    await expect(working.getByTestId('intel-board-row-footer')).toContainText(/Evidence \d\/\d · updated/);
    await expect(working).toContainText('Prev close');
    await expect(working).toContainText(ms.boards.bull.rows[0].inputs.previousClose.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    await expect(working).toContainText('not a probability');
    await page.screenshot({ path: 'test-results/m2-01-triptych.png', clip: (await page.getByTestId('intel-board-bull').boundingBox())! });

    // Search narrows the board to the one symbol.
    const second = ms.boards.bull.rows[1].symbol;
    await bull.getByRole('searchbox').fill(second);
    await expect(bull.getByTestId('intel-board-row')).toHaveCount(1);
    await expect(bull.getByTestId('intel-board-row').first()).toHaveAttribute('data-symbol', second);
    await bull.getByRole('searchbox').fill('');
    // A search lists every candidate, and the list stays that way until asked back
    // to the top 25. Back to the top 25, so the figures below are the snapshot's.
    const backToTop = bull.getByRole('button', { name: 'Show top 25' });
    if (await backToTop.isVisible()) await backToTop.click();
    await expect(page.getByTestId('intel-board-bull-count')).toHaveText(`${ms.boards.bull.rows.length} / ${ms.boards.bull.candidates}`);

    // %Chg re-sorts on screen; the server rank stays on the row.
    await bull.getByRole('button', { name: '%Chg', exact: true }).click();
    const top = [...ms.boards.bull.rows].sort((x: Row, y: Row) => y.changePct - x.changePct || x.rank - y.rank)[0];
    await expect(bull.getByTestId('intel-board-row').first()).toHaveAttribute('data-symbol', top.symbol);
    await expect(bull.getByTestId('intel-board-row').first()).toContainText(`#${top.rank}`);

    // Market intelligence shows the same snapshot's figures.
    const panel = page.getByTestId('intel-market-intel');
    await expect(page.getByTestId('intel-breadth-adv')).toContainText(`${ms.breadth.advancing} advancing`);
    await expect(page.getByTestId('intel-breadth-dec')).toContainText(`${ms.breadth.declining} declining`);
    await expect(page.getByTestId('intel-breadth-label')).toHaveText(ms.breadth.label);
    // Today's picks (top 5 of each board) are marked on the distribution.
    const pickBands = await page.getByTestId('intel-breadth-pick').count();
    if (ms.boards.bull.rows.length + ms.boards.bear.rows.length > 0) expect(pickBands).toBeGreaterThan(0);
    await expect(panel.getByTestId('intel-sector-tile')).toHaveCount(ms.sectors.length);
    await expect(page.getByTestId('intel-index-strength').locator('li')).toHaveCount(ms.indices.length);
    // The core's stage counts come from the Intelligence pass record (intelligence-core.spec.ts).
    // The structure funnel counts the board rows the scan read, or says plainly that none was read.
    const rowsAll = [...ms.boards.bull.rows, ...ms.boards.bear.rows];
    const read = rowsAll.filter((r) => r.structure?.status === 'ok');
    if (read.length > 0) {
      await expect(page.getByTestId('intel-structure-funnel-read')).toContainText(`${read.length}`);
      await expect(page.getByTestId('intel-structure-funnel-read')).toContainText(`rows scanned (of ${rowsAll.length})`);
      const key = (k: string) => read.filter((r) => r.structure?.status === 'ok' && r.structure.state.key === k).length;
      await expect(page.getByTestId('intel-structure-funnel-retesting')).toContainText(String(key('retest-in-progress')));
      await expect(page.getByTestId('intel-structure-funnel-broken')).toContainText(String(key('zone-broken')));
      await expect(page.getByTestId('intel-structure-funnel-active')).toContainText(
        String(key('fresh-untested') + key('retest-in-progress') + key('retested')),
      );
    } else {
      await expect(page.getByTestId('intel-structure-funnel-empty')).toBeVisible();
    }
    await expect(page.getByTestId('intel-brief-breadth')).toContainText(`${ms.breadth.advancing} of ${ms.universe.ranked} F&O up`);
    await panel.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: 'test-results/m2-02-market-intel.png' });
    await page.getByTestId('intel-core').screenshot({ path: 'test-results/m2-03-core.png' });
    await bear.screenshot({ path: 'test-results/m2-04-bear.png' });

    // Nothing on the page reads as a call or as sample data.
    const body = (await page.locator('body').innerText()).toLowerCase();
    for (const phrase of ['sample data', 'bullish opportunities', 'bearish opportunities', 'paper ready', 'prepare paper order']) {
      expect(body).not.toContain(phrase);
    }

    // ---- rate limit on the new route
    let limited = false;
    for (let i = 0; i < 400 && !limited; i++) {
      const r = await request.get(`${API}/workstation/market`, { headers: { Authorization: `Bearer ${tokenA}` } });
      if (r.status() === 429) limited = true;
      else expect(r.status()).toBe(200);
    }
    expect(limited, 'the route must answer 429 when a caller exceeds the limit').toBe(true);

    await ctxA.close();
    await ctxB.close();
  });
});
