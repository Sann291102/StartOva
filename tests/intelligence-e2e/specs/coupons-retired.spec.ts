import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Audit P0-2 (owner decision 2026-12-22): the two public setup codes are
 * retired. Against a RUNNING isolated stack, nothing stubbed, it proves:
 *   - no customer screen offers a code box or shows a pre-filled code;
 *   - the server refuses both retired codes in every spelling people used,
 *     grants nothing, and still answers 401 when signed out.
 */
const RETIRED = ['HashtagStartOvaSetup100', '#hashtagstartovasetup100', 'StartOvaSetup100', '  startovasetup100  '];

test('the retired setup codes are gone from the screens and refused by the server', async ({ page }) => {
  test.setTimeout(180_000);
  const person = newPerson('coupons');
  await registerAndVerify(page, person);
  const token = await accessToken(page);

  // Each screen's own content is waited for, so the absence checks run on the rendered page.
  const screens: Array<[string, (p: typeof page) => ReturnType<typeof page.getByText>]> = [
    ['/settings/subscription', (p) => p.getByText('Not available here')],
    ['/intelligence/plans', (p) => p.getByTestId('intelligence-plans')],
    // A customer without the plan is sent from /sentinel to the plans.
    ['/sentinel', (p) => p.getByTestId('intelligence-plans')],
  ];
  for (const [path, anchor] of screens) {
    await page.goto(path);
    await passDisciplineGate(page);
    await expect(anchor(page), path).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Have a code\?|Redeem an access code/i), path).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Redeem/ }), path).toHaveCount(0);
    expect(await page.content(), path).not.toMatch(/StartOvaSetup100/i);
  }

  for (const code of RETIRED) {
    const res = await page.request.post(`${API}/entitlements/redeem`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { code },
    });
    expect(res.status(), code).toBe(400);
  }
  const me = await page.request.get(`${API}/entitlements/me`, { headers: { Authorization: `Bearer ${token}` } });
  expect(((await me.json()) as { capabilities: string[] }).capabilities).not.toContain('sentinel');

  const anon = await page.request.post(`${API}/entitlements/redeem`, { data: { code: RETIRED[0] } });
  expect(anon.status()).toBe(401);
});
