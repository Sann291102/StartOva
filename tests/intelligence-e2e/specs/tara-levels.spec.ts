import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Support and resistance by Tara on the Trade page of a RUNNING isolated stack, with the
 * TEST DATA prices of `test-feed.mjs`. Every price she names is looked up in the candles
 * the feed gave to the chart, and after every request the chart itself is looked at.
 */
const FEED = process.env.E2E_BRIDGE_URL;
test.skip(process.env.E2E_FEED_STATE !== 'up' || !FEED, 'needs the TEST DATA feed');

interface Bar { open: number; high: number; low: number; close: number }
const chart = (page: Page) => page.locator('[data-chart-engine="vela"]').first();
const talk = (page: Page) => page.locator('[aria-live="polite"]').last();
const box = (page: Page) => page.getByRole('textbox', { name: 'Message Tara' });
/** Her words with the steps under them, which stand folded in the panel. */
const told = (page: Page) => talk(page).evaluate((el) => { el.querySelectorAll('details').forEach((d) => { d.open = true; }); return (el as HTMLElement).innerText; });
/** "NIFTY · NSE · 1D · 61 bars · Support, Resistance": which chart she reads, and what is on it. */
const line = (page: Page) => page.getByText('Chart Tara is reading:').locator('xpath=..');
const number = (s: string) => Number(s.replace(/,/g, ''));

/** Asks, waits for the checked answer and the end of the drawing, and gives the new words back. */
async function ask(page: Page, text: string, ...answer: RegExp[]): Promise<string> {
  // The examples of an empty talk go with the first question.
  const examples = talk(page).getByRole('list', { name: 'Examples' }), before = (await told(page)).length - ((await examples.count()) ? (await examples.innerText()).length : 0);
  await box(page).fill(text);
  await box(page).press('Enter');
  const fresh = async () => (await told(page)).slice(before).replace(/\s+/g, ' ');
  // The checked steps stand above the words, and an answer can be several bubbles: any order.
  await expect.poll(async () => { const said = await fresh(); return answer.filter((a) => !a.test(said)).map(String); }, { timeout: 30_000, message: text }).toEqual([]);
  await expect(page.getByTestId('tara-doing')).toHaveCount(0, { timeout: 15_000 });
  const said = await fresh();
  expect(said).not.toMatch(/✕|Verification failed|Something went wrong/);
  expect(said.replace(text, ''), 'she describes, she does not advise').not.toMatch(/\b(you should|buy now|sell now|target price|stop loss)\b/i);
  return said;
}

/** The left part of the chart: her window lies over the right one. */
async function picture(page: Page) {
  const area = (await chart(page).boundingBox())!;
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  return page.screenshot({ clip: { x: area.x, y: area.y, width: area.width * 0.55, height: Math.min(area.height, 700) } });
}

async function openNifty(page: Page, tag: string) {
  await registerAndVerify(page, newPerson(tag));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 390, maxTrades: 20, maxLoss: 500_000 } })).status()).toBe(200);
  await page.goto('/trade?symbol=NIFTY');
  await expect(chart(page).locator('canvas').first()).toBeVisible({ timeout: 60_000 });
  await page.locator('header').getByRole('button', { name: 'Ask Tara' }).click();
  await expect(box(page)).toBeVisible();
  await expect(line(page)).toContainText(/NIFTY · \w+ · \w+ · [1-9]\d* bars/);
}

