import { expect, test, type Locator, type Page } from '@playwright/test';
import { newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Audit P0 (owner decision 2026-12-22): Home, the ticker and Markets never show
 * an invented price. Against a RUNNING isolated stack, nothing stubbed.
 *
 * E2E_FEED_STATE says which state the stack's own feed bridge is in, because
 * the journey checks the real thing rather than faking an outage:
 *   down  the bridge is stopped. Every card keeps its name and shows "—", one
 *         notice says live prices are unavailable, and no price, % or P&L
 *         digit appears anywhere a price would be.
 *   up    the bridge is running. The notice is gone and the cards carry the
 *         bridge's own values (live, or last session labelled closed). In the
 *         nightly run the feed is `test-feed.mjs`, whose values are made up.
 */
const FEED_STATE = process.env.E2E_FEED_STATE;

/** Instrument names that themselves contain digits; removed before the digit check. */
const NAMES_WITH_DIGITS = [/NIFTY 50/g, /NIFTY NEXT 50/g, /NIFTY 100/g, /NIFTY 200/g, /NIFTY 500/g];

/** The whole section (or card) whose <h2> title matches: it is the title's grandparent. */
function cardTitled(page: Page, title: RegExp): Locator {
  return page.getByRole('heading', { name: title }).locator('xpath=../..');
}

async function digitsOutsideNames(locator: Locator): Promise<string> {
  let text = await locator.innerText();
  for (const name of NAMES_WITH_DIGITS) text = text.replace(name, '');
  return (text.match(/[^\n]*\d[^\n]*/g) ?? []).join(' | ');
}

test.describe('Home, ticker and Markets show only real prices', () => {
  test.skip(!FEED_STATE, 'set E2E_FEED_STATE=down (bridge stopped) or up (bridge running)');

  test('with the feed bridge in the stated state', async ({ page }) => {
    test.setTimeout(240_000);
    const person = newPerson('hometruth');
    await registerAndVerify(page, person);

    await page.goto('/dashboard');
    await passDisciplineGate(page);
    const indexStrip = page.getByRole('region', { name: 'Index overview' });
    await expect(indexStrip).toBeVisible({ timeout: 60_000 });
    const ticker = page.getByLabel('Market index prices');

    // The removed Market Alerts card stays removed, whatever the feed does.
    await expect(page.getByText('Market Alerts')).toHaveCount(0);

    if (FEED_STATE === 'down') {
      // The feed hook waits out a grace period before declaring the bridge unreachable.
      await expect(page.getByTestId('feed-unavailable')).toHaveCount(1, { timeout: 60_000 });
      await expect(page.getByTestId('feed-unavailable')).toContainText('Live prices are unavailable');
      await expect(ticker).toContainText('Prices unavailable');

      // Names stay; values are dashes.
      for (const name of ['NIFTY 50', 'NIFTY Bank', 'BSE Sensex', 'Fin Nifty', 'India VIX']) {
        await expect(indexStrip.getByText(name, { exact: true })).toBeVisible();
      }
      expect(await digitsOutsideNames(indexStrip), 'index cards').toBe('');
      expect(await digitsOutsideNames(ticker), 'ticker').toBe('');

      const watchlist = cardTitled(page, /^Watchlist/);
      await expect(page.getByText('Reliance Ind.').first()).toBeVisible();
      expect(await digitsOutsideNames(watchlist), 'watchlist').toBe('');

      await expect(page.getByText('Gainers and losers appear when live prices are available.')).toBeVisible();
      const sectors = cardTitled(page, /^Sectors, best to worst/);
      await expect(sectors.getByText('IT', { exact: true })).toBeVisible();
      expect(await digitsOutsideNames(sectors), 'sectors').toBe('');
      expect(await digitsOutsideNames(page.getByTestId('home-breadth')), 'breadth').toBe('');
      await expect(page.getByTestId('home-market-state')).toHaveText('Live market data is unavailable right now.');

      // Markets: Indices keeps the dated NSE columns, captioned, but Current and % Chg are dashes.
      await page.goto('/markets?cat=indices');
      await expect(page.getByTestId('feed-unavailable')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('nse-indices-as-of')).toContainText('21 Jul 2026');
      const firstRows = page.locator('table tbody tr').filter({ hasNotText: 'No indices match' });
      await expect(firstRows.first()).toBeVisible();
      for (let i = 0; i < 5; i += 1) {
        const cells = firstRows.nth(i).locator('td');
        await expect(cells.nth(1), `index row ${i} current`).toHaveText('—');
        await expect(cells.nth(2), `index row ${i} % chg`).toHaveText('—');
      }

      // Stocks and Commodities: names with dashes, no prices.
      for (const tab of ['Stocks', 'Commodities']) {
        await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
        // A quote row is the <li> holding the fixed-width price column.
        const sample = page.locator('li:has(> div.w-24)');
        await expect(sample.first()).toBeVisible();
        const n = Math.min(await sample.count(), 10);
        for (let i = 0; i < n; i += 1) {
          await expect(sample.nth(i).locator('div.w-24'), `${tab} row ${i}`).toHaveText('—');
        }
      }
    } else {
      // Bridge running: no unavailable notice; real numbers from the bridge.
      await expect(ticker).toContainText(/MARKET (LIVE|CLOSED)/, { timeout: 60_000 });
      await expect(page.getByTestId('feed-unavailable')).toHaveCount(0);
      await expect(indexStrip).toContainText(/\d{1,3}(,\d{2,3})+\.\d{2}/);

      // Markets: an index the bridge carries shows its real price in Current.
      await page.goto('/markets?cat=indices');
      await expect(page.getByTestId('nse-indices-as-of')).toContainText('21 Jul 2026', { timeout: 60_000 });
      // The name cell also holds the live dot, so match the cell text from its start.
      const nifty = page.locator('table tbody tr').filter({ has: page.locator('td').first().filter({ hasText: /^NIFTY 50\b(?! ?\d)/ }) }).first();
      await expect(nifty.locator('td').nth(1)).toHaveText(/\d{1,3}(,\d{2,3})+\.\d{2}/, { timeout: 60_000 });
      await expect(page.getByTestId('feed-unavailable')).toHaveCount(0);
    }
  });
});
