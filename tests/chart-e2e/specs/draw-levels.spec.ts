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
const REFUSED = /not enough price history|turned at more than once|did not survive/;
/** The headline when levels were drawn, capturing how many. */
const LEVELS = /(\d+) levels? — /;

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
 * The bars are live Binance klines. How many levels today's BTCUSDT supports,
 * and whether the fit concludes anything about the tolerance, are facts about
 * the market this morning and are deliberately NOT asserted. What is asserted
 * is structural and would have caught every defect found so far: the
 * instrument survives the request, the answer is either levels or a stated
 * refusal, the trace's ticks reflect a chart that was really there, and an
 * inconclusive measurement is never presented as an ordinary result.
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

  test('answers with levels or says why not, and never silently nothing', async ({ page }) => {
    await askTara(page, 'draw support and resistance');

    const said = await settledAnswer(page, DREW, REFUSED);
    const drew = LEVELS.exec(said);

    if (drew) {
      // Drawing succeeded: the verifier must have read them back off the
      // chart, which is the check that a plan cannot pass by merely running.
      expect(said).toMatch(/✓ Make sure a chart is on screen — a chart is on screen/);
      expect(said).toMatch(/✓ Mark support and resistance — support-resistance is on the chart/);
      expect(said).not.toMatch(/✕ /);
      expect(Number(drew[1])).toBeGreaterThan(0);
      // Measured on the bars the chart really loaded, not a second window.
      const shown = /· (\d+) bars/.exec(await chartLine(page))?.[1];
      expect(said).toContain(`Scanned ${shown} bars`);
    } else {
      // A refusal is an answer. It must carry its reason and must not have
      // left levels behind from an earlier run.
      expect(said).toMatch(REFUSED);
    }
  });

  /**
   * The honesty guard.
   *
   * `origin: 'convention'` covers two outcomes — the standard tolerance won a
   * comparison, or nothing was concluded and it was kept for want of an
   * alternative. On real crypto the second is the common case, and it used to
   * render identically to the first: "Grouped at the standard tolerance",
   * which reads as an ordinary result while the trace two lines below said no
   * candidate had beaten chance.
   */
  test('never presents an inconclusive measurement as a result', async ({ page }) => {
    await askTara(page, 'draw support and resistance');
    const said = await settledAnswer(page, DREW, REFUSED);

    test.skip(!LEVELS.test(said), 'no levels drawn on these bars; nothing to say about provenance');

    // Whichever way the fit went, the sentence has to commit to one of the
    // three readings rather than leaving "the standard tolerance" bare.
    expect(said).toMatch(
      /measured on these bars|no worse here than any alternative|nothing here showed price respecting these levels/i,
    );

    // And if the floor was not cleared, the caveat is not optional.
    if (/No candidate cleared the \d+ floor/.test(said)) {
      expect(said).toMatch(/nothing here showed price respecting these levels/i);
      expect(said).toMatch(/not as levels proven to be holding/i);
    }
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
