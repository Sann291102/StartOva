import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Task 3D-2 (options positioning), against a RUNNING isolated stack with
 * nothing stubbed:
 *   - the daily job (OPTIONS_POSITIONING_SNAPSHOT=on) has stored the last
 *     session's NIFTY chain, read through the stack's own bridge from Dhan;
 *   - GET /research/:symbol/options serves it, and its put/call ratio and OI
 *     totals match the same chain read straight from the bridge now (after the
 *     close OI does not move, so the two reads agree);
 *   - a symbol with nothing stored is unavailable with a reason; signed out is
 *     401; a malformed symbol is 400;
 *   - Research > Options renders it: ratio, totals, the strike ladder with a
 *     hover tooltip and a table view, no direction words.
 *
 * Real market data (Dhan, via the bridge); no TEST DATA prices are used.
 */

const BRIDGE = process.env.E2E_BRIDGE_URL || 'http://127.0.0.1:4610';
const DIRECTION = /\b(bullish|bearish|buy|sell|go long|go short|target)\b/i;

type Session = { tradingDate: string; expiry: string; pcrOi: number | null; totalCallOi: number; totalPutOi: number };
type Positioning =
  | { available: false; reason: string }
  | {
      available: true;
      data: {
        symbol: string;
        latest: Session & { chainAt: string; strikeCount: number; strikes: Array<{ strike: number; callOi: number; putOi: number }> };
        history: Session[];
      };
      provenance: { source: string };
    };

test('stored options positioning is served from real chains and shown on Research', async ({ page }) => {
  test.setTimeout(240_000);

  expect((await page.request.get(`${API}/research/NIFTY/options`)).status()).toBe(401);

  await registerAndVerify(page, newPerson('options'));
  const auth = { Authorization: `Bearer ${await accessToken(page)}` };

  expect((await page.request.get(`${API}/research/${encodeURIComponent('NI/FTY')}/options`, { headers: auth })).status()).toBe(400);

  const none = (await (await page.request.get(`${API}/research/ZZZNOOPTIONS/options`, { headers: auth })).json()) as Positioning;
  expect(none.available).toBe(false);
  if (!none.available) expect(none.reason).toContain('No options positioning is stored for ZZZNOOPTIONS');

  const res = await page.request.get(`${API}/research/NIFTY/options`, { headers: auth });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as Positioning;
  expect(body.available, JSON.stringify(body)).toBe(true);
  if (!body.available) return;
  const l = body.data.latest;
  expect(body.provenance.source).toBe('dhan');
  expect(l.strikes.length).toBeGreaterThan(10);
  expect(l.strikeCount).toBeGreaterThanOrEqual(l.strikes.length);
  expect(body.data.history[body.data.history.length - 1].tradingDate).toBe(l.tradingDate);

  // The same series straight from the bridge: totals and ratio agree with what was stored.
  // The bridge sheds a chain call that would queue behind another (the daily job
  // may be mid-pass), answering an empty chain with a fault; read again then.
  type Chain = { strikes: Array<{ ce: { oi: number } | null; pe: { oi: number } | null }>; chainAt?: string; fault?: string };
  let chain: Chain = { strikes: [] };
  for (let i = 0; i < 6 && !(chain.strikes.length > 0 && chain.chainAt); i++) {
    if (i) await page.waitForTimeout(5_000);
    chain = (await (
      await page.request.get(`${BRIDGE}/optionchain?symbol=NIFTY&expiry=${l.expiry}&stream=0`, { headers: { 'x-startova-caller': 'e2e' } })
    ).json()) as Chain;
  }
  const callOi = chain.strikes.reduce((s, r) => s + (r.ce?.oi ?? 0), 0);
  const putOi = chain.strikes.reduce((s, r) => s + (r.pe?.oi ?? 0), 0);
  expect(chain.chainAt, 'the bridge stamps when it read the chain').toBeTruthy();
  expect(callOi).toBe(l.totalCallOi);
  expect(putOi).toBe(l.totalPutOi);
  expect(l.pcrOi).toBeCloseTo(putOi / callOi, 3);

  // Research > Options.
  await page.goto('/research?symbol=NIFTY&section=options');
  await passDisciplineGate(page);
  const view = page.getByTestId('research-options');
  await expect(view).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('options-pcr-oi')).toContainText(l.pcrOi!.toFixed(2));
  await expect(page.getByTestId('options-as-of')).toContainText('Close of');
  await expect(page.locator('[data-evidence="verified"]').first()).toBeVisible();
  await expect(page.locator('[data-evidence="calculated"]').first()).toBeVisible();

  const ladder = page.getByTestId('options-strike-chart');
  await expect(ladder).toBeVisible();
  const row = ladder.locator(`[data-strike="${l.strikes[0].strike}"]`);
  await row.hover();
  await expect(page.getByTestId('options-strike-tooltip')).toContainText(`Strike`);

  await page.getByRole('group', { name: 'Open interest by strike view' }).getByRole('button', { name: 'Table' }).click();
  await expect(page.getByTestId('options-strike-table')).toBeVisible();
  await expect(page.getByTestId('options-strike-table').locator('tbody tr')).toHaveCount(l.strikes.length);

  await expect(view).not.toContainText(DIRECTION);
});
