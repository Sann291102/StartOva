import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, registerAndVerify } from './helpers';

/**
 * "In motion": the six moving pictures of Intelligence, on a RUNNING isolated stack with the TEST
 * DATA prices of `test-feed.mjs`. The pictures need a session of candles for every stock:
 *
 *   node test-feed.mjs 4640 many            (inside a day, after 09:20 IST)
 *   TEST_DAY=<a trading day> node test-feed.mjs 4640 many closed   (a finished day, at any time)
 *
 * and WORKSTATION_STRUCTURE_SCAN=on. With the small feed there are no such candles; then the page
 * has to say so, and the parts that need them are skipped.
 */
type Exit = [number, 1 | -1 | 0, number | null];
interface Stock { symbol: string; sector: string | null; previousClose: number; closes: (number | null)[]; opening: Record<'m30' | 'm15', { exits?: Exit[]; missing?: number }>; before: { exits?: Exit[]; unavailable?: string } }
interface Answer {
  status: string; asOf: number | null; stocks: Stock[]; left: { symbol: string; reason: string }[];
  money: { crore: number; sectors: { name: string; crore: number; parts: number[]; stocks: { symbol: string }[] }[] };
  tide: { counts: [number, number, number][]; nifty: (number | null)[] | null };
  busy: { sessions: number | null; stocks: { symbol: string; ratio: number }[] };
}
const PARTS = [['money', 'Money today'], ['clock', 'Breakout clock'], ['opening', 'Opening range'], ['now', 'Moving now'], ['tide', 'Tide'], ['calm', 'Calm and restless']] as const;
const clockOf = (closed: number) => { const m = 555 + closed * 5; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
/** Where a stock stands after `closed` candles, worked out here from the answer of the server. */
const standing = (exits: Exit[], closed: number) => { const last = exits.filter((e) => e[0] < closed).pop(); return !last ? 'in' : last[1] === 1 ? 'up' : last[1] === -1 ? 'down' : 'back'; };
const tally = (list: Exit[][], closed: number) => { const n = { up: 0, down: 0, back: 0, in: 0 }; for (const e of list) n[standing(e, closed)] += 1; return n; };

const motion = (page: Page) => page.getByTestId('intel-motion');
const pictures = (page: Page) => page.getByRole('navigation', { name: 'Moving pictures' });
const setTime = async (page: Page, k: number) => { await page.getByTestId('motion-time').fill(String(k)); await expect(page.getByTestId('motion-clock')).toHaveText(clockOf(k)); };

async function enter(page: Page, tag: string, access = true) {
  await registerAndVerify(page, newPerson(tag));
  const token = await accessToken(page);
  const headers = { Authorization: `Bearer ${token}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 390, maxTrades: 20, maxLoss: 500_000 } })).status()).toBe(200);
  if (access) await grantIntelligence(page.request, token);
  const read = async () => (await (await page.request.get(`${API}/workstation/motion`, { headers })).json()) as Answer;
  return { headers, read };
}
/** Opens a picture and waits until the page stands on the same candle as the answer it is compared with. */
async function open(page: Page, part: string, read: () => Promise<Answer>): Promise<Answer> {
  await page.goto(`/intelligence?view=motion&part=${part}`);
  let answer!: Answer;
  await expect(async () => {
    answer = await read();
    await expect(motion(page)).toHaveAttribute('data-as-of', String(answer.asOf), { timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  return answer;
}

test('only people with Intelligence get the pictures, and the page says when there are no candles', async ({ page }) => {
  const { headers, read } = await enter(page, 'motion-gate', false);
  for (const path of ['/workstation/motion', '/workstation/motion/calm']) {
    expect((await page.request.get(`${API}${path}`)).status(), path).toBe(401);
    expect((await page.request.get(`${API}${path}`, { headers })).status(), path).toBe(403);
  }
  await grantIntelligence(page.request, await accessToken(page));
  await page.goto('/intelligence');
  await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'In motion' }).click();
  await expect(page).toHaveURL(/view=motion/);
  await expect(pictures(page).getByRole('link')).toHaveText(PARTS.map(([, label]) => label));
  await expect(pictures(page).getByRole('link', { name: 'Money today' })).toHaveAttribute('aria-current', 'page');
  const answer = await read();
  if (answer.asOf === null) await expect(page.getByTestId('motion-nothing')).toContainText('No candle of this day yet');
  else await expect(page.getByTestId('motion-money')).toBeVisible();

  // The calm list needs stored daily prices: with none it says why, with some it shows them.
  await pictures(page).getByRole('link', { name: 'Calm and restless' }).click();
  await expect(page).toHaveURL(/part=calm/);
  const calm = (await (await page.request.get(`${API}/workstation/motion/calm`, { headers })).json()) as { enabled: boolean; stocks: { symbol: string; dayPct: number }[] };
  if (calm.stocks.length === 0) {
    await expect(page.getByTestId('calm-empty')).toContainText(calm.enabled ? 'collected after the market closes' : 'switched off');
  } else {
    await expect(page.getByTestId('motion-calm')).toHaveAttribute('data-stocks', String(calm.stocks.length));
    expect(calm.stocks.map((s) => s.dayPct)).toEqual([...calm.stocks].map((s) => s.dayPct).sort((a, b) => a - b));
    await page.getByLabel('Find a stock').fill(calm.stocks[0]!.symbol);
    await expect(page.getByRole('table').getByRole('button', { name: calm.stocks[0]!.symbol, exact: true })).toBeVisible();
  }
  // Back leads through the pictures.
  await page.goBack();
  await expect(pictures(page).getByRole('link', { name: 'Money today' })).toHaveAttribute('aria-current', 'page');
});

test('every number on the pictures is the one of the server, now and at an earlier moment', async ({ page }) => {
  const { read } = await enter(page, 'motion-numbers');
  const first = await read();
  test.skip(first.asOf === null || first.stocks.length < 20, 'needs the test feed with `many`');

  // Opening range: the four groups, the shorter opening, and an earlier moment.
  let a = await open(page, 'opening', read);
  const of = (key: 'm30' | 'm15') => a.stocks.flatMap((s) => (s.opening[key].missing === undefined ? [s.opening[key].exits ?? []] : []));
  const check = async (key: 'm30' | 'm15', k: number) => {
    for (const [g, n] of Object.entries(tally(of(key), k))) await expect(page.getByTestId(`opening-${g}`), `${key} ${g} at ${k}`).toHaveAttribute('data-count', String(n));
  };
  const end = a.asOf! + 1;
  await check('m30', end);
  await expect(page.getByTestId('opening-line')).toContainText(`At ${clockOf(end)}`);
  if (end > 9) { await setTime(page, 8); await check('m30', 8); }
  await setTime(page, 3);
  await expect(page.getByTestId('opening-line')).toContainText('The range is ready when the 09:40 candle closes at 09:45.');
  await page.getByRole('button', { name: 'First 15' }).click();
  await expect(page).toHaveURL(/opening=15/);
  await page.getByTestId('motion-time').fill(String(end));
  await check('m15', end);

  // The chart of a chosen stock marks each of its exits, and the address keeps the choice.
  const moved = a.stocks.find((s) => (s.opening.m15.exits?.length ?? 0) > 0)!;
  await page.getByLabel('Stock of the chart').selectOption(moved.symbol);
  await expect(page.getByTestId('range-chart')).toHaveAttribute('data-exits', String(moved.opening.m15.exits!.length));
  await page.reload();
  await expect(page.getByLabel('Stock of the chart')).toHaveValue(moved.symbol);
  await expect(page.getByTestId('motion-opening')).toHaveAttribute('data-opening', '15');

  // Breakout clock.
  a = await open(page, 'clock', read);
  const ranges = a.stocks.flatMap((s) => (s.before.exits ? [s.before.exits] : []));
  await expect(page.getByTestId('clock-left')).toHaveText(`${ranges.filter((e) => e.length > 0).length} of ${ranges.length}`);
  const sides = tally(ranges, a.asOf! + 1);
  await expect(page.getByTestId('clock-up')).toHaveText(`${sides.up} above`);
  await expect(page.getByTestId('clock-down')).toHaveText(`${sides.down} below`);
  await expect(page.getByTestId('clock-stock')).toHaveCount(ranges.filter((e) => e.length > 0).length);

  // Money: a stream for every sector that traded, and the total.
  a = await open(page, 'money', read);
  await expect(page.getByTestId('money-stream')).toHaveCount(a.money.sectors.filter((s) => s.crore > 0).length);
  await expect(page.getByTestId('money-total')).toHaveText(`₹${a.money.crore >= 10 ? Math.round(a.money.crore).toLocaleString('en-IN') : a.money.crore.toFixed(1)} Cr`);
  // An earlier moment counts only the 15 minutes that were whole then, and says until when.
  if (a.asOf! > 9) {
    await setTime(page, 8);
    const early = a.money.sectors.reduce((s, q) => s + q.parts[0]! + q.parts[1]!, 0);
    await expect(page.getByTestId('motion-money')).toContainText('Traded until 09:45');
    await expect(page.getByTestId('money-total')).toHaveText(`₹${early >= 10 ? Math.round(early).toLocaleString('en-IN') : early.toFixed(1)} Cr`);
    await page.getByTestId('motion-time').fill('75');
  }
  // The sectors of the test stocks are filled in by a job of its own, some a minute.
  const pick = Math.min(1, a.money.sectors.length - 1);
  await page.getByLabel('Sector', { exact: true }).selectOption({ index: pick + 1 });
  await expect(page.getByTestId('money-stocks').getByRole('button')).toHaveText(a.money.sectors[pick]!.stocks.map((s) => s.symbol));

  // Moving now: the same stocks in the same order.
  a = await open(page, 'now', read);
  expect(await page.getByTestId('busy-stock').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.symbol))).toEqual(a.busy.stocks.map((s) => s.symbol));

  // Tide, at a moment that no live price can change.
  a = await open(page, 'tide', read);
  const k = Math.max(1, Math.floor((a.asOf! + 1) / 2));
  await setTime(page, k);
  const [up, down, same] = a.tide.counts[k - 1]!;
  await expect(page.getByTestId('tide-counts')).toHaveText(`${up} up${down} down${same} unchanged`);
  await expect(page.getByTestId('tide-share')).toHaveText(`${Math.round((up / (up + down + same)) * 100)}%`);
  await expect(page.getByTestId('tide-nifty')).toHaveCount(a.tide.nifty ? 1 : 0);
});

test('the day plays, stops and goes on, and a stock opens its record', async ({ page }) => {
  const { read } = await enter(page, 'motion-play');
  const first = await read();
  test.skip(first.asOf === null || first.asOf < 12 || first.stocks.length < 20, 'needs an hour of candles from the test feed with `many`');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page, 'opening', read);
  const player = page.getByTestId('motion-player');
  const at = async () => Number(await player.getAttribute('data-at'));
  await page.getByTestId('motion-play').click();
  await expect(player).toHaveAttribute('data-playing', 'true');
  await expect.poll(at).toBeGreaterThan(3);
  await page.getByTestId('motion-play').click();
  const stopped = await at();
  await page.waitForTimeout(700);
  expect(await at()).toBe(stopped);
  await page.getByRole('button', { name: '4×', exact: true }).click();
  await page.getByTestId('motion-play').click();
  await expect(player).toHaveAttribute('data-playing', 'false', { timeout: 30_000 });
  // At its end the day stands on the newest candle and goes on with the market.
  await expect(page.getByTestId('motion-play')).toHaveText('Play the day');

  const a = await open(page, 'now', read);
  test.skip(a.busy.stocks.length === 0, 'nothing trades more than usual in this test data');
  const symbol = a.busy.stocks[0]!.symbol;
  await page.getByTestId('busy-stock').first().getByRole('button', { name: symbol, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`symbol=${symbol}`));
  await page.goBack();
  await expect(page.getByTestId('motion-busy')).toBeVisible();
  expect(errors).toEqual([]);
});

test('on a phone nothing is wider than the screen, and with less motion a press goes one candle on', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', hasTouch: true });
  const page = await context.newPage();
  const { read } = await enter(page, 'motion-phone');
  for (const [part] of PARTS) {
    await page.goto(`/intelligence?view=motion&part=${part}`);
    await expect(motion(page)).toHaveAttribute('data-part', part);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), part).toBeLessThanOrEqual(0);
  }
  const answer = await read();
  if (answer.asOf !== null && answer.stocks.length >= 20) {
    await open(page, 'tide', read);
    // The browser may forget the wish on its way through many pages, and does not take the same value twice.
    await page.emulateMedia({ reducedMotion: null });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const play = page.getByTestId('motion-play');
    await expect(play).toHaveText('From the start');
    await play.click();
    await expect(page.getByTestId('motion-clock')).toHaveText('09:15');
    await play.click();
    await expect(page.getByTestId('motion-clock')).toHaveText('09:20');
    await page.waitForTimeout(600);
    await expect(page.getByTestId('motion-clock')).toHaveText('09:20');
  }
  await context.close();
});
