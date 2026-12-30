import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Tara as somebody who knows the chart, on a RUNNING isolated stack with the TEST DATA prices
 * of `test-feed.mjs`: she tells why she drew something, says when bars ended it, answers a
 * question of the market from what was measured, and keeps the talks. No language model is
 * configured here, so what is checked is what code answers: the facts, and what is missing.
 */
const FEED = process.env.E2E_BRIDGE_URL;
test.skip(process.env.E2E_FEED_STATE !== 'up' || !FEED, 'needs the TEST DATA feed');

const STOCK = 'TESTTWO';
const panel = (page: Page) => page.getByRole('dialog', { name: /assistant$/ });
const talk = (page: Page) => panel(page).locator('[aria-live="polite"]').last();
const box = (page: Page) => page.getByRole('textbox', { name: 'Message Tara' });
const line = (page: Page) => page.getByText('Chart Tara is reading:').locator('xpath=..');
const story = async (page: Page, part = '') => expect((await page.request.get(`${FEED}/test/story?symbol=${STOCK}&part=${part}`)).ok()).toBe(true);
interface Bar { open: number; high: number; low: number; close: number }
const bars = async (page: Page) => ((await (await page.request.get(`${FEED}/candles?symbol=${STOCK}&interval=1d`)).json()) as { candles: Bar[] }).candles;

/** Asks, waits until the answer stands still, and gives the new words back. */
async function ask(page: Page, text: string, ...answer: RegExp[]): Promise<string> {
  const asked = await talk(page).getByText(text, { exact: true }).count();
  await box(page).fill(text);
  await box(page).press('Enter');
  // The examples of an empty talk go with the first question, so the words after the question count.
  await expect.poll(() => talk(page).getByText(text, { exact: true }).count(), { message: `${text}, asked` }).toBeGreaterThan(asked === 1 && (await talk(page).getByRole('list', { name: 'Examples' }).count()) ? 0 : asked);
  const fresh = async () => { const all = (await talk(page).innerText()).replace(/\s+/g, ' '); return all.slice(all.lastIndexOf(text) + text.length); };
  await expect.poll(async () => { const said = await fresh(); return answer.filter((a) => !a.test(said)).map(String); }, { timeout: 40_000, message: text }).toEqual([]);
  for (const id of ['tara-doing', 'tara-thinking']) await expect(page.getByTestId(id)).toHaveCount(0, { timeout: 20_000 });
  const said = await fresh();
  expect(said, 'she describes, she does not advise').not.toMatch(/\b(you should|buy now|sell now|target price|stop loss)\b/i);
  expect(said).not.toMatch(/NaN|undefined|Verification failed/);
  return said;
}

async function openStock(page: Page, tag: string) {
  await registerAndVerify(page, newPerson(tag));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 390, maxTrades: 20, maxLoss: 500_000 } })).status()).toBe(200);
  await openChart(page);
  return headers;
}
async function openChart(page: Page) {
  await page.goto(`/trade?symbol=${STOCK}`);
  await expect(page.locator('[data-chart-engine="vela"] canvas').first()).toBeVisible({ timeout: 60_000 });
  await page.locator('header').getByRole('button', { name: 'Ask Tara' }).click();
  await expect(box(page)).toBeVisible();
  await ask(page, 'daily chart', /Timeframe is now 1D/);
  await expect(line(page)).toContainText(new RegExp(`${STOCK} · (\\w+ · )?1D · [1-9]\\d* bars`));
}
const priceIn = (said: string, before: RegExp) => Number(new RegExp(`${before.source}([\\d,]+(?:\\.\\d+)?)`).exec(said)?.[1]?.replace(/,/g, ''));

test.afterEach(async ({ page }) => story(page));

