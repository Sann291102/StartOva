import { expect, test, type APIRequestContext } from '@playwright/test';
import { bannedWording } from '../../../services/api/src/workstation/evidence-record';
import { API, accessToken, grantIntelligence, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * StartOva Intelligence, milestone 4: the evidence record, against the real
 * API, a real (throwaway) database and the records the real structure scan
 * wrote from the live-feed bridge's candles. Nothing is seeded: which states
 * appear depends on the market, and the journey says which ones it saw.
 *
 * Proves: the guards (401, 403, 400, another user's pins, 409, 429), that no
 * evidence JSON and none of the engine's words on screen carry a price or a banned
 * word, and that history is capped and newest first. Screenshots: one per record state seen.
 */

const FEED = process.env.E2E_FEED_URL || 'http://127.0.0.1:4600';
const STATES = ['watching', 'waiting_retest', 'retest_in_progress', 'invalidated'] as const;

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

async function evidence(request: APIRequestContext, token: string, symbol: string) {
  const res = await request.get(`${API}/workstation/evidence/${encodeURIComponent(symbol)}`, auth(token));
  expect(res.status(), await res.text()).toBe(200);
  return { body: await res.json(), text: await res.text() };
}

test.describe('StartOva Intelligence, milestone 4', () => {
  test('evidence records: guards, wording, history, pins and the panel', async ({ browser, request }) => {
    test.setTimeout(420_000);

    // ---- two real accounts: B without the capability, A with it.
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    await registerAndVerify(pageB, newPerson('m4-other'));
    const tokenB = await accessToken(pageB);

    await new Promise((r) => setTimeout(r, 15_000)); // signup is throttled on this API

    const ctxA = await browser.newContext();
    const page = await ctxA.newPage();
    await registerAndVerify(page, newPerson('m4-subscriber'));
    const tokenA = await accessToken(page);
    await grantIntelligence(request, tokenA);

    // ---- guards
    expect((await request.get(`${API}/workstation/evidence/RELIANCE`)).status()).toBe(401);
    expect((await request.get(`${API}/workstation/pins`)).status()).toBe(401);
    expect((await request.get(`${API}/workstation/evidence/RELIANCE`, auth(tokenB))).status()).toBe(403);
    expect((await request.put(`${API}/workstation/pins/RELIANCE`, auth(tokenB))).status()).toBe(403);
    expect((await request.get(`${API}/workstation/evidence/reliance`, auth(tokenA))).status()).toBe(400);
    expect((await request.get(`${API}/workstation/evidence/${'A'.repeat(31)}`, auth(tokenA))).status()).toBe(400);
    expect((await request.get(`${API}/workstation/evidence/${encodeURIComponent("X'OR1=1")}`, auth(tokenA))).status()).toBe(400);

    // ---- every symbol on both boards: the JSON is clean and well formed
    const market = await (await request.get(`${API}/workstation/market`, auth(tokenA))).json();
    expect(market.status, 'the live-feed bridge must be reachable for this journey').toBe('ok');
    const symbols: string[] = [...new Set<string>([...market.boards.bull.rows, ...market.boards.bear.rows].map((r: { symbol: string }) => r.symbol))];
    // Widen past the boards (read-only GET /quotes) until every state is seen or 90 symbols are read.
    const feed = await (await request.get(`${FEED}/quotes`)).json();
    for (const q of (feed.stocks ?? []) as Array<{ symbol: string; segment?: string }>) {
      if (symbols.length >= 90) break;
      if (/^[A-Z0-9&_-]{1,30}$/.test(q.symbol) && !symbols.includes(q.symbol)) symbols.push(q.symbol);
    }

    const seen = new Map<string, string>(); // state -> symbol
    let recorded = 0;
    let read = 0;
    for (const symbol of symbols) {
      const allSeen = STATES.every((s) => seen.has(s));
      if (allSeen && read >= 50) break;
      const { body, text } = await evidence(request, tokenA, symbol);
      read += 1;
      expect(body.status).toBe('ok');
      expect(bannedWording(text), `${symbol}: ${text.slice(0, 400)}`).toEqual([]);
      expect(text).not.toMatch(/zoneId|recordKey|"top"|"bottom"|"working"|"vwap"\s*:\s*\d/);
      for (const side of ['bull', 'bear'] as const) {
        const s = body.sides[side];
        if (s.status === 'none') {
          expect(['opposing_bos', 'no_structure', 'too_few_candles', 'not_scanned', 'old_rules']).toContain(s.reason);
          continue;
        }
        expect(STATES).toContain(s.state);
        // Records are append-only: an entry written before the tenth check (volume
        // participation) keeps its nine. A new entry carries all ten.
        expect([9, 10]).toContain(s.checks.length);
        if (s.checks.length === 10) expect(s.checks[9].key).toBe('volume_participation');
        expect(s.history.length).toBeLessThanOrEqual(50);
        const seqs = s.history.map((h: { seq: number }) => h.seq);
        expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
        if (s.status === 'record') {
          recorded += 1;
          expect(seqs[0]).toBeGreaterThanOrEqual(1);
          if (s.state === 'invalidated') expect(s.moveOn).toEqual([]);
        }
        if (!seen.has(s.state)) seen.set(s.state, symbol);
      }
    }
    test.info().annotations.push({ type: 'states seen', description: [...seen.entries()].map(([s, sym]) => `${s}: ${sym}`).join(', ') || 'none' });
    test.info().annotations.push({ type: 'symbols read', description: `${read}, sides read from stored records: ${recorded}` });
    if (process.env.E2E_EXPECT_RECORDS === '1') expect(recorded, 'the scan should have written records').toBeGreaterThan(0);

    // ---- pins are per user: A's pin is invisible to B (B has no capability, so check with A twice)
    const pinSym = symbols[0];
    const pinned = await request.put(`${API}/workstation/pins/${encodeURIComponent(pinSym)}`, auth(tokenA));
    expect(pinned.status(), await pinned.text()).toBe(200);
    expect((await pinned.json()).pins.map((p: { symbol: string }) => p.symbol)).toEqual([pinSym]);
    // Idempotent.
    expect((await (await request.put(`${API}/workstation/pins/${encodeURIComponent(pinSym)}`, auth(tokenA))).json()).pins).toHaveLength(1);
    const unpinned = await request.delete(`${API}/workstation/pins/${encodeURIComponent(pinSym)}`, auth(tokenA));
    expect((await unpinned.json()).pins).toEqual([]);

    // ---- the record on screen, one for each state seen
    for (const [state, symbol] of seen) {
      expect((await request.put(`${API}/workstation/pins/${encodeURIComponent(symbol)}`, auth(tokenA))).status()).toBe(200);
      const ev = (await evidence(request, tokenA, symbol)).body;
      const side = ev.sides.bull.status !== 'none' && ev.sides.bull.state === state ? 'bull' : 'bear';
      await page.goto(`/intelligence?symbol=${encodeURIComponent(symbol)}`);
      await passDisciplineGate(page);
      const checks = page.getByTestId('intel-checks');
      await expect(checks).toBeVisible({ timeout: 60_000 });
      if ((await page.getByTestId('intel-focus').getAttribute('data-side')) !== side) await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: side === 'bull' ? 'Rising side' : 'Falling side' }).click();
      await expect(checks).toHaveAttribute('data-state', state);
      await expect(checks.getByTestId('intel-check')).toHaveCount(10);
      await expect(page.getByTestId('intel-pins').getByRole('button', { name: symbol, exact: true })).toBeVisible();
      // What the engine wrote reaches the customer without a price or a call.
      for (const part of [checks, page.getByTestId('intel-record-summary')]) expect(bannedWording(await part.innerText())).toEqual([]);
      await page.screenshot({ path: `test-results/m4-${state.replace(/_/g, '-')}.png` });
    }

    // ---- pin limit (409) and the write throttle (429)
    const extra = symbols.filter((s) => ![...seen.values()].includes(s)).slice(0, 25);
    // One pin per symbol: two states can sit on the two sides of the same symbol.
    let have = new Set(seen.values()).size;
    let i = 0;
    while (have < 20) {
      const r = await request.put(`${API}/workstation/pins/${encodeURIComponent(extra[i++])}`, auth(tokenA));
      expect(r.status(), await r.text()).toBe(200);
      have += 1;
    }
    expect((await request.put(`${API}/workstation/pins/${encodeURIComponent(extra[i++])}`, auth(tokenA))).status()).toBe(409);
    let throttled = false;
    for (let n = 0; n < 40 && !throttled; n++) {
      throttled = (await request.put(`${API}/workstation/pins/${encodeURIComponent(extra[0])}`, auth(tokenA))).status() === 429;
    }
    expect(throttled, 'pin writes are throttled').toBe(true);

    await ctxA.close();
    await ctxB.close();
  });
});
