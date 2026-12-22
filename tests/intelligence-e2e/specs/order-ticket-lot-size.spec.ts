import { expect, test } from '@playwright/test';
import { newPerson, passDisciplineGate, registerAndVerify } from './helpers';

const WEB = process.env.E2E_BASE_URL || 'http://localhost:3100';
/** A symbol this stack's own feed does not answer for, when it has one. */
const SILENT = process.env.E2E_SYMBOL_WITHOUT_META;

/**
 * The order ticket shows the exchange's lot size, or says it has none and
 * refuses the order. Against a RUNNING isolated stack, nothing stubbed: a feed
 * that answers for one symbol and stays silent for another shows both.
 */
test('the ticket shows the lot size its feed published', async ({ page, request }) => {
  const res = await request.get(`${WEB}/feed/instrument?symbol=RELIANCE`, { timeout: 15_000 });
  test.skip(!res.ok(), 'this stack has no contract details');
  const { instrument } = (await res.json()) as { instrument: { lotSize: number } };
  await registerAndVerify(page, newPerson('lotready'));
  await page.goto('/trade?symbol=RELIANCE');
  await passDisciplineGate(page);
  await expect(page.getByText(`1 lot = ${instrument.lotSize} ·`)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('button', { name: 'BUY · Paper' })).toBeEnabled();
});

test('the ticket stops waiting, says why, and places nothing', async ({ page }) => {
  test.skip(!SILENT, 'set E2E_SYMBOL_WITHOUT_META to a symbol the feed does not answer for');
  await registerAndVerify(page, newPerson('lotsilent'));
  const orders: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/sim/orders')) orders.push(r.url());
  });
  await page.goto(`/trade?symbol=${SILENT}`);
  await passDisciplineGate(page);
  await expect(page.getByText('Lot size not available.')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText('Contract details are not available, so this order cannot be placed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'BUY · Paper' })).toBeDisabled();
  // Trying again waits once more, and that wait ends too, within ten seconds.
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Loading lot size…')).toBeVisible();
  await expect(page.getByText('Lot size not available.')).toBeVisible({ timeout: 10_000 });
  expect(orders).toEqual([]);
});