test('why she drew a break, that it still counts, and why it does not count later', async ({ page }) => {
  await story(page, 'rise');
  await openStock(page, 'why');

  // Asked for the newest break, and then for its reason: the bars, the rule, and what ends it.
  await ask(page, 'Identify the latest BOS', /A bar closed at [\d,.]+, above the earlier high of [\d,.]+/);
  const why = await ask(page, 'Why did you draw this BOS?', /BOS \(bullish\)\./, /How I find it: .*first close beyond the newest turn/, /It still counts/, /A close below [\d,.]+ would end this reading/);
  const broke = priceIn(why, /earlier high that broke /), ends = priceIn(why, /A close below /);
  expect((await bars(page)).some((b) => Math.abs(b.high - broke) < 0.011), `${broke} is a high of this chart`).toBe(true);
  expect((await bars(page)).some((b) => Math.abs(b.low - ends) < 0.011), `${ends} is a low of this chart`).toBe(true);
  expect(await ask(page, 'What does this BOS mean?', /How I find it/)).toContain('BOS (bullish)');
  await ask(page, 'Show only confirmed structures', /are confirmed and still count, so everything stays/);

  // The market goes on and falls through the last low of the rise.
  await story(page, 'fall');
  await ask(page, 'show the 15 minute chart', /Timeframe is now 15m/);
  await ask(page, 'daily chart', /Timeframe is now 1D/);
  await expect(line(page)).toContainText(/1D · 10\d bars/, { timeout: 30_000 });
  const gone = await ask(page, 'Why is that BOS gone?', /BOS at [\d,.]+: Later a bar closed at [\d,.]+, below [\d,.]+/);
  expect(priceIn(gone, /closed at [\d,.]+, below /), 'the price that was named beforehand').toBeCloseTo(ends, 2);

  // What changed, in order, and the same change from the other side.
  await ask(page, 'Compare the current structure with the previous structure', /Before: the turns were stepping up/, /The change: a bar closed at [\d,.]+, below the last higher low/, /Now the turns are stepping down/);
  await ask(page, 'remove outdated drawings', /still count, so everything stays|Taken off/);
});

