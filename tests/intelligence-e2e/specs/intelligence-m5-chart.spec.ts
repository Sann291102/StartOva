import { expect, test, type APIRequestContext } from '@playwright/test';
import { bannedWording } from '../../../services/api/src/workstation/evidence-record';
import { API, accessToken, grantIntelligence, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * StartOva Intelligence, milestone 5: the chart workspace, against the real
 * API, a real (throwaway) database, the markers the real structure scan wrote
 * and the live-feed bridge's real candles. Nothing is seeded: which markers
 * appear depends on the market, and the journey says what it saw.
 *
 * Proves (owner decision, 2026-12-20): a customer gets markers as times,
 * kinds and words only. No chart JSON, board working line or mark
 * carries a price, a zone edge or a VWAP value. Guards: 401, 403, 400.
 */

const KINDS = ['zone_formed', 'zone_retest', 'zone_broken', 'bos', 'sweep', 'fvg'];
const REASONS = ['display_not_permitted', 'scan_off', 'not_scanned', 'old_rules', 'too_few_candles', 'candles_unreachable'];
/** ISO times are the only numbers with a fraction a chart response may hold; drop them before the price check. */
const withoutTimes = (text: string) => text.replace(/"(at|lastClosedAt|scannedAt)":"[^"]+"/g, '');

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

async function chart(request: APIRequestContext, token: string, symbol: string) {
  const res = await request.get(`${API}/workstation/chart/${encodeURIComponent(symbol)}`, auth(token));
  const text = await res.text();
  expect(res.status(), text).toBe(200);
  return { body: JSON.parse(text), text };
}

test.describe('StartOva Intelligence, milestone 5', () => {
  test('chart markers: guards, no prices anywhere, and the chart of one stock', async ({ browser, request }) => {
    test.setTimeout(420_000);

    // ---- two real accounts: B without the capability, A with it.
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    await registerAndVerify(pageB, newPerson('m5-other'));
    const tokenB = await accessToken(pageB);

    await new Promise((r) => setTimeout(r, 15_000)); // signup is throttled on this API

    const ctxA = await browser.newContext();
    const page = await ctxA.newPage();
    await registerAndVerify(page, newPerson('m5-subscriber'));
    const tokenA = await accessToken(page);
    await grantIntelligence(request, tokenA);

    // ---- guards
    expect((await request.get(`${API}/workstation/chart/RELIANCE`)).status()).toBe(401);
    expect((await request.get(`${API}/workstation/chart/RELIANCE`, auth(tokenB))).status()).toBe(403);
    expect((await request.get(`${API}/workstation/chart/reliance`, auth(tokenA))).status()).toBe(400);
    expect((await request.get(`${API}/workstation/chart/${'A'.repeat(31)}`, auth(tokenA))).status()).toBe(400);
    expect((await request.get(`${API}/workstation/chart/${encodeURIComponent("X'OR1=1")}`, auth(tokenA))).status()).toBe(400);

    // ---- the boards: working lines carry no price (the leak this milestone closed)
    const marketRes = await request.get(`${API}/workstation/market`, auth(tokenA));
    // Say what came back when it is not the snapshot (seen once after other journeys: status undefined).
    expect(marketRes.status(), (await marketRes.text()).slice(0, 300)).toBe(200);
    const market = await marketRes.json();
    expect(market.status, 'the live-feed bridge must be reachable for this journey').toBe('ok');
    const rows = [...market.boards.bull.rows, ...market.boards.bear.rows] as Array<{ symbol: string; structure?: { status: string; working?: string[] } }>;
    for (const r of rows) {
      for (const w of r.structure?.status === 'ok' ? (r.structure.working ?? []) : []) expect(w, `${r.symbol} working`).not.toMatch(/\d[\d,]*\.\d{2}/);
    }

    // ---- every board symbol: the chart JSON is clean and well formed
    const symbols = [...new Set(rows.map((r) => r.symbol))];
    const kindsSeen = new Set<string>();
    let withEvents: string | null = null;
    let ok = 0;
    for (const symbol of symbols) {
      const { body, text } = await chart(request, tokenA, symbol);
      expect(bannedWording(withoutTimes(text)), `${symbol}: ${text.slice(0, 400)}`).toEqual([]);
      expect(text).not.toMatch(/"(top|bottom|vwap|pool|price|edge|entry|stop|target)"/);
      if (body.status === 'unavailable') {
        expect(REASONS).toContain(body.reason);
        continue;
      }
      ok += 1;
      expect(body.events.length).toBeLessThanOrEqual(120);
      const times = body.events.map((e: { at: string }) => Date.parse(e.at));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      for (const e of body.events) {
        expect(Object.keys(e).sort()).toEqual(['at', 'kind', 'label', 'side']);
        expect(KINDS).toContain(e.kind);
        expect(['bull', 'bear']).toContain(e.side);
        expect(Date.parse(e.at)).toBeLessThanOrEqual(Date.parse(body.lastClosedAt));
        kindsSeen.add(e.kind);
      }
      if (!withEvents && body.events.length > 0) withEvents = symbol;
    }
    test.info().annotations.push({ type: 'charts read', description: `${symbols.length} symbols, ${ok} with scan markers` });
    test.info().annotations.push({ type: 'marker kinds seen', description: [...kindsSeen].join(', ') || 'none' });
    if (process.env.E2E_EXPECT_MARKERS === '1') expect(withEvents, 'the scan should have written markers').not.toBeNull();

    // ---- the day of one stock on screen, with the same marks as words and times
    const symbol = withEvents ?? symbols[0];
    await page.goto(`/intelligence?symbol=${encodeURIComponent(symbol)}`);
    await passDisciplineGate(page);
    await expect(page.getByTestId('focus-chart').or(page.getByTestId('intel-day-missing'))).toBeVisible({ timeout: 60_000 });
    if (withEvents && (await page.getByTestId('focus-chart').isVisible())) {
      const kinds = page.getByRole('group', { name: 'Which marks' });
      const box = kinds.getByRole('checkbox').first();
      if (await box.isVisible().catch(() => false)) {
        const marks = page.getByTestId('focus-mark');
        for (const name of await kinds.getByRole('checkbox').all()) await name.setChecked(true);
        await expect(marks.first()).toBeVisible();
        for (const text of await marks.allTextContents()) expect(text).not.toMatch(/\d[\d,]*\.\d{2}/);
        await page.getByRole('button', { name: 'Marks', exact: true }).click();
        await expect(marks).toHaveCount(0);
      }
    }
    await page.screenshot({ path: test.info().outputPath('m5-chart.png') });

    await ctxA.close();
    await ctxB.close();
  });
});
