import { expect, test, type Page } from '@playwright/test';
import { askTara, chartLine, liveBars, newPerson, passDisciplineGate, register, settledAnswer, taraTranscript } from './helpers';

/**
 * Support and resistance on LIVE Binance bars. How many zones there are is the market's
 * business that day. What is pinned: the instrument survives the request, every price she
 * names is a real high or low of the bars the exchange sent, the two sides never mix, and
 * she says that it is about the past.
 *
 * The steps are read after the check has run: until then a step has a dot and no tick.
 */
const SYMBOL = 'BTCUSDT';
const DREW = /[✓✕] Mark support and resistance — /;
/** The stated reasons an honest run draws nothing. */
const REFUSED = /before a level means anything|Price has hardly moved/;
const SPAN = /([\d,.]+\d) to ([\d,.]+\d)/g;
const zones = (said: string) => Array.from(said.matchAll(SPAN)).map(([, a, b]) => ({ bottom: Number(a!.replace(/,/g, '')), top: Number(b!.replace(/,/g, '')) }));

/** The candles of the time the chart is on. The newest one still moves. */
async function bars(page: Page) {
  const tf = /BINANCE · (\w+) ·/.exec(await chartLine(page))![1]!.toLowerCase();
  const res = await page.request.get(`/api/crypto/candles/${SYMBOL}?interval=${tf}&limit=1000`);
  return ((await res.json()) as { candles: Array<{ high: number; low: number }> }).candles;
}

test.describe('Tara draws levels on the chart in front of the user', () => {
  test.beforeEach(async ({ page, request }) => {
    const live = await liveBars(request, SYMBOL);
    test.skip(!live.ok, 'blocked by environment: the API served no live candles for ' + SYMBOL);
    await register(page, newPerson('chart'));
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    await expect(page.getByText(SYMBOL).first()).toBeVisible();
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toMatch(/BTCUSDT · BINANCE · \w+ · [1-9]\d* bars/);
  });

  test('both sides, on real highs and lows, on the chart that was open', async ({ page }) => {
    await askTara(page, 'draw support and resistance');
    const said = await settledAnswer(page, DREW, REFUSED);
    await expect(page).toHaveURL(new RegExp(`symbol=${SYMBOL}`));
    if (REFUSED.test(said)) return;

    expect(said).toMatch(/✓ Mark support and resistance — resistance and support are on the chart/);
    expect(said).not.toMatch(/✕ /);
    expect(said).toContain('Nobody knows if it turns there again.');
    const all = await bars(page), [, r, s] = /Resistance: (.*?) Support: (.*?)(?: \w+ at [\d,.]+ to [\d,.]+ was closed| These are places)/.exec(said)!;
    const [up, down] = [zones(r!), zones(s!)];
    expect(up.length).toBeGreaterThan(0);
    expect(down.length).toBeGreaterThan(0);
    for (const z of up) expect(all.some((b) => Math.abs(b.high - z.top) < 0.011), `${z.top} is a high`).toBe(true);
    for (const z of down) expect(all.some((b) => Math.abs(b.low - z.bottom) < 0.011), `${z.bottom} is a low`).toBe(true);
    expect(Math.min(...up.map((z) => z.bottom))).toBeGreaterThan(Math.max(...down.map((z) => z.top)));
  });

  test('one side goes, the other stays, and both can go', async ({ page }) => {
    await askTara(page, 'draw support and resistance');
    test.skip(REFUSED.test(await settledAnswer(page, DREW, REFUSED)), 'no levels on these bars');
    await askTara(page, 'remove resistance');
    await expect.poll(() => taraTranscript(page), { timeout: 30_000 }).toMatch(/✓ Remove resistance — resistance is off the chart/);
    const line = await chartLine(page);
    expect(line).toContain('Support');
    expect(line).not.toContain('Resistance');
    await askTara(page, 'clear the levels');
    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toContain('nothing applied');
    await expect(page).toHaveURL(new RegExp(`symbol=${SYMBOL}`));
  });
});
