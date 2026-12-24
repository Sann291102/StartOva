import { expect, test } from '@playwright/test';
import { newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Audit P0 (owner decision 2026-12-22): the option chain, the strategy picker
 * and the landing plans never show invented data. Against a RUNNING isolated
 * stack, nothing stubbed.
 *
 * E2E_FEED_STATE says which state the stack's own feed bridge is in:
 *   down  the bridge is stopped. The option chain says it is unavailable and
 *         lists no strikes; the strategy picker offers no expiry and cannot
 *         apply.
 *   up    the bridge is running. Expiry tabs are Dhan's real dates.
 * The landing checks run in either state.
 */
const FEED_STATE = process.env.E2E_FEED_STATE;

test('the landing plans list only what is sold, and Free is "Free"', async ({ page }) => {
  await page.goto('/');
  const plans = page.locator('#pricing, section').filter({ hasText: 'StartOva Intelligence' }).filter({ hasText: 'No card required' }).first();
  await expect(plans).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Demo Pass')).toHaveCount(0);
  await expect(plans).not.toContainText('$0');
  await expect(plans.getByText('Free', { exact: true }).first()).toBeVisible();
});

test('the landing page promises nothing the product does not do', async ({ page }) => {
  await page.goto('/');
  const body = page.locator('body');
  await expect(body).toContainText('Paper trading with ₹10,00,000 of practice money', { timeout: 60_000 });
  // No daily paper-order limit is enforced, and nothing grants free lifetime learning.
  await expect(body).not.toContainText(/paper (order )?executions a day/i);
  await expect(body).not.toContainText(/lifetime free/i);
  // Agents do place simulated orders, so the page may only rule out real ones.
  await expect(body).toContainText('An agent can trade only on paper');
  await expect(body).not.toContainText(/no AI in (this|the) system can place(?! a real order)/i);
  // Payments are on.
  await expect(body).not.toContainText(/payments (are not|aren.t) switched on/i);
});

test.describe('option chain and strategy picker', () => {
  test.skip(!FEED_STATE, 'set E2E_FEED_STATE=down (bridge stopped) or up (bridge running)');

  test('with the feed bridge in the stated state', async ({ page }) => {
    test.setTimeout(240_000);
    await registerAndVerify(page, newPerson('tradetruth'));

    await page.goto('/trade?symbol=NIFTY&view=optionChain');
    await passDisciplineGate(page);

    if (FEED_STATE === 'down') {
      await expect(page.getByTestId('option-chain-unavailable')).toContainText('cannot be loaded right now', { timeout: 90_000 });
      // No invented ladder: no strike table, no expiry tabs, no stat tiles.
      await expect(page.getByRole('columnheader', { name: 'Strike' })).toHaveCount(0);
      await expect(page.getByRole('group', { name: 'Expiry' })).toHaveCount(0);
      await expect(page.getByText(/max pain/i)).toHaveCount(0);

      await page.goto('/learning/strategies');
      await page.getByRole('button', { name: /^Draw it on a chart: / }).first().click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByTestId('expiries-unavailable')).toBeVisible({ timeout: 60_000 });
      await expect(dialog.getByRole('button', { name: 'Draw it' })).toBeDisabled();
      await expect(dialog.getByLabel('Expiry')).toHaveCount(0);
    } else {
      // Real expiries: each tab is a date label from Dhan's list ("29 Dec").
      const tabs = page.getByRole('group', { name: 'Expiry' }).getByRole('button');
      await expect(tabs.first()).toHaveText(/^\d{1,2} [A-Z][a-z]{2}$/, { timeout: 90_000 });
      await expect(page.getByRole('region', { name: /^Option chain of NIFTY/ })).toBeVisible({ timeout: 90_000 });
      await expect(page.getByTestId('option-chain-unavailable')).toHaveCount(0);

      await page.goto('/learning/strategies');
      await page.getByRole('button', { name: /^Draw it on a chart: / }).first().click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: 'Draw it' })).toBeEnabled({ timeout: 60_000 });
      await expect(dialog.getByLabel('Expiry').locator('option').first()).toHaveText(/^\d{1,2} [A-Z][a-z]{2}$/);
    }
  });
});
