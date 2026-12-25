import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, grantIntelligence, newPerson, registerAndVerify } from './helpers';

/**
 * The light on a line of the stage, and what a press on the line opens, on a RUNNING
 * isolated stack with the TEST DATA prices of `test-feed.mjs`. This journey moves a price
 * itself, because the light says that one has arrived. With the footprint demo behind the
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
