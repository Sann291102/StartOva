import { expect, test } from '@playwright/test';
import {
  askTara,
  chartLine,
  liveBars,
  newPerson,
  passDisciplineGate,
  register,
  settledAnswer,
} from './helpers';

/**
 * Tara says which chart she is reading, before anyone asks her anything.
 *
 * ── WHY THIS IS A JOURNEY AND NOT A STORE TEST ─────────────────────────────
 *
 * The store half of this is five lines and cannot fail interestingly. What
 * can fail — and what the assessment found already failing on the old
 * surfaces — is the gap between a value being in the store and a user being
 * able to see it. `useActiveChart` publishes from an effect inside the chart
 * panel and unpublishes on unmount; whether the right chart wins when two
 * surfaces mount, whether the line survives a timeframe change, and whether
 * the TradingView pane registers at all are all facts about a real mounted
 * tree, not about a reducer.
 *
 * ── WHAT IS PINNED, AND WHAT DELIBERATELY IS NOT ───────────────────────────
 *
 * The bar count and whether a tick has arrived are facts about Binance this
 * minute. So the assertions are on the SHAPE: which instrument, which venue,
 * which timeframe, that a count is stated at all, and — the load-bearing one
 * — that the line and the chart never disagree about what is applied.
 *
 * The embed case is the sharpest assertion here, because it is the one where
 * a plausible answer would be a lie: the iframe is cross-origin, so when the
 * line claims a bar count on a TradingView chart it has invented one.
 */

const SYMBOL = 'BTCUSDT';

/** The levels in words, and the stated reasons an honest run draws nothing. */
const LEVELS = /Resistance: [\d,.]+ to [\d,.]+/;
const REFUSED = /before a level means anything|Price has hardly moved/;
const DREW = /[✓✕] Mark support and resistance — /;

test.describe('the chart Tara is reading', () => {
  test.beforeEach(async ({ page, request }) => {
    const bars = await liveBars(request, SYMBOL);
    test.skip(!bars.ok, 'blocked by environment: the API served no live candles for ' + SYMBOL);

    await register(page, newPerson('ctx'));
  });

  test('names the instrument, venue, timeframe and bar count of the native chart', async ({ page }) => {
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    await expect(page.locator('canvas').first()).toBeVisible();

    // Poll: the line is published from an effect once the bars resolve, so the
    // first paint legitimately has no count yet.
    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toMatch(
      /^BTCUSDT · BINANCE · 1D · \d+ bars · (live|historical) · nothing applied$/,
    );

    const line = await chartLine(page);
    expect(line).not.toContain('NSE');
    expect(Number(line.match(/· (\d+) bars/)?.[1])).toBeGreaterThan(0);
  });

  /**
   * The two provenance mislabels this phase fixes, asserted where the user
   * reads them — on the chart panel, not in Tara's line, which never came
   * from either of them.
   *
   * Both were found by running the app and were invisible to every unit test:
   * the instrument header's `exchange` prop defaulted to 'NSE', so a Binance
   * market was badged as an Indian exchange listing; and the chart caption
   * hardcoded "Dhan", crediting an unrelated Indian-market bridge with bars
   * that came from Binance. §4.9 of the assessment.
   */
  test('credits Binance on the badge, and no Indian exchange', async ({ page }) => {
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    await expect(page.locator('canvas').first()).toBeVisible();

    await expect(page.getByText('BINANCE', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

    const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    expect(body).not.toMatch(/history from Dhan/);

    // No NSE badge anywhere. Scoped by an EXACT text match on purpose: the top
    // bar legitimately carries "· NSE" on its market-session chip, which is
    // about the Indian exchange's hours and not a claim about this instrument.
    // A body-wide /\bNSE\b/ matches that chip and fails on a correct page —
    // the badge this guards is its own element whose whole text is "NSE".
    await expect(page.getByText('NSE', { exact: true })).toHaveCount(0);
  });

  test('follows the timeframe the user switched to', async ({ page }) => {
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toContain('· 1D ·');

    await page.getByRole('radio', { name: '1H', exact: true }).or(page.getByRole('button', { name: '1H', exact: true })).first().click();

    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toContain('· 1H ·');
    // The instrument must not have moved with the timeframe.
    expect(await chartLine(page)).toContain('BTCUSDT · BINANCE');
  });

  /**
   * THE ASSERTION THAT MATTERS. A panel that lists what is applied is worse
   * than no panel at all when it disagrees with the chart — "Support &
   * resistance applied" over a chart with no levels on it. The list is
   * derived from the drawings for exactly this reason, and here that is
   * checked against a real run whose outcome nobody controls: if Tara drew
   * levels the line must name them, and if she refused it must still say
   * nothing is applied.
   */
  test('names what is applied only when it is really on the chart', async ({ page }) => {
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toContain('nothing applied');

    await askTara(page, 'draw support and resistance');
    const answer = await settledAnswer(page, DREW, REFUSED);

    const drewLevels = LEVELS.test(answer);

    if (drewLevels) {
      await expect.poll(() => chartLine(page), { timeout: 20_000 }).toContain('Resistance, Support');
    } else {
      // An indicator that refused clears its own source and draws nothing, so
      // the line must go back to — or stay at — nothing applied. A stored
      // list is what gets this wrong.
      expect(answer).toMatch(REFUSED);
      await expect.poll(() => chartLine(page), { timeout: 20_000 }).toContain('nothing applied');
    }
  });

  /**
   * The TradingView pane in Markets. It renders a cross-origin iframe, so
   * there is nothing on our side that can read a bar out of it or paint a
   * line on it. The line has to say so, and must not state a bar count it
   * cannot have measured.
   */
  test('admits it cannot read the TradingView chart in Markets', async ({ page }) => {
    // Crypto has our own chart by now; currencies are still drawn by TradingView.
    await page.goto('/markets?cat=forex&pair=USDINR');
    await passDisciplineGate(page);

    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toMatch(
      /TradingView's chart — I can't read or draw on this one$/,
    );

    const line = await chartLine(page);
    expect(line).toContain('USDINR');
    // No invented measurements of something we cannot see.
    expect(line).not.toMatch(/bar/);
    expect(line).not.toMatch(/applied/);

    // Asked anyway, she says why not, and does not lead away from the page.
    await askTara(page, 'Draw a trend line here');
    await expect(page.getByText('This chart comes from TradingView, so I can’t draw on it.')).toBeVisible();
    await expect(page).toHaveURL(/\/markets/);

    await askTara(page, 'draw resistance');
    await expect(page.getByText('This chart comes from TradingView, so I can’t draw on it.')).toHaveCount(2);
    await page.waitForTimeout(1000);
    await expect(page).toHaveURL(/\/markets/);
    await expect(page.getByText('Verification failed')).toHaveCount(0);
  });
});
