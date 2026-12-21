import { expect, test, type APIRequestContext } from '@playwright/test';
import { bannedWording } from '../../../services/api/src/workstation/evidence-record';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * StartOva Intelligence, milestone 5: the chart workspace, against the real
 * API, a real (throwaway) database, the markers the real structure scan wrote
 * and the live-feed bridge's real candles. Nothing is seeded: which markers
 * appear depends on the market, and the journey says what it saw.
 *
 * Proves (owner decision, 2026-12-20): a customer gets markers as times,
 * kinds and words only. No chart JSON, board working line or panel text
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
  test('chart markers: guards, no prices anywhere, and the chart workspace', async ({ browser, request }) => {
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
    const redeem = await request.post(`${API}/entitlements/redeem`, { ...auth(tokenA), data: { code: 'startovasetup100' } });
    expect(redeem.status(), await redeem.text()).toBeLessThan(300);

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

    // ---- the screen: the chart follows the evidence symbol
    if (withEvents) {
      // Select it through the user's own pins, as a customer would.
      expect((await request.put(`${API}/workstation/pins/${encodeURIComponent(withEvents)}`, auth(tokenA))).status()).toBe(200);
    }
    await page.goto('/intelligence');
    await passDisciplineGate(page);
    const ws = page.getByTestId('intel-chart-workspace');
    await expect(ws).toBeVisible();
    await expect(ws.getByTestId('not-built-yet')).toHaveCount(0);
    if (withEvents) {
      await page.getByTestId('intel-evidence-pins').getByRole('button', { name: withEvents, exact: true }).click();
      await expect(ws).toContainText(`Chart workspace · ${withEvents}`);
      await expect(ws.getByTestId('intel-chart-event').first()).toBeVisible();
    }
    // Six legend switches; gaps start hidden, and a switch toggles.
    const legend = ws.getByTestId('intel-chart-legend');
    await expect(legend.getByRole('button')).toHaveCount(6);
    await expect(legend.getByTestId('intel-chart-kind-fvg')).toHaveAttribute('aria-pressed', 'false');
    await legend.getByTestId('intel-chart-kind-bos').click();
    await expect(legend.getByTestId('intel-chart-kind-bos')).toHaveAttribute('aria-pressed', 'false');
    await legend.getByTestId('intel-chart-kind-bos').click();

    // Candles from the feed route, or a named reason; never a blank box.
    await expect(ws.locator('canvas').first().or(ws.getByTestId('intel-chart-candles-unavailable'))).toBeVisible({ timeout: 30_000 });

    // No price or banned word anywhere in the panel's text.
    const panelText = await ws.innerText();
    expect(bannedWording(panelText), panelText.slice(0, 600)).toEqual([]);

    // "Open the 5m chart" in the evidence panel scrolls here.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByTestId('intel-evidence-chart').click();
    await expect(page).toHaveURL(/#intel-chart$/);
    await expect(ws).toBeInViewport();
    await ws.screenshot({ path: test.info().outputPath('m5-chart-workspace.png') });

    await ctxA.close();
    await ctxB.close();
  });
});
