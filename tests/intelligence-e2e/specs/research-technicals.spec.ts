import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Task 3 (Research and Intelligence), against a RUNNING isolated stack with
 * nothing stubbed:
 *   - GET /research/:symbol/technicals is computed on the server from real
 *     daily candles (crypto from Binance, India from the Dhan bridge), with
 *     every value labelled by evidence kind and no direction words;
 *   - a source that cannot answer gives an unavailable report with a reason,
 *     never numbers;
 *   - the route answers 401 signed out and 400 for a malformed symbol or market;
 *   - Research and the Trade screen's Technicals tab render that report.
 *
 * Indian bars depend on the bridge's Dhan session, so the India checks accept
 * either a full report or an unavailable one, and assert the shape of each.
 */

type Item = { id: string; label: string; kind: string; value: number | null; method: string; reading: string | null; reason?: string };
type Report = {
  symbol: string;
  market: string;
  source: string;
  status: 'ok' | 'unavailable';
  reason?: string;
  bars: number;
  asOf: string | null;
  verified: Item[];
  indicators: Item[];
  observations: Item[];
  supportResistance: { kind: string; levels: Array<{ price: number; touches: number; role: string }>; reason?: string };
  floorPivots: { kind: string; values: Record<string, number> | null };
  note: string;
};

const DIRECTION = /\b(bullish|bearish|buy|sell)\b/i;

function checkShape(r: Report) {
  if (r.status === 'unavailable') {
    expect(r.reason, 'an unavailable report says why').toBeTruthy();
    expect(r.verified).toEqual([]);
    expect(r.indicators).toEqual([]);
    expect(r.floorPivots.values).toBeNull();
    return;
  }
  expect(r.bars).toBeGreaterThanOrEqual(30);
  for (const item of [...r.verified, ...r.indicators, ...r.observations]) {
    expect(['verified', 'calculated', 'observation', 'unavailable']).toContain(item.kind);
    expect(item.method.length).toBeGreaterThan(10);
    if (item.kind === 'unavailable') {
      expect(item.value).toBeNull();
      expect(item.reason).toBeTruthy();
    } else {
      expect(Number.isFinite(item.value)).toBe(true);
    }
  }
  expect(r.verified.find((i) => i.id === 'close')?.kind).toBe('verified');
  expect(r.indicators.find((i) => i.id === 'rsi-14')?.kind).toBe('calculated');
  expect(JSON.stringify([r.verified, r.indicators, r.observations, r.note])).not.toMatch(DIRECTION);
}

test('technicals are computed on the server, labelled, and shown on Research and Trade', async ({ page }) => {
  test.setTimeout(300_000);

  // Signed out: 401.
  expect((await page.request.get(`${API}/research/RELIANCE/technicals`)).status()).toBe(401);

  await registerAndVerify(page, newPerson('technicals'));
  const auth = { Authorization: `Bearer ${await accessToken(page)}` };

  // Malformed input is refused before any source is asked.
  expect((await page.request.get(`${API}/research/${encodeURIComponent('RE/L')}/technicals`, { headers: auth })).status()).toBe(400);
  expect((await page.request.get(`${API}/research/RELIANCE/technicals?market=moon`, { headers: auth })).status()).toBe(400);

  // Crypto: Binance daily bars, public and always on.
  let res = await page.request.get(`${API}/research/BTCUSDT/technicals?market=crypto`, { headers: auth });
  expect(res.status(), await res.text()).toBe(200);
  const crypto = (await res.json()) as Report;
  expect(crypto.market).toBe('CRYPTO');
  expect(crypto.source).toMatch(/Binance/);
  expect(crypto.status, crypto.reason).toBe('ok');
  checkShape(crypto);
  // The 20-day average is the mean of the closes the source reported: recompute
  // it from Binance's own daily klines, excluding today's forming bar.
  const klines = (await (await page.request.get('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=25')).json()) as unknown[][];
  const today = new Date().toISOString().slice(0, 10);
  const complete = klines.filter((k) => new Date(Number(k[0])).toISOString().slice(0, 10) !== today);
  const closes = complete.slice(-20).map((k) => Number(k[4]));
  const sma20 = crypto.indicators.find((i) => i.id === 'sma-20')!;
  expect(sma20.value!).toBeCloseTo(closes.reduce((s, c) => s + c, 0) / 20, 2);

  // India: the Dhan bridge. Either a full report or an unavailable one, never a mix.
  res = await page.request.get(`${API}/research/RELIANCE/technicals?exchange=NSE`, { headers: auth });
  expect(res.status()).toBe(200);
  const india = (await res.json()) as Report;
  expect(india.market).toBe('INDIA');
  checkShape(india);

  // Research page, Technicals section.
  await page.goto('/research?symbol=RELIANCE&section=technicals');
  await passDisciplineGate(page);
  const card = page.getByText(/^Technical analysis/).first();
  await expect(card).toBeVisible({ timeout: 90_000 });
  if (india.status === 'ok') {
    await expect(page.getByTestId('technicals-report')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('floor-pivots')).toContainText('Classic floor pivots');
    await expect(page.getByTestId('technicals-report')).not.toContainText(DIRECTION);
  } else {
    await expect(page.getByText(india.reason!)).toBeVisible({ timeout: 60_000 });
  }

  // Trade screen, Technicals tab, on a crypto pair: the same server report.
  await page.goto('/trade?symbol=BTCUSDT&view=technicals');
  await passDisciplineGate(page);
  const report = page.getByTestId('technicals-report');
  await expect(report).toBeVisible({ timeout: 90_000 });
  await expect(report.locator('[data-evidence="verified"]').first()).toBeVisible();
  await expect(report.locator('[data-evidence="calculated"]').first()).toBeVisible();
  await expect(report.getByTestId('evidence-rsi-14')).toContainText('RSI (14)');
  await expect(report.getByTestId('support-resistance')).toContainText('Support and resistance');
  await expect(report).not.toContainText(DIRECTION);
  await expect(report).toContainText('Binance');

  // A value's method is one click away.
  await report.getByTestId('evidence-sma-20').locator('summary').click();
  await expect(report.getByTestId('evidence-sma-20')).toContainText('How: Mean of the last 20 daily closes.');
});
