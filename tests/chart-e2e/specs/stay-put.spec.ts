import { expect, test } from '@playwright/test';
import {
  askTara,
  chartLine,
  liveBars,
  newPerson,
  passDisciplineGate,
  register,
  taraTranscript,
} from './helpers';

/**
 * Asking for something she cannot draw must not move you.
 *
 * ── WHY THIS CANNOT BE A UNIT TEST ─────────────────────────────────────────
 *
 * `undrawable.test.ts` pins what each utterance RESOLVES to, and that is the
 * right place for the resolver's thirteen-matcher ordering. It cannot pin the
 * thing the user actually complained about, because the plan was never the
 * problem: `['navigate']` was a correct plan, correctly executed, and the
 * user ended up on a different screen. The only assertion that catches that
 * is the URL afterwards.
 *
 * It also cannot cover the executor. A refusal decided in the browser — "that
 * chart is TradingView's" — depends on which component is mounted and what it
 * published, and is reached by a code path the resolver never sees.
 *
 * ── ONE REGISTRATION FOR THE WHOLE FILE ────────────────────────────────────
 *
 * Signup is rate-limited after a handful in a minute, and that limit is the
 * app's own behaviour rather than something to turn down for a test run. One
 * account, created once, keeps every journey in this file executing instead
 * of skipping.
 */

const SYMBOL = 'BTCUSDT';

test.describe.configure({ mode: 'serial' });

test.describe('she stays on the chart you are reading', () => {
  test.beforeAll(async ({ browser, request }) => {
    const bars = await liveBars(request, SYMBOL);
    test.skip(!bars.ok, 'blocked by environment: the API served no live candles for ' + SYMBOL);
    void browser;
  });

  test.beforeEach(async ({ page }) => {
    await register(page, newPerson('put'));
  });

  /**
   * THE REGRESSION, in the user's own words: "must not unnecessarily navigate
   * me to another page or replace my current chart."
   *
   * Before this phase "add RSI to the chart" matched nothing that draws, fell
   * through to the view matcher — which claims the word "chart" — and pushed
   * /trade?view=charts. Someone reading RELIANCE on 1H got the charts tab and
   * a tick beside it.
   */
  test('an indicator we do not have leaves the URL and the chart alone', async ({ page }) => {
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    await expect(page.locator('canvas').first()).toBeVisible();

    await page
      .getByRole('tablist', { name: 'Timeframe' })
      .getByRole('tab', { name: '1H', exact: true })
      .click();
    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toContain('· 1H ·');

    const before = page.url();
    await askTara(page, 'add RSI to the chart');

    await expect
      .poll(() => taraTranscript(page), { timeout: 30_000 })
      .toMatch(/can't draw RSI on the chart/i);

    const answer = await taraTranscript(page);
    // Honest in both directions: RSI is computed today, on the Technicals
    // tab. "I don't have RSI" would be false.
    expect(answer).toMatch(/Technicals tab/);
    // And it names what it CAN do, from the registries rather than a list.
    expect(answer).toMatch(/support and resistance/);

    // Nothing moved. Not the route, not the instrument, not the timeframe.
    expect(page.url()).toBe(before);
    const line = await chartLine(page);
    expect(line).toContain('BTCUSDT');
    expect(line).toContain('· 1H ·');
    expect(line).toContain('nothing applied');
  });

  /**
   * The Markets pane. `chartFocus`'s old guard was `!chartSeries`, and an
   * embed publishes no series — so a draw request from this pane, where the
   * user is plainly looking at a chart, pushed them to /trade on whatever
   * instrument happened to be selected there.
   */
  test('a draw request on the TradingView pane explains instead of moving you', async ({ page }) => {
    await page.goto('/markets?cat=crypto');
    await passDisciplineGate(page);

    const row = page.getByRole('button', { name: /^Open BTC\/USDT chart$/ });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    await expect.poll(() => chartLine(page), { timeout: 30_000 }).toContain("TradingView's chart");

    const before = page.url();
    await askTara(page, 'draw support and resistance');

    await expect
      .poll(() => taraTranscript(page), { timeout: 30_000 })
      .toMatch(/TradingView's, inside an iframe/i);

    // Still on Markets, with the same pane open.
    expect(page.url()).toBe(before);
    expect(page.url()).not.toMatch(/\/trade/);
    await expect.poll(() => chartLine(page), { timeout: 10_000 }).toContain("TradingView's chart");
  });

  /** The two phrases from the brief that must still DO something. */
  test('"explain the current chart" answers rather than switching tabs', async ({ page }) => {
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    await expect(page.locator('canvas').first()).toBeVisible();

    const before = page.url();
    await askTara(page, 'explain the current chart');

    // Either a reading or a stated reason it could not produce one. What it
    // must NOT be is a tab change reported as an answer.
    await expect
      .poll(() => taraTranscript(page), { timeout: 40_000 })
      .toMatch(/explain the current chart/i);
    expect(page.url()).toBe(before);
    expect(page.url()).not.toMatch(/view=charts/);
  });
});
