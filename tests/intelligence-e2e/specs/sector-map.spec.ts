import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * The sector map, against the running stack with nothing stubbed. It holds for
 * the real bridge and for the TEST DATA feed (`test-feed.mjs`), open or shut:
 * what a page must show is worked out from what the feed says at that moment.
 *
 *   - every stock of the feed is on the map once, in the sector the server gives;
 *   - a sector opens to all of its stocks, on a phone too;
 *   - one stock has one change and one colour on the map, in the list, on its card;
 *   - a price that moves changes the colour by itself, and an old one is told apart (TEST DATA only).
 */
const FEED = process.env.E2E_BRIDGE_URL || 'http://localhost:4610';
interface Quote { instrumentId: string; symbol: string; ltp: number | null; changePct: number | null }
interface Feed { marketOpen: boolean; stocks: Quote[]; display?: { source?: string } }
interface Sectors { sectors: Record<string, string>; industries: Record<string, string>; marketCapCr: Record<string, number> }

async function person(page: Page) {
  await registerAndVerify(page, newPerson('map'));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 240, maxTrades: 10, maxLoss: 10_000 } })).status()).toBe(200);
  return headers;
}
const once = (stocks: Quote[]) => Array.from(new Map([...stocks].reverse().map((q) => [q.instrumentId || q.symbol, q])).values());
const said = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;

test('a stranger gets no sectors', async ({ request }) => {
  expect((await request.get(`${API}/markets/sectors`)).status()).toBe(401);
});

test('every stock is on the map once, and every sector opens to all of its stocks', async ({ page }) => {
  const headers = await person(page);
  const feed = (await (await page.request.get(`${FEED}/quotes`)).json()) as Feed;
  const { sectors, industries, marketCapCr } = (await (await page.request.get(`${API}/markets/sectors`, { headers })).json()) as Sectors;
  const stocks = once(feed.stocks);
  await page.goto('/markets/map');
  const map = page.getByRole('group', { name: `${stocks.length} stocks by sector` });
  await expect(map.locator('[data-tile]')).toHaveCount(stocks.length, { timeout: 60_000 });

  // The server knows each stock: none is left over, none twice.
  expect(stocks.filter((q) => !sectors[q.symbol]).map((q) => q.symbol)).toEqual([]);
  expect(stocks.filter((q) => !industries[q.symbol] || !marketCapCr[q.symbol]).map((q) => q.symbol)).toEqual([]);
  const names = Array.from(new Set(stocks.map((q) => sectors[q.symbol]!)));
  const list = page.getByRole('list', { name: 'Sectors and their stocks' });
  await expect(list.locator('[data-sector]')).toHaveCount(names.length);

  if (!feed.marketOpen) {
    await expect(page.getByTestId('map-closed')).toBeVisible();
    await expect(map.locator('[data-tile="live"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Last session’s colours' }).click();
    await expect(page.getByTestId('map-closed')).toHaveCount(0);
  }
  const colours = await map.locator('[data-tile]').evaluateAll((all) => Object.fromEntries(all.map((b) => [b.getAttribute('aria-label')!.split(' ')[0]!, getComputedStyle(b).background])));

  const seen: string[] = [];
  for (const name of names) {
    const line = list.locator(`[data-sector="${name}"]`);
    const should = stocks.filter((q) => sectors[q.symbol] === name);
    await expect(line).toContainText(`${should.length} ${should.length === 1 ? 'stock' : 'stocks'}`);
    await line.getByRole('button', { expanded: false }).first().click();
    await expect(line.locator('[data-stock]')).toHaveCount(should.length);
    // The map shows that sector alone, and Back or a second press closes it.
    await expect(page.getByRole('group', { name: `${name}, ${should.length} stocks` }).locator('[data-tile]')).toHaveCount(should.length);
    const shown = await line.locator('[data-stock]').evaluateAll((all) => all.map((b) => ({ symbol: b.getAttribute('data-stock')!, text: b.textContent!, colour: getComputedStyle(b).background })));
    for (const s of shown) {
      seen.push(s.symbol);
      expect(s.colour, s.symbol).toBe(colours[s.symbol]);
      const q = should.find((x) => x.symbol === s.symbol)!;
      if (!feed.marketOpen) expect(s.text).toContain(q.ltp === null || q.changePct === null ? 'no price' : said(q.changePct));
    }
    await line.getByRole('button', { expanded: true }).click();
    await expect(line.locator('[data-stock]')).toHaveCount(0);
  }
  expect(seen.sort()).toEqual(stocks.map((q) => q.symbol).sort());
});

test('the short sector links open every stock of the sector', async ({ page }) => {
  const headers = await person(page);
  const { industries } = (await (await page.request.get(`${API}/markets/sectors`, { headers })).json()) as Sectors;
  const banks = Object.keys(industries).filter((s) => industries[s] === 'Banks');
  test.skip(banks.length === 0, 'The test feed has no industry "Banks".');
  await page.goto('/markets?sector=bank');
  const rows = page.getByRole('table', { name: 'Stocks' }).getByRole('row');
  await expect(rows).toHaveCount(banks.length + 1, { timeout: 60_000 });
});

test('on a phone a sector opens to stocks that can be read and touched', async ({ page }) => {
  await person(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/markets/map');
  const line = page.getByRole('list', { name: 'Sectors and their stocks' }).locator('[data-sector]').first();
  await line.getByRole('button').first().click({ timeout: 60_000 });
  const tile = line.locator('[data-stock]').first();
  await expect(tile).toBeVisible();
  expect((await tile.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('TEST DATA: the colour follows the price by itself, and an old price is striped', async ({ page }) => {
  const feed = (await (await page.request.get(`${FEED}/quotes`)).json()) as Feed;
  test.skip(feed.display?.source !== 'TEST DATA' || !feed.marketOpen, 'Only a test price may be moved.');
  const price = (query: string) => page.request.get(`${FEED}/test/price?symbol=TESTTWO${query}`);
  await person(page);
  try {
    await page.goto('/markets/map');
    const tile = page.getByRole('group', { name: /stocks by sector$/ }).locator('[data-tile][aria-label^="TESTTWO "]');
    const colour = () => tile.evaluate((b) => (b as HTMLElement).style.background);
    await expect(tile).toHaveAttribute('aria-label', /TESTTWO \+1\.00%/, { timeout: 60_000 });
    expect(await colour()).toBe('var(--map-5)');
    await price('&ltp=242.5');
    await expect(tile).toHaveAttribute('aria-label', /TESTTWO −3\.00%/);
    expect(await colour()).toBe('var(--map-0)');
    await tile.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'TESTTWO' })).toContainText('3.00%');
    await page.keyboard.press('Escape');
    await price('&ltp=242.5&old=1');
    await expect(tile).toHaveAttribute('data-tile', 'stale');
    await expect(tile).toHaveAttribute('aria-label', /old price/);
    expect(await colour()).toContain('repeating-linear-gradient');
  } finally {
    await price('');
  }
});