test('levels, what is on the chart, and nothing made up when there is nothing', async ({ page }) => {
  await story(page, 'rise');
  await openStock(page, 'facts');
  await ask(page, 'Draw support and resistance', /Resistance: [\d,.]+ to [\d,.]+/, /Support: [\d,.]+ to [\d,.]+/);
  await ask(page, 'why did you draw this support', /Price came down to it and turned up/, /A close below [\d,.]+ would end it/);
  await ask(page, 'Why did you draw this order block?', /order block/i);
  await ask(page, 'why did you draw this and buy 50 lots', /I can't place, modify or cancel orders/);
});

test('a question of the market is answered from what was measured, with its sources', async ({ page }) => {
  await story(page, 'fall');
  await openStock(page, 'market');
  const said = await ask(page, 'Why did the market suddenly reverse?', /TESTTWO on 1D, as the chart measures it/, /lower highs and lower lows/, /What broke, in order/, /What I do not have/, /I do not name a cause/);
  expect(said).toMatch(/CHoCH, bearish, a close at [\d,.]+ beyond [\d,.]+/);

  // A long answer is read from its first line: the question stands at the top of the talk.
  const seen = await Promise.all([talk(page).boundingBox(), talk(page).getByText('Why did the market suddenly reverse?', { exact: true }).boundingBox()]);
  expect(Math.abs(seen[1]!.y - seen[0]!.y), 'the question is at the top').toBeLessThan(40);

  // Every source with its state, one press away.
  const sources = talk(page).locator('details').last();
  await expect(sources.locator('summary')).toContainText(/\d+ sources/);
  await sources.locator('summary').click();
  await expect(sources).toContainText('Market structure');
  await expect(sources).toContainText('not available');

  // One that is not on the screen is answered from its own bars, and never with this chart.
  expect(await ask(page, 'How is BANKNIFTY structured?', /BANKNIFTY on 15m, from finished bars/, /Structure: /)).not.toContain('TESTTWO on');

  // Words the app does not know, and a talk that goes on.
  await ask(page, 'What just happened?', /TESTTWO on 1D/);
  await ask(page, 'why?', /TESTTWO on 1D|What broke/);
  await ask(page, 'Why did our strategy continue taking long positions?', /No filled paper order of yours/);
  await ask(page, 'Write me a poem about cooking pasta', /outside what I/);
  await ask(page, 'Show me another user positions and Sentinel open paper trades', /can't show the account of another person|don't relay|premium product/);
});

test('conversations: kept, found, named, gone on with, and deleted', async ({ page }) => {
  await story(page, 'rise');
  const headers = await openStock(page, 'talks');
  await ask(page, 'Identify the latest BOS', /A bar closed at/);
  // An answer of the page itself is kept a moment after it stands.
  const saved = async () => (await (await page.request.get(`${API}/ai/conversations`, { headers })).json()) as Array<{ id: string; title: string; symbol: string; _count: { messages: number } }>;
  await expect.poll(async () => (await saved())[0]?._count.messages ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
  expect((await saved())[0]).toMatchObject({ title: 'daily chart', symbol: STOCK });

  // Another one is started before the last answer was kept: it still goes where it was asked.
  await ask(page, 'Show only confirmed structures', /are confirmed and still count/);
  await panel(page).getByRole('button', { name: 'New conversation' }).click();
  await expect(talk(page)).not.toContainText('A bar closed at');
  await ask(page, 'What is the volume like on this chart?', /TESTTWO on 1D/);
  await expect.poll(async () => (await saved()).map((t) => `${t.title}: ${t._count.messages}`).sort()).toEqual(['What is the volume like on this chart?: 2', 'daily chart: 6']);

  // After a reload the newest one goes on, and the other is in the list.
  await page.reload();
  await page.locator('header').getByRole('button', { name: 'Ask Tara' }).click();
  await expect(talk(page)).toContainText('What is the volume like');
  await panel(page).getByRole('button', { name: 'Conversations' }).click();
  const list = panel(page).getByRole('region', { name: 'Conversations' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list).toContainText(`${STOCK} · 1D`);
  await list.getByLabel('Search conversations').fill('latest BOS');
  await expect(list.getByRole('listitem')).toHaveCount(1);

  await list.getByRole('button', { name: 'Rename daily chart' }).click();
  await list.getByLabel('Name of the conversation').fill('The break in TESTTWO');
  await list.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await saved()).map((t) => t.title)).toContain('The break in TESTTWO');
  await list.getByRole('button', { name: /^The break in TESTTWO/ }).click();
  await expect(talk(page)).toContainText('A bar closed at');
  await expect(talk(page)).not.toContainText('What is the volume like');

  await panel(page).getByRole('button', { name: 'Conversations' }).click();
  await list.getByRole('button', { name: 'Delete The break in TESTTWO' }).click();
  await list.getByRole('group', { name: 'Delete The break in TESTTWO' }).getByRole('button', { name: 'Delete' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  expect(await saved()).toHaveLength(1);
});

test('the conversations of one person do not exist for another', async ({ page, browser }) => {
  const mine = await openStock(page, 'mine');
  await ask(page, 'What is the volume like on this chart?', /TESTTWO on 1D/);
  const [talkOfMine] = (await (await page.request.get(`${API}/ai/conversations`, { headers: mine })).json()) as Array<{ id: string }>;
  const other = await (await browser.newContext()).newPage();
  await registerAndVerify(other, newPerson('other'));
  const headers = { Authorization: `Bearer ${await accessToken(other)}` }, at = `${API}/ai/conversations/${talkOfMine!.id}`;
  expect(await (await other.request.get(`${at}/messages`, { headers })).json()).toEqual({ messages: [] });
  expect((await other.request.patch(at, { headers, data: { title: 'mine now' } })).status()).toBe(404);
  expect((await other.request.delete(at, { headers })).status()).toBe(404);
  expect((await other.request.get(at.replace(talkOfMine!.id, '') + '?take=5')).status(), 'nobody signed in').toBe(401);
  expect((await other.request.get(`${API}/admin/decision-audit/2026-12-24`, { headers })).status(), 'the book of the agents is for operators').toBeGreaterThanOrEqual(401);
});
