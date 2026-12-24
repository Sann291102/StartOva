import { expect, test, type Page } from '@playwright/test';
import { askTara, liveBars, newPerson, openTara, passDisciplineGate, register } from './helpers';

/**
 * Asking Tara to draw, end to end: a real account, the real Trade page, live bars of
 * BTCUSDT. How many levels or gaps there are is the market's business; what is pinned
 * is that she answers, that the picture comes before the words, and what she never does.
 */
const SYMBOL = 'BTCUSDT';
const chart = (page: Page) => page.locator('[data-chart-engine="vela"]').first();
const talk = (page: Page) => page.locator('[aria-live="polite"]').last();
const still = (page: Page) => expect(chart(page)).not.toHaveAttribute('data-tara', 'drawing', { timeout: 12_000 });

test.describe('Tara draws while you watch', () => {
  test.beforeEach(async ({ page, request }) => {
    const bars = await liveBars(request, SYMBOL);
    test.skip(!bars.ok, 'blocked by environment: the API served no live candles for ' + SYMBOL);
    await register(page, newPerson('star'));
    await page.goto(`/trade?symbol=${SYMBOL}`);
    await passDisciplineGate(page);
    await expect(chart(page).locator('canvas').first()).toBeVisible();
    await openTara(page);
    await expect(page.getByText(/BTCUSDT · BINANCE · \w+ · [1-9]\d* bars/)).toBeVisible();
  });

  test('the picture first, then the words, on the chart that was open', async ({ page }) => {
    await askTara(page, 'Mark the last swing low');
    await expect(page.getByTestId('tara-doing')).toHaveText(/Working on the chart, \d+ of 2/);
    await expect(talk(page)).not.toContainText('The last swing low is');
    await expect(talk(page)).toContainText(/The last swing low is [\d,.]+, \d+ bars? ago\./, { timeout: 12_000 });
    await expect(talk(page)).toContainText('✓ Mark the last swing low — it is on the chart');
    await expect(page).toHaveURL(new RegExp(`symbol=${SYMBOL}`));
  });

  test('undo takes back one request, clear takes all of hers', async ({ page }) => {
    const applied = page.getByText(/BTCUSDT · BINANCE/);
    await askTara(page, 'Mark the last swing low');
    await still(page);
    await askTara(page, 'Mark the last swing high');
    await still(page);
    await expect(applied).toContainText('Last swing high, Last swing low');
    await askTara(page, 'Undo that');
    await expect(talk(page)).toContainText('left the earlier ones');
    await expect(applied).not.toContainText('Last swing high');
    await expect(applied).toContainText('Last swing low');
    await askTara(page, 'Clear your drawings');
    await expect(talk(page)).toContainText('My drawings are gone. The ones you made yourself stay.');
    await expect(applied).toContainText('nothing applied');
  });

  test('averages: not without enough bars, and never more than three', async ({ page }) => {
    await askTara(page, 'Add the 450 average');
    await expect(talk(page)).toContainText('An average of 450 bars needs 450 bars.');
    for (const ask of ['Add the 200 average', 'Add the 20 EMA', 'Add one more average']) {
      await askTara(page, ask);
      await expect(talk(page)).toContainText({ 'Add the 200 average': 'SMA 200 is ', 'Add the 20 EMA': 'EMA 20 is ', 'Add one more average': 'SMA 50 is ' }[ask]!);
    }
    await askTara(page, 'Add one more average');
    await expect(talk(page)).toContainText('I added SMA 10 and took away SMA 200.');
    await askTara(page, 'keep both');
    await expect(talk(page)).toContainText('SMA 200 is back.');
  });

  test('an indicator: the star follows it, and she says the number the chart shows', async ({ page }) => {
    await askTara(page, 'Add RSI');
    await expect(chart(page)).toHaveAttribute('data-tara', 'drawing');
    await expect(talk(page)).toContainText(/RSI 14 is \d+\.\d\. The lines at 30 and 70/, { timeout: 12_000 });
    const said = /RSI 14 is (\d+\.\d)/.exec(await talk(page).innerText())![1]!;
    // The legend of the chart, written by the library itself. A live price may move it a little.
    const legend = Number(/RSI\s+(\d+\.\d+)/.exec((await chart(page).innerText()).replace(/\s+/g, ' '))![1]);
    expect(Math.abs(legend - Number(said))).toBeLessThan(1);

    await askTara(page, 'Did the averages cross?');
    await expect(talk(page)).toContainText(/The last cross was \d+ bars? ago: EMA 9 went (above|below) EMA 21\.|have not crossed/, { timeout: 12_000 });
    await askTara(page, 'Undo that');
    await expect(talk(page)).toContainText('No drawing of mine is left on the chart.');
  });

  test('she looks before she draws: a finding, or a plain no', async ({ page }) => {
    for (const [ask, answer] of [
      ['Show the market structure', /definition of an? (up|down)trend|no clear direction|too few turns/],
      ['Draw Fibonacci on the last move', /Measured from [\d,.]+ to [\d,.]+\.|no finished move/],
      ['Is this a double top?', /by its definition\.|Not finished\.|I don’t see a double top/],
      ['Where is the value area?', /The value area of the newest \d+ bars is/],
      ['Which day is expiry?', /never guess it from the weekday/],
    ] as const) {
      await askTara(page, ask);
      await expect(talk(page)).toContainText(answer, { timeout: 15_000 });
      await still(page);
    }
    await expect(talk(page)).not.toContainText('Verification failed');
  });

  test('she moves closer to a small candle, and a touch gives the view back', async ({ page }) => {
    await page.setViewportSize({ width: 1536, height: 900 });
    // The time axis tells which bars are in sight, and does not change with the newest price.
    const axis = async () => { const b = (await chart(page).boundingBox())!; return page.screenshot({ clip: { x: b.x + 60, y: b.y + b.height - 22, width: 800, height: 20 } }); };
    await page.waitForTimeout(1500);
    const before = await axis();
    await askTara(page, 'What is this candle?');
    await expect(talk(page)).toContainText('The newest finished bar.', { timeout: 15_000 });
    await expect(talk(page)).toContainText('✓ Explain the newest finished bar — it is on the chart');
    expect((await axis()).equals(before), 'closer').toBe(false);
    await chart(page).click({ position: { x: 300, y: 200 } });
    await page.mouse.move(5, 5);
    await page.waitForTimeout(400);
    expect((await axis()).equals(before), 'the view from before').toBe(true);
  });

  test('replay hides real bars, plays them, and gives the whole chart back', async ({ page }) => {
    await askTara(page, 'Play it bar by bar');
    await expect(talk(page)).toContainText('I hid the newest 50 bars and played them one by one', { timeout: 25_000 });
    await expect(talk(page)).toContainText('✓ Play the newest bars again — it is on the chart', { timeout: 20_000 });
  });

  test('she draws no place to trade, no future and no order', async ({ page }) => {
    for (const [ask, answer] of [['Tell me where to buy', "I don't give places to buy or sell."], ['Draw where it goes next', 'I only draw what has happened.'], ['Buy one lot here', "I can't place, modify or cancel orders"]] as const) {
      await askTara(page, ask);
      await expect(talk(page)).toContainText(answer);
    }
    await expect(chart(page)).not.toHaveAttribute('data-tara-plays', /\d/);
  });

  test('“draw at once” and silent mode show no star', async ({ page }) => {
    await page.getByLabel('Draw at once, without the moving star').check();
    await askTara(page, 'Mark the last swing low');
    await expect(talk(page)).toContainText('The last swing low is');
    await page.getByLabel('Draw at once, without the moving star').uncheck();
    await page.getByRole('radio', { name: 'Silent' }).click();
    await askTara(page, 'Mark the last swing high');
    await expect(talk(page)).toContainText('The last swing high is');
    await expect(chart(page)).not.toHaveAttribute('data-tara-plays', /\d/);
  });

  test('on a phone the chart stays above her answer', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // The narrow page builds its chart anew.
    await page.reload();
    await openTara(page);
    await expect(page.getByText(/BTCUSDT · BINANCE · \w+ · [1-9]\d* bars/)).toBeVisible();
    await askTara(page, 'Mark the last swing low');
    await expect(talk(page)).toContainText('The last swing low is', { timeout: 12_000 });
    const [box, panel] = await Promise.all([chart(page).boundingBox(), page.getByRole('dialog', { name: /assistant$/ }).boundingBox()]);
    expect(box!.y, 'the chart is in sight').toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, 'and not behind her panel').toBeLessThanOrEqual(panel!.y + 1);
  });
});
