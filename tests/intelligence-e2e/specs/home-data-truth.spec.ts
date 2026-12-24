import { expect, test, type Locator } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Audit P0 (owner decision 2026-12-22): Home, the ticker and Markets never show
 * an invented price. Against a RUNNING isolated stack, nothing stubbed.
 *
 * E2E_FEED_STATE says which state the stack's own feed bridge is in, because
 * the journey checks the real thing rather than faking an outage:
 *   down  the bridge is stopped. Every card keeps its name and says "No price", one
 *         notice says live prices are unavailable, and no price, % or P&L
 *         digit appears anywhere a price would be.
 *   up    the bridge is running. The notice is gone and the cards carry the
 *         bridge's own values (live, or last session labelled closed). In the
 *         nightly run the feed is `test-feed.mjs`, whose values are made up.
 */
const FEED_STATE = process.env.E2E_FEED_STATE;

/** Instrument names that themselves contain digits; removed before the digit check. */
const NAMES_WITH_DIGITS = [/NIFTY 50/g, /NIFTY NEXT 50/g, /NIFTY 100/g, /NIFTY 200/g, /NIFTY 500/g];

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

    // A stock on a list, so that Home is the full page and not the first-day one.
    const headers = { Authorization: `Bearer ${await accessToken(page)}` };
    const { lists } = (await (await page.request.get(`${API}/watchlists`, { headers })).json()) as { lists: Array<{ id: string }> };
    expect((await page.request.post(`${API}/watchlists/${lists[0]!.id}/items`, { headers, data: { items: [{ symbol: 'RELIANCE', name: 'Reliance Industries' }] } })).status()).toBe(201);

    await page.goto('/dashboard');
    await passDisciplineGate(page);
    const cards = page.getByRole('region', { name: 'Index overview' });
    await expect(cards).toBeVisible({ timeout: 60_000 });
    const ticker = page.getByLabel('Market index prices');

    if (FEED_STATE === 'down') {
      // The feed hook waits out a grace period before declaring the bridge unreachable.
      await expect(page.getByTestId('feed-unavailable')).toContainText('Live prices are unavailable', { timeout: 60_000 });
      await expect(ticker).toContainText('Prices unavailable');
      await expect(page.getByTestId('home-market-state')).toHaveText('Live prices are unavailable right now.');
      for (const name of ['NIFTY 50', 'Bank Nifty', 'Sensex', 'Fin Nifty']) await expect(cards.getByText(name, { exact: true })).toBeVisible();
      await expect(cards).toContainText('No price');
      expect(await digitsOutsideNames(cards), 'index cards').toBe('');
      expect(await digitsOutsideNames(ticker), 'ticker').toBe('');
      await expect(page.getByRole('list', { name: 'My watchlist' })).toContainText('No price');
      expect(await digitsOutsideNames(page.getByRole('list', { name: 'My watchlist' })), 'watchlist').toBe('');
      expect(await digitsOutsideNames(page.getByRole('list', { name: 'Sectors, best first' })), 'sectors').toBe('');
      expect(await digitsOutsideNames(page.getByTestId('home-breadth')), 'breadth').toBe('');
      await expect(page.getByText('so nothing can be ranked')).toBeVisible();

      // Markets: the dated columns of the exchange file stay, with their date; prices are dashes.
      await page.goto('/markets?cat=indices');
      await expect(page.getByTestId('feed-unavailable')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('nse-indices-as-of')).toContainText('21 Jul 2026');
      for (const name of ['Indices', 'Stocks', 'Commodities']) {
        await page.getByRole('button', { name, exact: true }).click();
        const rows = page.getByRole('table', { name }).getByRole('row');
        await expect(rows.nth(1)).toBeVisible();
        for (let i = 1; i <= 5; i += 1) await expect(rows.nth(i).getByRole('cell').nth(name === 'Stocks' ? 1 : 0), `${name} ${i}`).toHaveText('–');
      }
      for (const path of ['/markets/map', '/markets/performance', '/markets/scans']) {
        await page.goto(path);
        await expect(page.locator('main'), path).toContainText(/not available right now|unavailable right now/, { timeout: 60_000 });
      }
    } else {
      await expect(ticker).toContainText(/Market (live|closed)/, { timeout: 60_000 });
      await expect(page.getByTestId('feed-unavailable')).toHaveCount(0);
      await expect(cards).toContainText(/\d{1,3}(,\d{2,3})+\.\d{2}/);

      // Markets: an index the bridge carries shows its real price, one it does not carry a dash.
      await page.goto('/markets?cat=indices');
      await expect(page.getByTestId('nse-indices-as-of')).toContainText('21 Jul 2026', { timeout: 60_000 });
      const index = (name: string) => page.getByRole('table', { name: 'Indices' }).getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
      await expect(index('NIFTY 50').getByRole('cell').first()).toHaveText(/\d{1,3}(,\d{2,3})+\.\d{2}/, { timeout: 60_000 });
      await expect(index('NIFTY 200').getByRole('cell').first()).toHaveText('–');
      await expect(page.getByTestId('feed-unavailable')).toHaveCount(0);
    }
  });
});
