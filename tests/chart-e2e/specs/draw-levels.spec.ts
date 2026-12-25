import { expect, test } from '@playwright/test';
import {
  askTara,
  chartLine,
  liveBars,
  newPerson,
  passDisciplineGate,
  register,
  settledAnswer,
  taraTranscript,
} from './helpers';

/**
 * A step the verifier has finished reading back, tick or cross.
 *
 * Polling for the ANSWER text instead of this is a race, and it cost an
 * afternoon: `useAssistant` renders the narration immediately and only writes
 * the step verdicts after `VERIFY_SETTLE_MS` (350 ms), so a test that reads
 * the transcript as soon as the sentence appears sees the pending bullet `·`
 * where a human, half a second later, sees `✓`. Both symbols are accepted
 * here on purpose — a CROSS is a legitimate outcome and must be asserted on,
 * not waited out until the timeout.
 */
const DREW = /[✓✕] Mark support and resistance — /;
const CLEARED = /[✓✕] Clear the indicator drawings — /;
/** The stated reasons an honest run produces nothing. */
const REFUSED = /too few candles on your screen|cannot see which part of the chart/;
/** Both zones, with their prices: the lowest and the highest on the screen. */
const ZONES = /Support is ([\d,.]+) to ([\d,.]+), the lowest prices on your screen\. .*Resistance is ([\d,.]+) to ([\d,.]+), the highest prices on your screen\./;
const number = (s: string) => Number(s.replace(/,/g, ''));

/**
 * Tara draws support and resistance on the chart the user is actually reading.
 *
 * ── WHY THIS SUITE EXISTS ──────────────────────────────────────────────────
 *
 * Every defect it covers was green under the unit tests and visible within
 * seconds in a browser. The unit tests assert the ACTIONS a sentence plans;
 * these assert what happens to the user. The two came apart badly: the plan
 * `['navigate', 'chartIndicator']` was correct action by action, and in a
 * browser it moved someone off the BTCUSDT chart they were reading onto an
 * empty default one before drawing nothing on it.
 *
 * ── WHAT IS PINNED, AND WHAT CANNOT BE ─────────────────────────────────────
 *
 * The bars are live Binance klines, so no price is written down here. What is
 * asserted: the instrument survives the request, support is the lowest and
 * resistance the highest price of bars the exchange really sent (the owner's
 * definition, 25 December 2026), and the trace's ticks reflect a chart that was
 * really there.
 */

const SYMBOL = 'BTCUSDT';

test.describe('Tara draws levels on the chart in front of the user', () => {
  test.beforeEach(async ({ page, request }) => {
    const bars = await liveBars(request, SYMBOL);
    test.skip(!bars.ok, 'blocked by environment: the API served no live candles for ' + SYMBOL);

    await register(page, newPerson('chart'));
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    // The chart has to have bars before the question means anything.
    await expect(page.getByText(SYMBOL).first()).toBeVisible();
    await expect(page.locator('canvas').first()).toBeVisible();
  });

  /**
   * THE REGRESSION. Before `chartFocus` this ended on `/trade` with NIFTY
   * loaded, and every assertion about Tara's reply still passed.
   */
  test('keeps the instrument it was asked about', async ({ page }) => {
    await askTara(page, 'draw support and resistance');
    await settledAnswer(page, DREW, REFUSED);

    await expect(page).toHaveURL(new RegExp(`symbol=${SYMBOL}`));
    await expect(page.getByText(SYMBOL).first()).toBeVisible();
  });

  test('support is the lowest zone and resistance the highest, one of each', async ({ page, request }) => {
    await page.getByRole('group', { name: 'Time of one candle' }).getByRole('button', { name: '15m' }).click();
    await page.waitForTimeout(3000);
    await askTara(page, 'draw support and resistance');
    const said = await settledAnswer(page, DREW, REFUSED);
    expect(said).toMatch(/✓ Mark support and resistance — support-resistance is on the chart/);
    const found = ZONES.exec(said);
    expect(found, said.slice(-600)).toBeTruthy();
    const [low, lowTop, highBottom, high] = found!.slice(1).map(number) as [number, number, number, number];
    expect(low).toBeLessThan(lowTop);
    expect(lowTop).toBeLessThan(highBottom);
    expect(highBottom).toBeLessThan(high);
    // The ends are a low and a high of real bars, and no bar between them in time goes beyond.
    const { candles } = (await (await request.get(`/api/crypto/candles/${SYMBOL}?interval=15m&limit=1000`)).json()) as { candles: Array<{ low: number; high: number }> };
    const near = (a: number, b: number) => Math.abs(a - b) < 0.011;
    const at = [candles.findLastIndex((c) => near(Number(c.low), low)), candles.findLastIndex((c) => near(Number(c.high), high))].sort((a, b) => a - b) as [number, number];
    expect(at[0]).toBeGreaterThanOrEqual(0);
    for (const c of candles.slice(at[0], at[1] + 1)) {
      expect(Number(c.low)).toBeGreaterThanOrEqual(low - 0.011);
      expect(Number(c.high)).toBeLessThanOrEqual(high + 0.011);
    }
  });

  test('“where is resistance at” answers with its price, and leaves the support that is drawn', async ({ page }) => {
    await askTara(page, 'draw support');
    await expect.poll(() => taraTranscript(page), { timeout: 30_000 }).toMatch(/Support is [\d,.]+ to [\d,.]+, the lowest prices/);
    await askTara(page, 'where is resistance at');
    await expect.poll(() => taraTranscript(page), { timeout: 30_000 }).toMatch(/Resistance is [\d,.]+ to [\d,.]+, the highest prices/);
    await askTara(page, 'is the support still holding?');
    await expect.poll(() => taraTranscript(page), { timeout: 30_000 }).toMatch(/Yes, so far\. The last finished bar did not close below|No\. A bar closed below/);
  });

  test('clears what it drew, on the same chart', async ({ page }) => {
    await askTara(page, 'draw support and resistance');
    await settledAnswer(page, DREW, REFUSED);

    await askTara(page, 'clear the levels');
    // `settledAnswer` is deliberately not reused here: it ORs in the refusal
    // reasons, and the draw answer already sitting in this transcript could
    // contain one, so the poll would return before the clear even ran.
    await expect
      .poll(async () => await taraTranscript(page), { timeout: 30_000 })
      .toMatch(CLEARED);

    const said = await taraTranscript(page);
    expect(said).toMatch(/✓ Clear the indicator drawings — .*indicator drawings are cleared/);
    await expect(page).toHaveURL(new RegExp(`symbol=${SYMBOL}`));
  });
});
