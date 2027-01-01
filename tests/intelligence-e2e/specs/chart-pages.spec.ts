import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Replay, several charts and the chart tools on a RUNNING isolated stack. The candles come from the test feed (TEST DATA).
 */
const PICTURES = process.env.E2E_PICTURES;
const picture = async (page: Page, name: string) => { if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}.png`, fullPage: true }); };
const auth = async (page: Page) => ({ headers: { Authorization: `Bearer ${await accessToken(page)}` } });
/** A person with trading rules: on a trading day after the open their window would stand in front of the chart. */
async function trader(page: Page, tag: string) {
  await registerAndVerify(page, newPerson(tag));
  const saved = await page.request.put(`${API}/discipline/rules`, { ...(await auth(page)), data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } });
  expect(saved.status(), await saved.text()).toBeLessThan(300);
}
/** Two places on the chart, clicked as a person does. */
async function drawLine(page: Page, chart: ReturnType<Page['locator']>, [x1, y1]: [number, number], [x2, y2]: [number, number]) {
  const box = (await chart.boundingBox())!;
  for (const [x, y] of [[x1, y1], [x2, y2]]) { await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 4 }); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(350); }
}

test('a past market is uncovered candle by candle, and the notes stay with the account', async ({ page }) => {
  test.setTimeout(150_000);
  await trader(page, 'replay');
  const before = await (await page.request.get(`${API}/auth/preferences`, await auth(page))).json() as Record<string, unknown>;
  expect(before.replay).toBeUndefined();
  const orders: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/orders/.test(r.url())) orders.push(r.url()); });

  await page.goto('/trade?symbol=TESTONE');
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Replay, / })).toBeVisible();
  const count = page.getByTestId('replay-count');
  const shown = async () => Number(/^(\d+) of/.exec(await count.innerText())?.[1]);
  const bar = page.getByRole('group', { name: 'Replay' });
  await expect(bar.getByRole('button', { name: 'Play' })).toBeEnabled({ timeout: 30_000 });
  const first = await shown();
  const total = Number(/of (\d+) candles/.exec(await count.innerText())![1]);
  expect(first).toBeLessThan(total);
  await bar.getByRole('button', { name: 'Next 1' }).click();
  await expect.poll(shown).toBe(first + 1);
  await bar.getByRole('button', { name: 'Back 1' }).click();
  await expect.poll(shown).toBe(first);
  await picture(page, 'replay');
  await bar.getByRole('group', { name: 'Speed' }).getByText('4×').click();
  await bar.getByRole('button', { name: 'Play' }).click();
  await expect.poll(shown).toBeGreaterThan(first + 2);
  await bar.getByRole('button', { name: 'Pause' }).click();
  const paused = await shown();
  await page.waitForTimeout(900);
  expect(await shown()).toBe(paused);
  await bar.getByRole('slider').fill(String(total));
  await expect(count).toContainText(`All ${total} candles shown`);
  await expect(bar.getByRole('button', { name: 'Play' })).toBeDisabled();
  await bar.getByRole('button', { name: 'Start again' }).click();
  await expect.poll(shown).toBe(first);
  // The last hidden candle ends the replay by itself.
  await bar.getByRole('slider').fill(String(total - 1));
  await expect.poll(shown).toBe(total - 1);
  await bar.getByRole('button', { name: 'Next 1' }).click();
  await expect(count).toContainText(`All ${total} candles shown`);
  await bar.getByRole('button', { name: 'Back 1' }).click();
  await expect.poll(shown).toBe(total - 1);

  await page.getByLabel('Your notes').fill('I expected a fall, and it rose.');
  await page.getByRole('button', { name: 'Save my notes' }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Your notes')).toHaveValue('I expected a fall, and it rose.');
  await page.getByRole('button', { name: 'Back to chart' }).click();
  await expect(page.getByTestId('trade-chart')).toBeVisible();
  expect(orders).toEqual([]);
});

test('several charts stand side by side, move together and come back after a reload', async ({ page }) => {
  test.setTimeout(150_000);
  await trader(page, 'several');
  await page.goto('/trade?open=several');
  const all = page.getByTestId('several-charts');
  await expect(all.getByRole('heading', { level: 1, name: 'Four charts' })).toBeVisible();
  const chart = (n: number) => all.getByRole('region', { name: new RegExp(`^Chart ${n},`) });
  await chart(2).getByRole('button', { name: 'Change chart 2' }).click();
  const ask = page.getByRole('dialog');
  await ask.getByLabel('Stock or index').fill('NOSUCHNAME');
  await ask.getByRole('button', { name: 'Show it' }).click();
  await expect(ask.getByText('StartOva has no price for this name.', { exact: false })).toBeVisible();
  await ask.getByLabel('Stock or index').fill('TESTONE');
  await ask.getByRole('button', { name: 'Show it' }).click();
  await expect(chart(2).getByRole('heading')).toHaveText('TESTONE');
  await expect(chart(1).getByRole('heading')).toHaveText('NIFTY 50');
  // The first choice of StartOva are real names, which the test feed does not know.
  for (const [n, name] of [[3, 'TESTTWO'], [4, 'BANKNIFTY']] as const) {
    await chart(n).getByRole('button', { name: `Change chart ${n}` }).click();
    await ask.getByLabel('Stock or index').fill(name);
    await ask.getByRole('button', { name: 'Show it' }).click();
  }
  await expect(all.locator('[data-chart-engine="vela"]')).toHaveCount(4, { timeout: 30_000 });
  await page.waitForTimeout(1_500);
  const box = (await chart(1).locator('[data-chart-engine="vela"]').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4, { steps: 5 });
  await page.waitForTimeout(300);
  await picture(page, 'several');

  // One time for all; with "Time" off only the chosen chart changes.
  const times = all.getByRole('group', { name: /^Time of one candle/ });
  await times.getByText('15m', { exact: true }).click();
  for (const n of [1, 2, 3, 4]) await expect(chart(n).locator('header')).toContainText('15m');
  await all.getByLabel('Time', { exact: true }).uncheck();
  await chart(3).locator('header h2').click();
  await times.getByText('1D', { exact: true }).click();
  await expect(chart(3).locator('header')).toContainText('1D');
  await expect(chart(1).locator('header')).toContainText('15m');
  await all.getByRole('group', { name: 'How many charts' }).getByText('2', { exact: true }).click();
  await expect(all.getByRole('heading', { level: 1, name: 'Two charts' })).toBeVisible();
  await page.waitForTimeout(500);
  await page.reload();
  await expect(all.getByRole('heading', { level: 1, name: 'Two charts' })).toBeVisible();
  await expect(chart(2).getByRole('heading')).toHaveText('TESTONE');
  await expect(page.getByText(/on paper/)).toHaveCount(0);
});

test('compare, styles, volume over a range, and an alert on the line somebody drew', async ({ page }) => {
  test.setTimeout(180_000);
  await trader(page, 'tools');
  await page.goto('/trade?symbol=TESTONE');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Stock or index').fill('NIFTY');
  await page.getByRole('dialog').getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByText('The scale is in percent', { exact: false })).toBeVisible();
  expect(page.url()).toContain('compare=NIFTY');
  await page.waitForTimeout(1_000);
  await picture(page, 'compare');

  await page.getByRole('button', { name: 'Chart tools', exact: true }).click();
  await page.getByRole('button', { name: 'Styles, events, alert on a line' }).click();
  const tools = page.getByTestId('chart-tools');
  await expect(tools.getByRole('heading', { level: 1, name: 'Chart tools' })).toBeVisible();
  await expect(tools.getByRole('region', { name: 'Compare two' }).getByText('NIFTY 50, line')).toBeVisible({ timeout: 30_000 });
  await expect(tools.getByTestId('chart-events')).toHaveText(/known|No event/);
  const range = tools.getByRole('region', { name: 'Volume over a range' });
  await page.waitForTimeout(800);
  await picture(page, 'tools-top');
  await range.getByLabel('to', { exact: true }).fill(await range.getByLabel('From').inputValue());
  await expect(range.getByRole('alert')).toHaveText('The first date must be before the second.');

  // A line from the lower left to below the newest price: the price stands above it.
  const card = tools.getByRole('region', { name: 'An alert on your own line' });
  await card.scrollIntoViewIfNeeded();
  await card.getByRole('button', { name: 'Draw a line' }).click();
  await drawLine(page, card.locator('[data-chart-engine="vela"]'), [0.3, 0.8], [0.6, 0.82]);
  await expect(card.getByText(/Your line stands at/)).toBeVisible();
  await card.getByLabel('Tell me when').selectOption('LINE_ABOVE');
  const list = async () => (await (await page.request.get(`${API}/alerts`, await auth(page))).json()) as { used: number; alerts: Array<{ kind: string; symbol: string; value: number; lineNow: number }> };
  const above = page.waitForResponse((r) => /\/alerts$/.test(r.url()) && r.request().method() === 'POST');
  await card.getByRole('button', { name: 'Set alert' }).click();
  const answer = await above;
  if (answer.status() === 400) {
    // The price is past the line already, so only the other side is possible.
    await expect(card.getByRole('alert')).toContainText('is there already');
    await card.getByLabel('Tell me when').selectOption('LINE_BELOW');
    await card.getByRole('button', { name: 'Set alert' }).click();
  }
  await expect(card.getByText('The alert is on.', { exact: false })).toBeVisible();
  const kept = await list();
  expect(kept.used).toBe(1);
  expect(kept.alerts[0]).toMatchObject({ symbol: 'TESTONE', kind: expect.stringMatching(/^LINE_/) });
  const said = Number((await card.getByText(/Your line stands at/).innerText()).match(/at ([\d,.]+\d) now/)![1]!.replace(/,/g, ''));
  expect(kept.alerts[0]!.lineNow).toBeCloseTo(said, 1);
  await picture(page, 'tools');

  await tools.getByRole('group', { name: 'Chart style' }).getByRole('button', { name: 'Heikin Ashi' }).click();
  await expect(tools.getByRole('region', { name: 'Compare two' })).toContainText('heikin ashi');

  // The drawn line is on the chart of Trade too, where it gets a name; undo and redo outlive a reload.
  await tools.getByRole('button', { name: 'Back to chart' }).click();
  const menu = page.getByRole('button', { name: 'Chart tools', exact: true });
  await menu.click();
  await page.getByRole('button', { name: 'My drawings' }).click();
  const mine = page.getByRole('dialog', { name: /My drawings/ });
  await expect(mine.getByText('Trend Line')).toBeVisible();
  await mine.getByRole('checkbox').check();
  await mine.getByLabel('Name of the chosen drawing').fill('My floor');
  await mine.getByRole('button', { name: 'Name it' }).click();
  await expect(mine.getByText('My floor')).toBeVisible();
  await mine.getByRole('button', { name: 'Lock My floor' }).click();
  await expect(mine.getByText(/locked/)).toBeVisible();
  await mine.getByRole('button', { name: 'Unlock My floor' }).click();
  await mine.getByRole('button', { name: 'Delete My floor' }).click();
  await expect(mine.getByText('Nothing is drawn on this chart yet.')).toBeVisible();
  await mine.getByRole('button', { name: 'Close' }).last().click();
  await menu.click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save picture' }).click();
  const saved = await file;
  expect(saved.suggestedFilename()).toBe('TESTONE-1D.png');
  if (PICTURES) await saved.saveAs(`${PICTURES}/saved-picture.png`);
  await page.reload();
  await menu.click();
  await page.getByRole('button', { name: 'My drawings' }).click();
  await expect(mine.getByRole('listitem')).toHaveCount(1);
  await mine.getByRole('button', { name: 'Close' }).last().click();

  // The alert is listed with its line; its price cannot be typed, its side can.
  await page.goto('/notifications?view=alerts');
  await expect(page.getByRole('table', { name: 'My alerts' })).toContainText(/Price goes (above|below) my line, now /);
  await page.getByRole('button', { name: 'Edit the alert on TESTONE' }).click();
  await expect(page.getByText('The line you drew stands at', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('table', { name: 'My alerts' })).toContainText('Paused');
});

test('on a phone the three pages fit the width', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await registerAndVerify(page, newPerson('chartphone'));
  for (const open of ['replay', 'several', 'tools']) {
    await page.goto(`/trade?symbol=TESTONE&open=${open}`);
    await expect(page.locator('[data-chart-engine="vela"]').first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), open).toBeLessThanOrEqual(390);
    await picture(page, `phone-${open}`);
  }
});

test('the last candle moves with the price, without asking for the candles again', async ({ page, request }) => {
  const feed = process.env.E2E_BRIDGE_URL || 'http://localhost:4640';
  const move = (ltp?: number) => request.get(`${feed}/test/price?symbol=TESTTWO${ltp ? `&ltp=${ltp}` : ''}`);
  await move();
  await trader(page, 'moving');
  await page.goto('/trade?symbol=TESTTWO');
  // The price at the edge is painted; the RSI in the legend is text and is worked out with the last candle.
  const chart = page.getByTestId('trade-chart').locator('[data-chart-engine="vela"]');
  const strength = async () => /RSI\D*?([\d.]+)\D*$/.exec((await chart.innerText()).replace(/\s+/g, ' '))?.[1] ?? '';
  await page.getByRole('group', { name: 'Indicators' }).getByRole('button', { name: 'RSI' }).click();
  for (const time of ['15m', '1D']) {
    await page.getByRole('group', { name: 'Time of one candle' }).getByText(time, { exact: true }).click();
    await expect(chart).toHaveAttribute('aria-label', `TESTTWO, ${time} candles`);
    await expect.poll(strength, { timeout: 40_000 }).not.toBe('');
    await page.waitForTimeout(2_500);
    const before = await strength();
    const asked: string[] = [];
    const note = (r: { url(): string }) => { if (/\/candles\?/.test(r.url()) && r.url().includes('TESTTWO')) asked.push(r.url()); };
    page.on('request', note);
    await move(254.65);
    await expect.poll(async () => Number(await strength()), { message: `${time}: the chart follows a higher price`, timeout: 8_000 }).toBeGreaterThan(Number(before));
    await move(250.85);
    await expect.poll(async () => Number(await strength()), { message: `${time}: and a lower one`, timeout: 8_000 }).toBeLessThan(Number(before));
    await move();
    await expect.poll(strength, { timeout: 8_000 }).toBe(before);
    page.off('request', note);
    expect(asked).toEqual([]);
  }
});
