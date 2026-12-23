import { expect, test, type Page } from '@playwright/test';
import { accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Who has accepted the Terms, against a RUNNING isolated stack without an SMS
 * provider (the API then answers with the code). Nothing is stubbed. It proves:
 *   - a person who joins by phone is asked once, before the workspace opens, and
 *     cannot continue without ticking the box;
 *   - the server records it, and neither a reload nor the next sign-in asks again;
 *   - a person who accepted in the e-mail form is never asked.
 */
const gate = (page: Page) => page.getByRole('dialog', { name: 'Before you start' });

test('a phone account accepts the Terms once', async ({ page, request, baseURL }) => {
  // A number nobody has: +91 99999 and five random digits.
  const phone = `+9199999${String(Math.floor(Math.random() * 100_000)).padStart(5, '0')}`;
  const signIn = async () => {
    const asked = await request.post(`${baseURL}/api/auth/phone/request`, { data: { phone } });
    expect(asked.status(), await asked.text()).toBeLessThan(300);
    const { devCode } = (await asked.json()) as { devCode: string };
    // Like coming back from Google: the token is in a cookie of this browser, the address has the number.
    const done = await page.request.post(`${baseURL}/api/auth/phone/verify`, { headers: { 'X-Session': 'new' }, data: { phone, code: devCode } });
    expect(done.status(), await done.text()).toBeLessThan(300);
    const { sessionId } = (await done.json()) as { sessionId: string };
    await page.goto(`/auth/callback#session=${sessionId}`);
  };

  await signIn();
  await expect(gate(page)).toBeVisible();
  const accept = gate(page).getByRole('button', { name: 'Accept and continue' });
  await expect(accept).toBeDisabled();
  await expect(gate(page).getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/legal/terms');
  await page.screenshot({ path: 'test-results/terms-consent.png' });

  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await request.post(`${baseURL}/api/auth/terms/accept`, { headers, data: { acceptTerms: false } })).status()).toBe(400);

  await gate(page).getByRole('checkbox').check();
  await accept.click();
  await expect(gate(page)).toHaveCount(0);
  expect(((await (await request.get(`${baseURL}/api/auth/me`, { headers })).json()) as { termsAccepted: boolean }).termsAccepted).toBe(true);

  await page.reload();
  await passDisciplineGate(page);
  await expect(page.getByRole('link', { name: 'Portfolio' }).first()).toBeVisible();
  await expect(gate(page)).toHaveCount(0);

  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await signIn();
  await expect(page.getByRole('link', { name: 'Portfolio' }).first()).toBeVisible();
  await expect(gate(page)).toHaveCount(0);
});

test('a person who accepted in the e-mail form is not asked', async ({ page }) => {
  await registerAndVerify(page, newPerson('terms'));
  await page.goto('/dashboard');
  await passDisciplineGate(page);
  await expect(page.getByRole('link', { name: 'Portfolio' }).first()).toBeVisible();
  await expect(gate(page)).toHaveCount(0);
});
