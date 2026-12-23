import { expect, test } from '@playwright/test';
import { newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Depth never shows an invented order book. Against a RUNNING isolated stack,
 * nothing stubbed; it holds whether the stack's feed is up or down, because
 * StartOva receives no order book in either state.
 */
test('the Depth tab says there is no order book and shows no price ladder', async ({ page }) => {
  await registerAndVerify(page, newPerson('depthtruth'));

  for (const symbol of ['NIFTY', 'RELIANCE']) {
    await page.goto(`/trade?symbol=${symbol}&view=depth`);
    await passDisciplineGate(page);
    const notice = page.getByRole('status').filter({ hasText: 'Market depth is not available' });
    await expect(notice).toBeVisible({ timeout: 90_000 });
    // The old ladder drew these for every instrument.
    await expect(page.getByText('23,880.50')).toHaveCount(0);
    await expect(page.getByText('23,881.00')).toHaveCount(0);
  }
});
