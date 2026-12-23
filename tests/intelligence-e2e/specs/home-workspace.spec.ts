import { expect, test } from '@playwright/test';
import { newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Home as one workspace (Task 8, owner decision 8), against a RUNNING isolated
 * stack with its feed bridge up, nothing stubbed:
 *   - the bands are there in order, on the canvas, with no card frame around them;
 *   - the index strip, the breadth counts and the sector order equal what the
 *     stack's own bridge sends at that moment;
 *   - the watchlist's Manage goes to Research, where the list is edited;
 *   - the chart keeps its controls.
 * Screenshots in light and dark at desktop width, and at phone width.
 *
 * It compares the screen with whatever the stack's feed sends: real prices from the
 * bridge, or the made-up ones of `test-feed.mjs` in the nightly run.
 */

const BRIDGE = process.env.E2E_BRIDGE_URL || 'http://127.0.0.1:4610';

type Quote = { symbol: string; displayName: string; ltp: number | null; changePct: number | null };
type Snapshot = { marketOpen: boolean; indices: Quote[]; stocks: Quote[]; sectors?: Quote[] };

const fmtIn = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

test('Home is one workspace whose readings equal the bridge', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 1000 });

  await registerAndVerify(page, newPerson('homews'));
  await page.goto('/dashboard');
  await passDisciplineGate(page);

  const strip = page.getByRole('region', { name: 'Index overview' });
  await expect(strip).toContainText(/\d{1,3}(,\d{2,3})+\.\d{2}/, { timeout: 60_000 });

  // The bands, in order.
  const headings = await page.locator('main h2').allInnerTexts();
  const order = ['How many stocks rose', 'Market movers', 'Sectors, best to worst', 'Market overview', 'Watchlist', 'Market news', 'Your paper trades today'];
  expect(headings.filter((h) => order.includes(h))).toEqual(order);
  await expect(page.getByText('Market Alerts')).toHaveCount(0);

  // On the canvas: none of Home's sections sits inside a bordered, rounded card.
  const framed = await page.locator('main section').evaluateAll((els) =>
    els.filter((el) => {
      for (let p = el.parentElement; p && p.tagName !== 'MAIN'; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (parseFloat(cs.borderTopLeftRadius) >= 8 && parseFloat(cs.borderTopWidth) > 0 && parseFloat(cs.borderLeftWidth) > 0) return true;
      }
      return false;
    }).length,
  );
  expect(framed, 'sections inside a card frame').toBe(0);

  // What the bridge says right now.
  const snap = (await (await page.request.get(`${BRIDGE}/quotes`)).json()) as Snapshot;

  // Index strip: every index the bridge publishes, with its price.
  for (const q of snap.indices.filter((x) => x.ltp !== null).slice(0, 4)) {
    await expect(strip).toContainText(fmtIn(q.ltp as number));
  }

  // Breadth: the same counts as the bridge's stock universe.
  const moves = snap.stocks.map((s) => s.changePct).filter((v): v is number => typeof v === 'number');
  const up = moves.filter((v) => v > 0).length;
  const down = moves.filter((v) => v < 0).length;
  const flat = moves.filter((v) => v === 0).length;
  const breadth = page.getByTestId('home-breadth');
  await expect(breadth).toContainText(`${moves.length} F&O stocks with a price`);
  await expect(breadth).toContainText(`${up} up`);
  await expect(breadth).toContainText(`${flat} unchanged`);
  await expect(breadth).toContainText(`${down} down`);

  // Sectors: the bridge's sector indices, best first.
  const sectorSection = page.locator('section', { has: page.getByRole('heading', { name: 'Sectors, best to worst' }) });
  if (snap.sectors && snap.sectors.length > 0) {
    await expect(sectorSection).toContainText('NSE sector indices, change today');
    const known = snap.sectors.filter((s) => typeof s.changePct === 'number').sort((a, b) => (b.changePct as number) - (a.changePct as number));
    const shown = await sectorSection.locator('li span.text-right').allInnerTexts();
    const expected = known.map((s) => `${(s.changePct as number) > 0 ? '+' : ''}${(s.changePct as number).toFixed(2)}%`);
    expect(shown.slice(0, expected.length)).toEqual(expected);
  }

  // Movers: the top gainer is the bridge's top gainer.
  const gainers = snap.stocks.filter((s) => typeof s.changePct === 'number' && (s.changePct as number) > 0).sort((a, b) => (b.changePct as number) - (a.changePct as number));
  const movers = page.locator('section', { has: page.getByRole('heading', { name: 'Market movers' }) });
  if (gainers.length > 0) await expect(movers.locator('li').first()).toContainText(gainers[0].symbol);
  await movers.getByRole('tab', { name: 'Most traded' }).click();
  await expect(movers.getByRole('tab', { name: 'Most traded' })).toHaveAttribute('aria-selected', 'true');

  // The chart keeps its controls.
  const chart = page.locator('section', { has: page.getByRole('heading', { name: 'Market overview' }) });
  await expect(chart.getByRole('tablist', { name: 'Asset class' })).toBeVisible();
  await expect(chart.getByRole('tablist', { name: 'Chart range' })).toBeVisible();
  await expect(chart.getByRole('tab', { name: 'Candlestick chart' })).toBeVisible();

  // The header names the price time.
  await expect(page.getByTestId('home-market-state')).toContainText(/Market (open|closed)\. (Prices as of|Last prices from) \d{1,2} \w{3}, \d{2}:\d{2} IST\./);

  await page.screenshot({ path: 'test-results/home-dark.png', fullPage: true });
  // <main> is the scroll container, so a full-page shot stops at the fold; scroll it for the lower bands.
  await page.locator('main').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/home-dark-lower.png' });
  await page.locator('main').evaluate((el) => el.scrollTo(0, 0));
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/home-light.png', fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/home-phone.png', fullPage: true });

  // Manage goes to Research, where symbols are added with the watchlist button.
  await page.setViewportSize({ width: 1440, height: 1000 });
  const watchlist = page.locator('section', { has: page.getByRole('heading', { name: 'Watchlist' }) });
  await watchlist.getByRole('link', { name: 'Manage' }).click();
  await expect(page).toHaveURL(/\/research/);
});
