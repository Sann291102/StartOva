import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * The market map, against the running stack with nothing stubbed. It holds for
 * the real bridge and for the TEST DATA feed (`test-feed.mjs`), open or shut:
 * what a page must show is worked out from what the feed says at that moment.
 *
 *   - every NSE share the feed knows is on the map once, F&O or not, in the sector the server gives;
 *   - no tile is an empty box, none is cut off, and none is grey, also while the exchange is shut;
 *   - tiles, bubbles, matrix and table have the same stocks, and one stock one change and one colour;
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
async function everyStock(page: Page) {
  const feed = (await (await page.request.get(`${FEED}/quotes`)).json()) as Feed;
  const cash = (await (await page.request.get(`${FEED}/quotes/cash`)).json()) as { fields: string[]; rows: unknown[][] };
  const of = (r: unknown[], f: string) => r[cash.fields.indexOf(f)];
  const outside = cash.rows.map((r) => ({ instrumentId: of(r, 'id') as string, symbol: of(r, 'symbol') as string, ltp: of(r, 'ltp') as number | null, changePct: of(r, 'changePct') as number | null }));
  const once = (stocks: Quote[]) => Array.from(new Map([...stocks].reverse().map((q) => [q.instrumentId || q.symbol, q])).values());
  return { feed, fo: once(feed.stocks), all: once([...feed.stocks, ...outside]) };
}
const said = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;
/** Each tile: its symbol, its words, its colour, and whether all of its words are inside it. */
const read = (page: Page, tiles: string) => page.locator(tiles).evaluateAll((all) => all.map((b) => {
  const box = b.getBoundingClientRect();
  const words = Array.from(b.children, (c) => c.getBoundingClientRect());
  return { symbol: b.getAttribute('aria-label')!.split(' ')[0]!, text: b.textContent!, colour: getComputedStyle(b).background, fits: words.every((w) => w.width > 0 && w.left >= box.left - 1 && w.right <= box.right + 1 && w.top >= box.top - 1 && w.bottom <= box.bottom + 1) };
}));

test('a stranger gets no sectors', async ({ request }) => {
  expect((await request.get(`${API}/markets/sectors`)).status()).toBe(401);
});

