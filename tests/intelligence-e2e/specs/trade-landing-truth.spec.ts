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
      // The chart panel's own connection notice or the chain tab's: either way
      // it says the chain is missing instead of drawing one.
      await expect(page.getByText(/Option chain not connected|No live option chain for NIFTY/).first()).toBeVisible({ timeout: 90_000 });
      // No invented ladder: no strike table, no expiry tabs, no stat tiles.
      await expect(page.getByRole('columnheader', { name: 'Strike' })).toHaveCount(0);
      await expect(page.getByRole('tablist', { name: 'Expiry' })).toHaveCount(0);
      await expect(page.getByText('Max Pain')).toHaveCount(0);

      await page.goto('/learning/strategies');
      await page.getByRole('button', { name: /^See .* on a chart$/ }).first().click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByTestId('expiries-unavailable')).toBeVisible({ timeout: 60_000 });
      await expect(dialog.getByRole('button', { name: 'Show on chart' })).toBeDisabled();
      await expect(dialog.locator('option')).toHaveCount(0);
    } else {
      // Real expiries: each tab is a date label from Dhan's list ("29 Dec").
      const tabs = page.getByRole('tablist', { name: 'Expiry' }).getByRole('tab');
      await expect(tabs.first()).toHaveText(/^\d{1,2} [A-Z][a-z]{2}$/, { timeout: 90_000 });
      await expect(page.getByText(/Live from Dhan's Option Chain API for NIFTY/)).toBeVisible({ timeout: 90_000 });
      await expect(page.getByTestId('option-chain-unavailable')).toHaveCount(0);

      await page.goto('/learning/strategies');
      await page.getByRole('button', { name: /^See .* on a chart$/ }).first().click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: 'Show on chart' })).toBeEnabled({ timeout: 60_000 });
      await expect(dialog.locator('option').first()).toHaveText(/^\d{1,2} [A-Z][a-z]{2}$/);
    }
  });
});
