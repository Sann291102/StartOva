import { expect, test } from '@playwright/test';

/**
 * Task 5F (feed reliability on the admin console), against a RUNNING isolated
 * stack: admin console E2E_ADMIN_URL (default http://localhost:3101) proxying
 * to the API on 4100, which probes the live-feed bridge. Nothing is stubbed:
 * the values are the bridge's own report, read through the API.
 *
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD  a throwaway operator on that stack
 *
 * It proves the console shows what the bridge reported (watchdog, instrument
 * list source, streaming option legs, REST limits), and shows "—" rather than
 * a healthy default for anything the bridge did not send.
 */
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

test('an operator sees the feed reliability signals the bridge reported', async ({ page }) => {
  test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');
  test.setTimeout(180_000);

  await page.goto(`${ADMIN}/login`);
  await page.locator('input[type="email"]').fill(OP_EMAIL);
  await page.locator('input[type="password"]').fill(OP_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));

  // The API probes the bridge every 30 s; wait for a report that carries the
  // Task 5 fields.
  let reported: Record<string, any> | null = null;
  for (let i = 0; i < 8 && !reported?.liveness; i++) {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/proxy/market-data/distribution') && r.request().method() === 'GET', { timeout: 60_000 }),
      i === 0 ? page.goto(`${ADMIN}/ai`) : page.reload(),
    ]);
    expect(res.status()).toBe(200);
    reported = (await res.json()).bridge?.reported ?? null;
    if (!reported?.liveness) await page.waitForTimeout(10_000);
  }
  expect(reported, 'the API has not probed the bridge yet').not.toBeNull();
  // No credential fingerprint reaches the console.
  expect(JSON.stringify(reported)).not.toMatch(/fingerprint/);

  const block = page.getByTestId('feed-reliability');
  await expect(block).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('feed-silence-reconnects')).toHaveText(String(reported!.liveness.silenceReconnects));
  if (reported!.scripMaster?.source === 'download') await expect(page.getByTestId('feed-scrip-master')).toHaveText('fresh download');
  if (reported!.scripMaster?.source === 'cache') await expect(page.getByTestId('feed-scrip-master')).toContainText('saved copy');
  await expect(page.getByTestId('feed-option-legs')).toHaveText(reported!.optionLegs ? String(reported!.optionLegs.streaming) : '—');
  const rest = page.getByTestId('feed-rest-budget');
  if (reported!.coordinator) await expect(rest).toContainText(/ok · \d+ rate-limit events|paused:/);
  else await expect(rest).toHaveText('—');
  await expect(page.getByTestId('feed-last-heard')).toContainText(/s ago|—/);
});
