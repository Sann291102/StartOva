import { expect, test } from '@playwright/test';
import { API, accessToken, grantPlan, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Task 3C (Research → Structure), against a RUNNING isolated stack with
 * nothing stubbed:
 *   - Research shows the same evidence record the Intelligence screen shows
 *     (`GET /workstation/evidence/:symbol`), not a second calculation;
 *   - who may see it is the server's Intelligence access rule: without it,
 *     Research says so and links to the plans, and the route answers 403;
 *   - the record carries its freshness, and its chart link opens Intelligence
 *     on the same symbol.
 *
 * Whether the record holds a zone depends on the live scan and the Dhan
 * session, so the journey asserts the shape of whatever the server returned.
 */

test('Research structure is the Intelligence evidence record, behind the same access rule', async ({ page }) => {
  test.setTimeout(300_000);
  await registerAndVerify(page, newPerson('structure'));
  const token = await accessToken(page);
  const auth = { Authorization: `Bearer ${token}` };

  const before = (await (await page.request.get(`${API}/workstation/access`, { headers: auth })).json()) as { allowed: boolean; gate: string };
  test.skip(before.allowed && before.gate === 'off', 'The Intelligence gate is off on this stack, so everyone has access; nothing to lock.');

  // Without Intelligence: the route refuses and Research says why.
  expect(before.allowed).toBe(false);
  expect((await page.request.get(`${API}/workstation/evidence/RELIANCE`, { headers: auth })).status()).toBe(403);
  await page.goto('/research?symbol=RELIANCE&section=structure');
  await passDisciplineGate(page);
  const locked = page.getByTestId('research-structure-locked');
  await expect(locked).toBeVisible({ timeout: 90_000 });
  await expect(locked).toContainText('part of StartOva Intelligence');
  await expect(page.getByTestId('intel-evidence')).toHaveCount(0);

  // With Intelligence: the same record Intelligence shows.
  await grantPlan(page.request, token, 'intelligence');
  const res = await page.request.get(`${API}/workstation/evidence/RELIANCE`, { headers: auth });
  expect(res.status(), await res.text()).toBe(200);
  const evidence = (await res.json()) as { status: string; freshness?: { lastCandleAt: string | null; stale: boolean } };

  await page.reload();
  await passDisciplineGate(page);
  const section = page.getByTestId('research-structure');
  await expect(section).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('intel-evidence-title')).toContainText('RELIANCE');
  await expect(page.locator('[data-evidence="observation"]').first()).toBeVisible();

  if (evidence.status === 'disabled') {
    await expect(page.getByTestId('intel-evidence-disabled')).toBeVisible();
    return;
  }
  // Freshness as the server stated it: stale, a last candle time, or not scanned yet.
  const freshness = page.getByTestId('intel-evidence-freshness');
  await expect(freshness).toBeVisible();
  if (evidence.freshness?.stale) await expect(freshness).toContainText('Stale since');
  else if (evidence.freshness?.lastCandleAt) await expect(freshness).toContainText('Last closed candle');
  else await expect(freshness).toContainText('Not scanned yet');
  // No price-shaped number in the customer record (the Intelligence wording rule).
  await expect(page.getByTestId('intel-evidence-body')).not.toContainText(/\d[\d,]*\.\d{2}/);

  // The chart link opens Intelligence on the same symbol.
  const chart = page.getByTestId('intel-evidence-chart');
  await expect(chart).toHaveAttribute('href', '/intelligence?symbol=RELIANCE#intel-chart');
  await chart.click();
  await expect(page).toHaveURL(/\/intelligence\?symbol=RELIANCE/, { timeout: 60_000 });
  await passDisciplineGate(page);
  await expect(page.getByTestId('intel-evidence-title')).toContainText('RELIANCE', { timeout: 90_000 });
});
