import { expect, test, type Page } from '@playwright/test';
import { askTara, newPerson, openTara, passDisciplineGate, register } from './helpers';

/**
 * The Indian market day, on TEST DATA: a test stock of `tests/intelligence-e2e/test-feed.mjs`,
 * started with `many`, whose 5-minute candles run from 9:15 to 15:30 like those of the
 * exchange. Skipped when the stack has no such feed.
 */
const talk = (page: Page) => page.locator('[aria-live="polite"]').last();

test('hours, gaps, CPR and the day before come from the bars of the exchange', async ({ page, request }) => {
  const res = await request.get('/feed/candles?symbol=TESTONE&interval=5m&days=5').catch(() => null);
  const first = ((await res?.json().catch(() => null)) as { candles?: Array<{ timestamp: number }> } | null)?.candles?.[0];
  test.skip(!first || new Date(first.timestamp + 5.5 * 3_600_000).toISOString().slice(11, 16) !== '09:15', 'blocked by environment: no test feed with trading days');

  await register(page, newPerson('day'));
  await page.goto('/trade?symbol=TESTONE');
  await passDisciplineGate(page);
  await openTara(page);
  await askTara(page, 'switch the chart to 5m');
  await expect(page.getByText(/TESTONE · .*5m · [1-9]\d+ bars/)).toBeVisible({ timeout: 30_000 });

  for (const [ask, answer] of [
    ['Mark the first 30 minutes', /9:15 to 9:45 traded between [\d,.]+ and [\d,.]+/],
    ['How big was the gap?', /opened at [\d,.]+, (almost exactly at|[\d,.]+ (above|below)) the close before it/],
    ['Split the day for me', /the first hour covered [\d,.]+\./],
    ['Draw CPR', /The pivot is [\d,.]+ and the range is [\d,.]+ wide/],
    ['Mark yesterday’s high and low', /The day before, \d+ \w+: high [\d,.]+, low [\d,.]+/],
    ['Get my chart ready for today', /the first 30 minutes; VWAP of the day/],
  ] as const) {
    await askTara(page, ask);
    await expect(talk(page), ask).toContainText(answer, { timeout: 15_000 });
  }
  await expect(talk(page)).not.toContainText('Verification failed');
});
