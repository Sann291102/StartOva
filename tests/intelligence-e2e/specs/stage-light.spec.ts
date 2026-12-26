import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, registerAndVerify } from './helpers';

/**
 * The dots that travel on the lines of the stage, the light of a new price on the line under
 * the pointer, and what a press on the line opens, on a RUNNING isolated stack
 * with the TEST DATA prices of `test-feed.mjs`. This journey moves a price itself, because
 * the light says that one has arrived; the dots travel without one. With the footprint demo behind the
 * API (FOOTPRINT_FEED_URL) the stock has a footprint; without it, its normal candles.
 */
const FEED = process.env.E2E_BRIDGE_URL;
test.skip(process.env.E2E_FEED_STATE !== 'up' || !FEED, 'needs the TEST DATA feed');

const price = (page: Page, ltp?: number) => page.request.get(`${FEED}/test/price?symbol=TESTONE${ltp ? `&ltp=${ltp}` : ''}`);
const lit = (page: Page) => page.getByTestId('stage-lit');
const light = (page: Page) => page.getByTestId('stage-light');
const tiles = (page: Page) => page.getByTestId('fp-tile');

async function subscriber(page: Page, tag: string) {
  await registerAndVerify(page, newPerson(tag));
  const token = await accessToken(page);
  const headers = { Authorization: `Bearer ${token}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 390, maxTrades: 20, maxLoss: 500_000 } })).status()).toBe(200);
  await grantIntelligence(page.request, token);
  return headers;
}

/** Any line: the first place of the picture where one lights up. */
async function overALine(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId('stage-lines').boundingBox())!;
  for (let part = 0.1; part < 0.95; part += 0.03) {
    const at = { x: box.x + box.width * 0.5, y: box.y + box.height * part };
    await page.mouse.move(at.x, at.y);
    if (await lit(page).isVisible()) return at;
  }
  throw new Error('no line lights up');
}

const dots = (page: Page) => page.getByTestId('stage-dots');
/** Where a colour is on the layer of the dots now, in units of the screen: the middle of each dot from left to right, and how high it is. */
const placesOf = (page: Page, colour: string) => dots(page).evaluate((el: HTMLCanvasElement, c: string) => {
  const { data, width, height } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
  const by = el.clientWidth / width;
  const found: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    if (data[i + 3]! > 240 && Math.abs(data[i]! - r) < 70 && Math.abs(data[i + 1]! - g) < 70 && Math.abs(data[i + 2]! - b) < 70 && !found.some((d) => Math.abs(d.x - x * by) < 9 && Math.abs(d.y - y * by) < 9)) found.push({ x: x * by, y: y * by });
  }
  return found.sort((a, z) => a.x - z.x);
}, colour);

test.afterEach(async ({ page }) => { await price(page); });

test('a light runs when a price arrives, and only then', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 864 });
  await subscriber(page, 'light');
  await price(page);
  await page.goto('/intelligence?q=TESTONE');
  await expect(lit(page)).toHaveAttribute('data-symbol', 'TESTONE', { timeout: 60_000 });
  await page.waitForTimeout(4_000);
  await expect(light(page), 'no price has come').toHaveCount(0);

  await price(page, 101);
  await expect(light(page)).toBeVisible({ timeout: 15_000 });
  const place = async () => (await light(page).locator('circle').last().boundingBox())!.x;
  const from = await place();
  await page.waitForTimeout(500);
  expect(await place(), 'it moves along the line').toBeGreaterThan(from + 20);
  await expect(light(page), 'one price, one run').toHaveCount(0, { timeout: 6_000 });
  await page.waitForTimeout(3_000);
  await expect(light(page)).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await price(page, 102);
  await expect(light(page)).toBeVisible({ timeout: 15_000 });
  await expect(light(page), 'less motion is no motion').toHaveAttribute('data-still', 'true');
  const still = await place();
  await page.waitForTimeout(500);
  expect(await place()).toBe(still);
});

test('a dot travels on every line although no price comes, green lines and red lines each in their own colour', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 864 });
  const headers = await subscriber(page, 'dots');
  await page.goto('/settings/appearance');
  await expect(page.getByLabel('Dot colours')).toHaveValue('line');
  // Two colours nothing else on the page has, chosen the way a person does.
  const [green, red] = ['#00aaff', '#ff00aa'];
  await page.getByLabel('Dot colours').selectOption('own');
  for (const [label, colour] of [['On green lines', green], ['On red lines', red]] as const) {
    await page.getByLabel(label).fill(colour);
    const kept = page.waitForResponse((r) => r.url().includes('/auth/preferences/appearance') && r.request().method() === 'POST');
    await page.getByLabel(label).blur();
    expect((await kept).ok()).toBe(true);
    await expect(page.getByLabel(label)).toHaveValue(colour);
  }

  await page.goto('/intelligence');
  await expect(dots(page)).toBeVisible({ timeout: 60_000 });
  await page.mouse.move(5, 5);
  const { stocks } = (await (await page.request.get(`${API}/workstation/stage`, { headers })).json()) as { stocks: Array<{ history: { status: string } }> };
  await expect(dots(page), 'every stock has its dots').toHaveAttribute('data-lines', String(stocks.length));
  // At every place of the graph the dots of green lines are above those of red lines. After it the lines go to their sectors, which hold both.
  const lowest = new Map<number, number>();
  const highest = new Map<number, number>();
  const [area, layer] = [(await page.getByTestId('stage-lines').boundingBox())!, (await dots(page).boundingBox())!];
  const end = area.x - layer.x + area.width * 0.91;
  const seen = { green: new Set<number>(), red: new Set<number>() };
  for (let n = 0; n < 12; n += 1) {
    for (const d of await placesOf(page, green)) {
      const place = Math.round(d.x / 12);
      seen.green.add(place);
      if (d.x < end) lowest.set(place, Math.max(lowest.get(place) ?? 0, d.y));
    }
    for (const d of await placesOf(page, red)) {
      const place = Math.round(d.x / 12);
      seen.red.add(place);
      if (d.x < end) highest.set(place, Math.min(highest.get(place) ?? 9_999, d.y));
    }
    await page.waitForTimeout(150);
  }
  expect(seen.green.size).toBeGreaterThan(5);
  expect(seen.red.size).toBeGreaterThan(5);
  // A stock without candles has no line in the graph: its dots begin where the curves do.
  if (stocks.some((s) => s.history.status === 'ok')) {
    expect(lowest.size).toBeGreaterThan(5);
    expect(highest.size).toBeGreaterThan(5);
  }
  lowest.forEach((y, place) => expect(y, `at ${place * 12}`).toBeLessThan((highest.get(place) ?? 9_999) + 10));

  // One stock alone, whose price stands still: its dots go to the right.
  await page.goto('/intelligence?q=TESTTWO');
  await expect(dots(page)).toHaveAttribute('data-lines', '1', { timeout: 60_000 });
  await expect(light(page), 'no price has come').toHaveCount(0);
  await expect.poll(async () => {
    const before = await placesOf(page, green);
    await page.waitForTimeout(400);
    const after = await placesOf(page, green);
    return before.some((a) => after.some((b) => b.x - a.x > 12 && b.x - a.x < 90));
  }, { timeout: 15_000 }).toBe(true);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(300);
  const still = await placesOf(page, green);
  expect(still.length, 'one dot, at the end of the line').toBe(1);
  await page.waitForTimeout(500);
  expect(await placesOf(page, green), 'less motion is no motion').toEqual(still);

  await page.goto('/settings/appearance');
  const kept = page.waitForResponse((r) => r.url().includes('/auth/preferences/appearance') && r.request().method() === 'POST');
  await page.getByLabel('Dot colours').selectOption('off');
  expect((await kept).ok()).toBe(true);
  await page.goto('/intelligence');
  await expect(page.getByTestId('stage-lines')).toBeVisible({ timeout: 60_000 });
  await expect(dots(page)).toHaveCount(0);
});

test('a press on a line opens the footprint of that stock with others of its sector', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 864 });
  const headers = await subscriber(page, 'lineopen');
  await page.goto('/intelligence');
  await expect(page.getByTestId('stage-lines')).toBeVisible({ timeout: 60_000 });
  const { available } = (await (await page.request.get(`${API}/footprint/access`, { headers })).json()) as { available: boolean };
  const at = await overALine(page);
  const symbol = (await lit(page).getAttribute('data-symbol'))!;
  await page.mouse.click(at.x, at.y);

  if (!available) {
    await expect(page.getByTestId('intel-focus')).toHaveAttribute('data-symbol', symbol);
    return;
  }
  await expect(page).toHaveURL(new RegExp(`view=footprint&stock=${symbol}$`));
  await expect(tiles(page).first()).toHaveAttribute('data-key', `NSE:${symbol}`, { timeout: 30_000 });
  const stage = (await (await page.request.get(`${API}/workstation/stage`, { headers })).json()) as { stocks: Array<{ symbol: string; sector: string | null }> };
  const sectorOf = (s: string) => stage.stocks.find((x) => x.symbol === s)?.sector ?? null;
  const shown = (await tiles(page).evaluateAll((all) => all.map((t) => t.getAttribute('data-key')!))).map((k) => k.slice(4));
  expect(shown.length).toBeLessThanOrEqual(4);
  expect(new Set(shown).size).toBe(shown.length);
  for (const other of shown.slice(1)) expect(sectorOf(other), other).toBe(sectorOf(symbol));

  // The person's own charts were not touched, and Back leads to the stage.
  expect(await page.evaluate(() => localStorage.getItem('startova.footprint'))).toBeNull();
  await page.getByRole('button', { name: 'My own charts' }).click();
  await expect(page).toHaveURL(/view=footprint$/);
  await page.goBack();
  await page.getByRole('button', { name: `Record of ${symbol}` }).click();
  await expect(page.getByTestId('intel-focus')).toHaveAttribute('data-symbol', symbol);
  await page.goBack();
  await page.goBack();
  await expect(page.getByTestId('intel-stage')).toBeVisible();

  // Without a mouse: a stock that is searched for has a button of its own.
  await page.goto(`/intelligence?q=${symbol}`);
  await page.getByTestId('stage-line-open').press('Enter');
  await expect(page).toHaveURL(new RegExp(`stock=${symbol}`));
});

test('by touch, the first tap lights the line and the second opens it', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await subscriber(page, 'linetap');
  await page.goto('/intelligence');
  const area = page.getByTestId('stage-lines');
  await expect(area).toBeVisible({ timeout: 60_000 });
  await area.scrollIntoViewIfNeeded();
  const box = (await area.boundingBox())!;
  let at = { x: 0, y: 0 };
  for (let part = 0.15; part < 0.9 && !(await lit(page).isVisible()); part += 0.05) {
    at = { x: box.x + box.width * 0.5, y: box.y + box.height * part };
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForTimeout(150);
  }
  const symbol = (await lit(page).getAttribute('data-symbol'))!;
  await expect(page).toHaveURL(/\/intelligence$/);
  await page.touchscreen.tap(at.x, at.y);
  await expect(page).toHaveURL(new RegExp(`(stock|symbol)=${symbol}`));
  await context.close();
});
