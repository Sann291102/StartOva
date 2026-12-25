import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Markets, Research, News and Calendar (milestone M4), against the running
 * stack: nothing stubbed, TEST DATA prices of `test-feed.mjs`.
 *
 *   - watchlists: made, filled, renamed, moved, deleted; the same list on Home;
 *   - every view of Markets has an address; Back, filter and sort work;
 *   - a scan: conditions, the server's answer, kept and opened again;
 *   - Research: six groups, older addresses, a note, comparing, an index;
 *   - the routes refuse a stranger, another person and a bad request.
 *
 * News and the exchange calendar come from outside, so only what must hold with
 * and without them is asked for.
 */
async function person(page: Page, tag: string) {
  await registerAndVerify(page, newPerson(tag));
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 240, maxTrades: 10, maxLoss: 10_000 } })).status()).toBe(200);
  return headers;
}
const table = (page: Page, name: string | RegExp) => page.getByRole('table', { name });

test('watchlists: made, filled, moved, and the same on Home', async ({ page }) => {
  await person(page, 'lists');
  await page.goto('/markets/watchlists');
  await expect(page.getByText('This list is empty.')).toBeVisible();

  const add = page.getByRole('combobox', { name: 'Add a symbol' }).or(page.getByRole('textbox', { name: 'Add a symbol' }));
  await add.fill('NOSUCHNAME');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'does not know' })).toBeVisible();
  for (const symbol of ['TESTONE', 'testtwo']) {
    await add.fill(symbol);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(table(page, 'My watchlist').getByRole('button', { name: symbol.toUpperCase(), exact: true })).toBeVisible();
  }
  await expect(table(page, 'My watchlist').getByRole('row').filter({ hasText: 'TESTTWO' })).toContainText('252.50');

  await page.getByRole('button', { name: 'New list' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Second list');
  await page.getByRole('dialog').getByRole('button', { name: 'Make list' }).click();
  await expect(page.getByRole('button', { name: 'Second list', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'My watchlist', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Choose TESTONE' }).check();
  await page.getByRole('button', { name: 'Move selected', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move', exact: true }).click();
  await expect(table(page, 'My watchlist').getByRole('button', { name: 'TESTONE', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Second list', exact: true }).click();
  await expect(table(page, 'Second list').getByRole('button', { name: 'TESTONE', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Delete list' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete list' }).click();
  await expect(page.getByRole('button', { name: 'Second list', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete list' })).toHaveCount(0);

  await page.goto('/dashboard');
  await expect(page.getByRole('list', { name: 'My watchlist' })).toContainText('TESTTWO', { timeout: 30_000 });
});

test('Markets: every view has an address, Back works, and nothing is drawn as zero', async ({ page }) => {
  await person(page, 'markets');
  await page.goto('/markets');
  await expect(table(page, 'Indices').getByRole('row').filter({ hasText: /^NIFTY 50/ }).first()).toContainText('10,100.00', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Stocks', exact: true }).click();
  await expect(page).toHaveURL(/cat=stocks/);
  await page.getByRole('searchbox', { name: 'Filter this list' }).pressSequentially('testt', { delay: 15 });
  await expect(table(page, 'Stocks').getByRole('button', { name: 'TESTTHREE', exact: true })).toBeVisible();
  await table(page, 'Stocks').getByRole('button', { name: /^% change/ }).click();
  await expect(page).toHaveURL(/[?&]q=testt/);
  await expect(page).toHaveURL(/[?&]sort=changePct/);
  await expect(table(page, 'Stocks').getByRole('columnheader', { name: /% change/ })).toHaveAttribute('aria-sort', 'descending');
  await page.reload();
  await expect(page.getByRole('searchbox', { name: 'Filter this list' })).toHaveValue('testt');
  await page.goBack();
  await expect(table(page, 'Indices')).toBeVisible();

  // A stock shows its preview, and pointing at it asks nobody anything.
  await page.goto('/markets?cat=stocks&q=testtwo');
  await table(page, 'Stocks').getByRole('button', { name: 'TESTTWO', exact: true }).click();
  const peek = page.getByRole('dialog', { name: 'TESTTWO, preview' });
  await expect(peek).toContainText('252.50');
  await peek.getByRole('button', { name: 'Add to watchlist' }).click();
  await expect(peek.getByRole('button', { name: 'Remove from watchlist' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('navigation', { name: 'Markets', exact: true }).getByRole('link', { name: 'Map' }).click();
  await expect(page).toHaveURL(/\/markets\/map$/);
  const count = Number((await page.getByTestId('map-count').innerText()).match(/^\d+/)![0]);
  const tiles = page.getByRole('group', { name: `${count} stocks by sector` });
  await expect(tiles.locator('[data-tile]')).toHaveCount(count);
  await tiles.getByRole('button', { name: 'TESTTWO +1.00%' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'TESTTWO' })).toContainText('252.50');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Bubbles', exact: true }).click();
  await expect(page.getByRole('button', { name: /^TESTTWO, Change today \+1%/ })).toBeAttached();
  await page.getByRole('button', { name: 'Matrix', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Stocks by sector' }).getByRole('button')).toHaveCount(count);
  await page.getByRole('button', { name: 'Show as table' }).click();
  await expect(table(page, 'Stocks of the map').getByRole('button', { name: 'TESTTWO', exact: true })).toBeVisible();

  for (const [view, seen] of [['performance', 'How many stocks rose'], ['flow', /Net buying and selling|cannot be reached/]] as const) {
    await page.goto(`/markets/${view}`);
    await expect(page.getByText(seen).first()).toBeVisible({ timeout: 30_000 });
  }
});

test('a scan is run by the server, kept and opened again', async ({ page }) => {
  await person(page, 'scan');
  await page.goto('/markets/scans');
  await page.getByLabel('Ready scans').selectOption({ label: 'Rose 2% or more' });
  await expect(page).toHaveURL(/change=2/);
  await page.getByLabel('Change today').selectOption({ label: '1% or more' });
  await expect(table(page, 'Stocks that match').getByRole('button', { name: 'TESTTWO', exact: true })).toBeVisible();
  await expect(table(page, 'Stocks that match').getByRole('button', { name: 'TESTTHREE', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save scan' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Up today');
  await page.getByRole('dialog').getByRole('button', { name: 'Save scan' }).click();
  await expect(page.getByLabel('My scans')).toContainText('Up today');
  await page.goto('/markets/scans');
  await page.getByLabel('My scans').selectOption({ label: 'Up today' });
  await expect(page).toHaveURL(/change=1/);
  await expect(page.locator('main')).not.toContainText(/\b(strong buy|undervalued|bullish|bearish)\b/i);
});

test('Research: six groups, a note, comparing, and an index is no company', async ({ page }) => {
  await person(page, 'research');
  await page.goto('/research');
  await page.getByRole('searchbox', { name: 'Company, index or fund' }).fill('testtwo');
  await expect(table(page, 'Matches').getByRole('link', { name: 'TESTTWO', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/symbol=TESTTWO/);
  await expect(page.getByRole('heading', { level: 1, name: 'TESTTWO' })).toBeVisible();
  await expect(page.getByText('Price to book is below the industry figure Dhan publishes.')).toBeVisible({ timeout: 30_000 });

  const tabs = page.getByRole('navigation', { name: 'Parts of the research' });
  await tabs.getByRole('link', { name: 'Financials' }).click();
  // The source has no industry P/E, and the company's own never stands in for it.
  await expect(page.getByTestId('published-ratios').getByRole('row').filter({ hasText: 'P/E18' })).toContainText('Not reported');
  await expect(page.getByText('no source for company financial statements').first()).toBeVisible();
  await tabs.getByRole('link', { name: 'People and peers' }).click();
  await expect(table(page, 'Shareholding')).toContainText('Promoters');
  for (const [old, seen] of [['technicals', 'Classic floor pivots'], ['options', /No options positioning is stored|Open interest by strike/], ['structure', 'Market structure']] as const) {
    await page.goto(`/research?symbol=TESTTWO&section=${old}`);
    await expect(page.getByText(seen).first(), old).toBeVisible({ timeout: 30_000 });
  }

  await page.goto('/research?symbol=TESTTWO&section=saved');
  await page.getByLabel('Title').fill('Board meeting');
  await page.getByLabel('Text', { exact: true }).fill('Look again after it.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Note Board meeting')).toBeVisible();
  await page.goto('/research');
  await expect(page.getByText('1 note', { exact: true })).toBeVisible();
  await expect(table(page, 'Recently opened')).toContainText('TESTTWO');

  await page.goto('/research/compare?symbols=TESTONE,TESTTWO');
  await expect(page.getByRole('img', { name: /^Change since/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add one' }).click();
  await page.getByRole('searchbox', { name: 'Stock or index to add' }).fill('testthree');
  await expect(page.getByRole('list', { name: 'Matches' }).getByRole('button', { name: /^TESTTHREE/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(table(page, 'Side by side').getByRole('columnheader')).toHaveCount(4);

  await page.goto('/research?symbol=NIFTY');
  await expect(page.getByText('This is an index, not a company')).toBeVisible({ timeout: 30_000 });
});

test('News and Calendar say what they have, and every control does something', async ({ page }) => {
  await person(page, 'news');
  await page.goto('/news');
  const none = page.getByText(/cannot be loaded right now|no headlines right now/);
  const first = page.locator('main a[href^="/news/story"]').first();
  await expect(first.or(none).first()).toBeVisible({ timeout: 40_000 });
  if (await first.isVisible()) {
    const title = await first.innerText();
    await page.getByRole('navigation', { name: 'Subjects' }).getByRole('link', { name: 'Economy' }).click();
    await expect(page).toHaveURL(/about=ECONOMY/);
    await page.goBack();
    await first.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  }
  await page.goto('/news/story?id=gone');
  await expect(page.getByRole('heading', { name: 'This story is no longer here' }).or(none)).toBeVisible({ timeout: 40_000 });

  await page.goto('/calendar?day=2026-12-24');
  await expect(page.getByRole('button', { name: /Friday\s*25 Dec\s*Market holiday/ })).toBeVisible({ timeout: 40_000 });
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page).toHaveURL(/day=2026-12-31/);
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.getByText('December 2026', { exact: true })).toBeVisible();
});

test('a phone: Home, Markets and Research fit, and the buttons stay free', async ({ page }) => {
  await person(page, 'm4phone');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/dashboard', '/markets', '/markets/map', '/markets/scans', '/markets/watchlists', '/research?symbol=TESTTWO', '/news', '/calendar']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
  await page.goto('/markets');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('testtwo');
  await page.getByRole('dialog').getByRole('button', { name: 'Show 1' }).click();
  await page.getByRole('list', { name: 'Stocks' }).getByRole('link', { name: /TESTTWO/ }).click();
  await expect(page).toHaveURL(/\/trade\?symbol=TESTTWO/);
});

test('the routes refuse a stranger, another person, a bad request and too many', async ({ page, browser }) => {
  const mine = await person(page, 'guard');
  const other = await (await browser.newContext()).newPage();
  const theirs = await person(other, 'guardother');
  const ask = page.request;
  for (const path of ['/watchlists', '/markets/sectors', '/markets/saved-scans']) expect((await ask.get(`${API}${path}`)).status(), path).toBe(401);
  expect((await ask.post(`${API}/markets/scan`, { data: {} })).status()).toBe(401);

  const list = ((await (await ask.get(`${API}/watchlists`, { headers: theirs })).json()) as { lists: Array<{ id: string }> }).lists[0]!.id;
  expect((await ask.patch(`${API}/watchlists/${list}`, { headers: mine, data: { name: 'Taken' } })).status()).toBe(404);
  expect((await ask.delete(`${API}/watchlists/${list}`, { headers: mine })).status()).toBe(404);
  expect((await ask.post(`${API}/watchlists/${list}/items`, { headers: mine, data: { items: [{ symbol: 'TESTONE' }] } })).status()).toBe(404);
  expect((await ask.post(`${API}/markets/scan`, { headers: mine, data: { listId: list } })).status()).toBe(404);
  expect((await ask.post(`${API}/markets/scan`, { headers: mine, data: { changeMin: 'x' } })).status()).toBe(400);
  expect((await ask.get(`${API}/nse/events?from=2026-01-01&to=2026-12-31`)).status()).toBe(400);

  const sectors = (await (await ask.get(`${API}/markets/sectors`, { headers: mine })).json()) as Record<string, unknown>;
  // A classification and the weight of each stock: no price, nothing of Intelligence.
  expect(Object.keys(sectors)).toEqual(['sectors', 'industries', 'marketCapCr']);
  const many = await Promise.all(Array.from({ length: 70 }, () => ask.post(`${API}/markets/scan`, { headers: mine, data: {} }).then((r) => r.status())));
  expect(many).toContain(429);
  await other.context().close();
});