/** The candles of the chart, for the candle time it is on now. */
async function barsOf(page: Page): Promise<Bar[]> {
  const tf = /NIFTY · \w+ · (\w+) ·/.exec(await line(page).innerText())![1]!;
  return ((await (await page.request.get(`${FEED}/candles?symbol=NIFTY&interval=${tf.toLowerCase()}`)).json()) as { candles: Bar[] }).candles;
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.011;
const ZONE = /([\d,.]+\d) to ([\d,.]+\d)/g;
const zones = (said: string) => Array.from(said.matchAll(ZONE)).map(([, bottom, top]) => ({ bottom: number(bottom!), top: number(top!) }));

test('the ten requests: each side on its own, explained, removed, and measured again', async ({ page }) => {
  await openNifty(page, 'levels');
  const empty = await picture(page), bars = await barsOf(page);

  // 1. Support alone.
  const support = await ask(page, 'Draw support.', /Support: /, /✓ Mark support — support is on the chart/);
  expect(support).not.toMatch(/Resistance:/);
  await expect(line(page)).toContainText('Support');
  await expect(line(page)).not.toContainText('Resistance');
  for (const z of zones(support.split('was closed')[0]!)) expect(bars.some((b) => near(b.low, z.bottom)), `${z.bottom} is a low of this chart`).toBe(true);
  const withSupport = await picture(page);
  expect(withSupport.equals(empty), 'support is on the picture').toBe(false);

  // 2. Resistance, and support stays.
  const resistance = await ask(page, 'Draw resistance.', /Resistance: /, /✓ Mark resistance — resistance is on the chart/);
  await expect(line(page)).toContainText('Resistance, Support');
  for (const z of zones(resistance.split('was closed')[0]!)) expect(bars.some((b) => near(b.high, z.top)), `${z.top} is a high of this chart`).toBe(true);
  const withBoth = await picture(page);
  expect(withBoth.equals(withSupport), 'resistance is on the picture').toBe(false);

  // 3. Both. Nothing in the lows of one is in the highs of the other.
  const both = await ask(page, 'Draw support and resistance.', /Resistance: .*Support: /, /resistance and support are on the chart/);
  const [r, s] = [zones(/Resistance: (.*?)\. Support:/.exec(both)![1]!), zones(/Support: (.*?\))\./.exec(both)![1]!)];
  expect(Math.min(...r.map((z) => z.bottom))).toBeGreaterThan(Math.max(...s.map((z) => z.top)));
  expect(both).toContain('Nobody knows if it turns there again.');

  // 4. Swings.
  const swings = await ask(page, 'Identify all important swing highs and swing lows.', /\d+ swing highs?, the highest .*\d+ swing lows?, the lowest /, /✓ Mark the important swing highs and lows/);
  const [, high] = /the highest ([\d,.]+\d)/.exec(swings)!, [, low] = /the lowest ([\d,.]+\d)/.exec(swings)!;
  expect(bars.some((b) => near(b.high, number(high!)))).toBe(true);
  expect(bars.some((b) => near(b.low, number(low!)))).toBe(true);

  // 5 and 6. The major zones of one side.
  await ask(page, 'Show major resistance zones.', /Resistance: /, /✓ Mark resistance/);
  await ask(page, 'Show major support zones.', /Support: /, /✓ Mark support/);

  // 7. Why. With real highs, the last close, and what would end it.
  const why = await ask(page, 'Explain why this level is resistance.', /Resistance [\d,.]+ to [\d,.]+\. .*A close above [\d,.]+ would end it\./, /✓ Explain resistance/);
  for (const [, p] of why.matchAll(/([\d,.]+\d) on \d+ \w+/g)) expect(bars.some((b) => near(b.high, number(p!))), `${p} is a high of this chart`).toBe(true);
  expect(why).not.toMatch(/Support [\d,.]+ to/);

  // 8. Only resistance goes.
  const before8 = await picture(page);
  await ask(page, 'Remove all resistance drawings.', /Resistance is off the chart\. Support stays\./, /✓ Remove resistance — resistance is off the chart/);
  await expect(line(page)).not.toContainText('Resistance');
  await expect(line(page)).toContainText('Support');
  expect((await picture(page)).equals(before8)).toBe(false);

  // 9. Another candle time: the chart moves, and what was there (support) is measured on the new bars.
  await ask(page, 'Switch to 15-minute timeframe and recalculate.', /Support: /, /✓ Switch the chart to 15m — Chart is on 15m/, /✓ Measure the levels again/);
  await expect(line(page)).toContainText('· 15m ·');
  await expect(line(page)).toContainText('Support');
  await expect(line(page)).not.toContainText('Resistance');

  // 10. The story of the chart, with what is on it.
  const story = await ask(page, 'Explain the current chart.', /On the part you see, resistance is .* and support is .*\. On the chart now: /, /✓ Explain this chart/);
  expect(story).toMatch(/On the chart now: .*Support/);
  await expect(page).toHaveURL(/symbol=NIFTY/);
});