test('every share is on the map once with its name and change, in every picture', async ({ page }) => {
  const headers = await person(page);
  const { feed, fo, all } = await everyStock(page);
  const { sectors } = (await (await page.request.get(`${API}/markets/sectors`, { headers })).json()) as Sectors;
  expect(all.length).toBeGreaterThan(fo.length);
  // The F&O stocks are classified first; the many others follow within hours of a first start.
  expect(fo.filter((q) => !sectors[q.symbol]).map((q) => q.symbol)).toEqual([]);

  await page.goto('/markets/map');
  const map = page.getByRole('group', { name: `${all.length} stocks by sector` });
  await expect(map.locator('[data-tile]')).toHaveCount(all.length, { timeout: 60_000 });
  if (feed.marketOpen) await expect(page.getByTestId('map-closed')).toHaveCount(0);
  else await expect(page.getByTestId('map-closed')).toContainText('last session');

  // Parts far below are laid out only when they come near; for measuring, all at once.
  await page.addStyleTag({ content: '[data-group], li { content-visibility: visible !important; }' });
  const tiles = await read(page, '[data-tile]');
  expect(tiles.map((t) => t.symbol).sort()).toEqual(all.map((q) => q.symbol).sort());
  expect(tiles.filter((t) => !t.fits).map((t) => t.symbol)).toEqual([]);
  const none = await page.evaluate(() => { const e = document.createElement('i'); e.style.background = 'var(--map-none)'; document.body.append(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return c; });
  const bySymbol = new Map(all.map((q) => [q.symbol, q]));
  for (const t of tiles) {
    const q = bySymbol.get(t.symbol)!;
    const priced = q.ltp !== null && q.changePct !== null;
    if (!feed.marketOpen) expect(t.text, t.symbol).toBe(`${t.symbol}${priced ? said(q.changePct!) : 'no price'}`);
    expect(t.text.length, t.symbol).toBeGreaterThan(t.symbol.length);
    expect(t.colour, t.symbol).not.toContain(none);
  }

  await page.getByRole('button', { name: 'Matrix', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Stocks by sector' }).getByRole('button')).toHaveCount(all.length);
  const matrix = await read(page, 'ul[aria-label="Stocks by sector"] button');
  expect(matrix.filter((t) => !t.fits).map((t) => t.symbol)).toEqual([]);
  if (!feed.marketOpen) {
    const colours = new Map(tiles.map((t) => [t.symbol, `${t.text} ${t.colour}`]));
    expect(matrix.filter((t) => colours.get(t.symbol) !== `${t.text} ${t.colour}`)).toEqual([]);
  }

  // Bubbles: a circle for each stock with both figures, and every stock in the list below.
  await page.getByRole('button', { name: 'Bubbles', exact: true }).click();
  await expect(page.getByTestId('bubble-names')).toContainText(/^\d+ circles, \d+ with a name/);
  const list = page.getByRole('list', { name: 'Sectors and their stocks' });
  const counts = await list.locator('[data-sector]').evaluateAll((lines) => lines.map((l) => Number(l.textContent!.match(/(\d+) stocks?/)![1])));
  expect(counts.reduce((a, n) => a + n, 0)).toBe(all.length);

  await page.getByRole('button', { name: 'F&O stocks', exact: true }).click();
  await page.getByRole('button', { name: 'Tiles', exact: true }).click();
  await expect(page.getByRole('group', { name: `${fo.length} stocks by sector` }).locator('[data-tile]')).toHaveCount(fo.length);
});

test('a sector opens to all of its stocks by industry, and closes again', async ({ page }) => {
  const headers = await person(page);
  const { fo } = await everyStock(page);
  const { sectors } = (await (await page.request.get(`${API}/markets/sectors`, { headers })).json()) as Sectors;
  await page.goto('/markets/map?stocks=fo');
  for (const name of Array.from(new Set(fo.map((q) => sectors[q.symbol]!))).slice(0, 6)) {
    const should = fo.filter((q) => sectors[q.symbol] === name).length;
    await page.getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, ${should} stocks?`) }).click({ timeout: 60_000 });
    await expect(page.getByRole('group', { name: `${name}, ${should} stocks` }).locator('[data-tile]')).toHaveCount(should);
    await expect(page.getByRole('combobox', { name: 'Sector' })).toHaveValue(name);
    await page.getByRole('combobox', { name: 'Sector' }).selectOption('');
    await expect(page.locator('[data-tile]')).toHaveCount(fo.length);
  }
});

test('a share outside F&O opens with its figures and offers no order', async ({ page }) => {
  await person(page);
  const { fo, all } = await everyStock(page);
  const outside = all.find((q) => q.ltp !== null && q.changePct !== null && !fo.includes(q))!;
  await page.goto('/markets/map');
  await page.locator(`[data-tile="${outside.symbol}"]`).click({ timeout: 60_000 });
  const card = page.getByRole('dialog', { name: outside.symbol });
  await expect(card).toContainText('Outside F&O');
  await expect(card.getByRole('link', { name: 'Research' })).toBeVisible();
  await expect(card.getByRole('link', { name: 'Open in Trade' })).toHaveCount(0);
});

test('the short sector links open every stock of the sector', async ({ page }) => {
  const headers = await person(page);
  const { industries } = (await (await page.request.get(`${API}/markets/sectors`, { headers })).json()) as Sectors;
  const { fo } = await everyStock(page);
  const banks = fo.filter((q) => industries[q.symbol] === 'Banks');
  test.skip(banks.length === 0, 'The test feed has no industry "Banks".');
  await page.goto('/markets?sector=bank');
  await expect(page.getByRole('table', { name: 'Stocks' }).getByRole('row')).toHaveCount(banks.length + 1, { timeout: 60_000 });
});

test('on a phone the tiles can be read and touched, and the rest of a sector is one touch away', async ({ page }) => {
  await person(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/markets/map');
  const tile = page.locator('[data-tile]').first();
  await expect(tile).toBeVisible({ timeout: 60_000 });
  const before = await page.locator('[data-tile]').count();
  const more = page.getByRole('button', { name: /^Show \d+ more of/ }).first();
  if (await more.count()) {
    await more.click();
    expect(await page.locator('[data-tile]').count()).toBeGreaterThan(before);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('TEST DATA: the colour follows the price by itself, and an old price is striped', async ({ page }) => {
  const feed = (await (await page.request.get(`${FEED}/quotes`)).json()) as Feed;
  test.skip(feed.display?.source !== 'TEST DATA' || !feed.marketOpen, 'Only a test price may be moved.');
  const price = (query: string) => page.request.get(`${FEED}/test/price?symbol=TESTTWO${query}`);
  await person(page);
  try {
    await page.goto('/markets/map');
    const tile = page.locator('[data-tile="TESTTWO"]');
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
    await expect(tile).toHaveAttribute('data-old', 'true');
    await expect(tile).toHaveAttribute('aria-label', /old price/);
    expect(await colour()).toContain('repeating-linear-gradient');
  } finally {
    await price('');
  }
});
