import { expect, test, type APIRequestContext } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, registerAndVerify } from './helpers';

/**
 * Market stage, phase 2: the guarded data route, and the stage drawn from it.
 * Needs the isolated stack with WORKSTATION_STRUCTURE_SCAN=on, one finished
 * scan, and E2E_FEED_URL set to the feed that API reads: every value the route
 * serves is recomputed here from that feed's own candles.
 */
const FEED = process.env.E2E_FEED_URL;
const OPEN = (day: string) => Date.parse(`${day}T09:15:00+05:30`);
const M5 = 300_000;

type Candle = { timestamp: number; open: number; high: number; low: number; close: number; volume: number };
type Stock = {
  symbol: string;
  previousClose: number;
  history: { status: 'ok'; lastClosedAt: string; path: (number | null)[]; profile: { rising: number[]; falling: number[] } | null } | { status: 'unavailable'; reason: string };
};

/** The feed's own candles. A named fault (the shared Dhan rate limit) is waited out, never read as "no candles". */
async function source(request: APIRequestContext, symbol: string): Promise<Candle[]> {
  for (let attempt = 0; ; attempt++) {
    const body = (await (await request.get(`${FEED}/candles?symbol=${encodeURIComponent(symbol)}&interval=5m&days=8`)).json()) as { candles: Candle[]; fault?: string };
    if (!body.fault) return body.candles;
    expect(attempt, `${symbol}: the source feed keeps answering "${body.fault}"`).toBeLessThan(6);
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

test('the stage serves exactly what the source candles say, to people with access only', async ({ page, request }) => {
  test.skip(!FEED, 'Set E2E_FEED_URL to the feed the API under test reads.');
  const anonymous = await request.get(`${API}/workstation/stage`);
  expect(anonymous.status()).toBe(401);

  await registerAndVerify(page, newPerson('stage'));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  for (const path of ['stage', 'stage/candles?symbols=AAA']) expect((await request.get(`${API}/workstation/${path}`, { headers })).status()).toBe(403);
  await page.goto('/dev/market-stage');
  await expect(page.getByTestId('stage-problem')).toContainText('no Intelligence access');

  await grantIntelligence(request, await accessToken(page));
  for (const bad of ['', 'a b', 'AAA,', Array(13).fill('AAA').join()]) {
    expect((await request.get(`${API}/workstation/stage/candles`, { headers, params: { symbols: bad } })).status()).toBe(400);
  }

  const res = await request.get(`${API}/workstation/stage`, { headers });
  expect(res.status()).toBe(200);
  const stage = (await res.json()) as { status: string; session: string; marketOpen: boolean; stocks: Stock[]; excluded: { symbol: string; reason: string }[]; scan: { withHistory: number } };
  expect(stage.status).toBe('ok');

  // Nobody is dropped silently: ranked + excluded is every row the feed carries.
  const quotes = (await (await request.get(`${FEED}/quotes`)).json()) as { stocks: { symbol: string }[] };
  expect([...stage.stocks, ...stage.excluded].map((s) => s.symbol).sort()).toEqual(quotes.stocks.map((s) => s.symbol).sort());

  let compared = 0;
  for (const s of stage.stocks) {
    const candles = await source(request, s.symbol);
    const day = candles.filter((c) => c.timestamp >= OPEN(stage.session) && c.timestamp < OPEN(stage.session) + 75 * M5);
    if (s.history.status !== 'ok') {
      if (!stage.marketOpen) expect(day, `${s.symbol}: ${s.history.reason}, yet the feed has candles`).toEqual([]);
      continue;
    }
    const last = Date.parse(s.history.lastClosedAt);
    const closed = new Map(day.filter((c) => c.timestamp <= last).map((c) => [(c.timestamp - OPEN(stage.session)) / M5, c]));
    s.history.path.forEach((pct, slot) => {
      const c = closed.get(slot);
      if (!c) expect(pct, `${s.symbol} slot ${slot} has no candle`).toBeNull();
      else expect(Math.abs(pct! - ((c.close - s.previousClose) / s.previousClose) * 100), `${s.symbol} slot ${slot}`).toBeLessThanOrEqual(0.0051);
      compared += 1;
    });
    expect(s.history.path.filter((v) => v !== null)).toHaveLength(closed.size);
    if (s.history.profile) {
      // The shape keeps the split between rising and falling candles' volume.
      const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
      const vol = (up: boolean) => sum([...closed.values()].filter((c) => c.close >= c.open === up).map((c) => c.volume));
      const served = sum(s.history.profile.rising) / (sum(s.history.profile.rising) + sum(s.history.profile.falling));
      expect(Math.abs(served - vol(true) / (vol(true) + vol(false))), `${s.symbol} volume split`).toBeLessThan(0.005);
    }
  }
  expect(compared).toBeGreaterThan(0);
  console.log(`compared ${compared} path points across ${stage.scan.withHistory} stocks; no history: ${stage.stocks.filter((s) => s.history.status !== 'ok').map((s) => s.symbol).join(', ') || 'none'}`);

  const some = stage.stocks.filter((s) => s.history.status === 'ok').slice(0, 6);
  const bars = (await (await request.get(`${API}/workstation/stage/candles`, { headers, params: { symbols: some.map((s) => s.symbol).join() } })).json()) as { stocks: { symbol: string; session: string; bars: number[][] }[] };
  expect(bars.stocks).toHaveLength(some.length);
  for (const s of bars.stocks) {
    const candles = await source(request, s.symbol);
    const byTime = new Map(candles.map((c) => [c.timestamp, c]));
    for (const [slot, open, high, low, close, volume] of s.bars) expect(byTime.get(OPEN(s.session) + slot * M5)).toMatchObject({ open, high, low, close, volume });
  }
});

test('the stage page draws the route, and the browser never fetches candles stock by stock', async ({ page, request }) => {
  await registerAndVerify(page, newPerson('stage-page'));
  await grantIntelligence(request, await accessToken(page));
  const calls: string[] = [];
  page.on('request', (r) => calls.push(new URL(r.url()).pathname));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/dev/market-stage');
  await expect(page.getByTestId('stage-source')).toContainText(/session \d{4}-\d\d-\d\d · \d+ stocks · paths for \d+/);
  await expect(page.getByTestId('stage-row').first()).toBeAttached();
  await expect.poll(() => calls.filter((c) => c.endsWith('/workstation/stage/candles')).length).toBeGreaterThan(0);
  await page.waitForTimeout(4_500); // the opening replay
  await page.screenshot({ path: test.info().outputPath('stage.png') });
  expect(calls.filter((c) => c.includes('/feed/candles'))).toEqual([]);
  expect(calls.filter((c) => c.endsWith('/workstation/stage/candles')).length).toBeLessThanOrEqual(3);
  expect(errors).toEqual([]);
});