test('levels follow the chart when the person changes the candle time or the stock by hand', async ({ page }) => {
  await openNifty(page, 'follow');
  await ask(page, 'Draw support and resistance.', /resistance and support are on the chart/);
  await ask(page, 'change to 5-minute chart', /Chart is on 5m/, /The chart is NIFTY on 5m now, so I measured again\. Resistance: .*Support: /);
  await expect(line(page)).toContainText('Resistance, Support');
  await ask(page, 'open BANKNIFTY chart', /The chart is BANKNIFTY on 5m now, so I measured again\. Resistance: /);
  await expect(line(page)).toContainText(/BANKNIFTY .*Resistance, Support/);
  // Removed stays removed.
  await ask(page, 'clear the levels', /Support and resistance is off the chart|off the chart/);
  await ask(page, 'change to 15-minute chart', /Chart is on 15m/);
  await page.waitForTimeout(3_500);
  await expect(line(page)).toContainText('nothing applied');
});

test('the rest of her hands: indicators, other drawings, undo, modes, pages, and what she refuses', async ({ page }) => {
  await openNifty(page, 'hands');
  await ask(page, 'add RSI and draw resistance', /RSI 14 /, /✓ Add RSI/, /✓ Mark resistance/);
  await ask(page, 'what is drawn on this chart', /On the chart now: Resistance, .*RSI/);
  await ask(page, 'Show the market structure', /✓ Show the market structure/);
  await ask(page, 'remove the market structure', /Market structure: gone\. Everything else stays\./, /it is off the chart/);
  await expect(line(page)).toContainText('Resistance');
  await ask(page, 'undo that', /I took back the last drawing/);
  await expect(line(page)).toContainText('Market structure');
  await ask(page, 'remove all indicators', /Taken off: .*RSI/, /no indicator is on the chart/);
  await ask(page, 'undo that', /Back on the chart: .*RSI/);
  await ask(page, 'what is drawn on this chart', /On the chart now: .*RSI/);
  await ask(page, 'clear the chart', /My drawings are gone\./, /my drawings are gone/);
  await expect(line(page)).toContainText('nothing applied');

  // Two requests at once: the second takes back the first, and nobody is told that something failed.
  for (const text of ['draw resistance', 'remove resistance']) { await box(page).fill(text); await box(page).press('Enter'); await page.waitForTimeout(150); }
  await page.waitForTimeout(1_500);
  await expect(talk(page)).not.toContainText('Verification failed');
  await expect(line(page)).toContainText('nothing applied');

  for (const [text, no] of [['buy at support', "I can't place, modify or cancel orders"], ['draw support and a stop loss', "I don't give places to buy or sell."], ['should I buy at resistance', "I don't give trade calls"], ['draw where it goes next', 'I only draw what has happened.']] as const) {
    await ask(page, text, new RegExp(no.replace(/[.']/g, '.')));
    await expect(line(page), text).toContainText('nothing applied');
  }

  await ask(page, 'switch to teaching mode', /Teaching mode\./);
  await ask(page, 'draw support', /Support: /, /💡 .*Strong: price turned there three times or more/);
  await ask(page, 'silent mode', /Silent mode\./);
  // Checked a moment later, that answer loses its own steps too. The next one is measured after it.
  await expect(talk(page)).not.toContainText('Switch to Silent mode');
  expect(await ask(page, 'draw resistance', /Resistance: .*Nobody knows if it turns there again\./)).not.toMatch(/💡/);

  await box(page).fill('open the portfolio');
  await box(page).press('Enter');
  await expect(page).toHaveURL(/\/portfolio/);
  await box(page).fill('draw support');
  await box(page).press('Enter');
  await expect(page, 'without a chart she opens one').toHaveURL(/\/trade/);
});

test('several drawings in one sentence, and the names in the plural', async ({ page }) => {
  await openNifty(page, 'several');
  await ask(page, 'Draw supply and demand zones', /✓ Mark the supply zone/, /✓ Mark the demand zone/);
  await expect(line(page)).toContainText('Demand zone, Supply zone');
  await ask(page, 'Remove the supply and demand zones', /Supply zone: gone\./, /Demand zone: gone\./);
  await expect(line(page)).toContainText('nothing applied');
  await ask(page, 'Draw trend lines and support and resistance', /✓ Draw the trend line/, /resistance and support are on the chart/);
  await expect(line(page)).toContainText('Resistance, Support');
  await ask(page, 'Show failed breakouts', /✓ Check if the breakout held/);
  await ask(page, 'Show retests', /✓ Find the break and its retest/);
  await ask(page, 'Draw liquidity zones', /✓ Mark where liquidity may rest/);
  await ask(page, 'Draw the consolidation', /✓ Check if price moves sideways/);
});
