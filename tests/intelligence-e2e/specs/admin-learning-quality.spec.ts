import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Task 4D (Learning question quality, admin console), against a RUNNING
 * isolated stack: admin console E2E_ADMIN_URL (default http://localhost:3101)
 * proxying to the API on 4100. Nothing is stubbed.
 *
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD  a throwaway operator on that stack
 *
 * It proves: anonymous and customer callers are refused at the API and the
 * console proxy needs an operator session; an operator reaches the page from
 * the sidebar; the totals and rows are the API's own; a template's sample
 * question shows its answer; and no learner is named anywhere in the reply.
 */
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

test.describe('Learning question quality (admin only)', () => {
  test('guards: anonymous 401, a customer refused, the console proxy needs a session', async ({ page, request }) => {
    expect((await request.get(`${API}/admin/learning-quality`)).status()).toBe(401);
    await registerAndVerify(page, newPerson('lq-guard'));
    const token = await accessToken(page);
    const customer = await request.get(`${API}/admin/learning-quality`, { headers: { Authorization: `Bearer ${token}` } });
    expect([401, 403]).toContain(customer.status());
    const proxyAnon = await request.get(`${ADMIN}/api/proxy/learning-quality?days=30`, { maxRedirects: 0 });
    expect([307, 401]).toContain(proxyAnon.status());
  });

  test('an operator sees per-template quality from the API, with a sample question and its answer', async ({ page }) => {
    test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');
    test.setTimeout(180_000);

    await page.goto(`${ADMIN}/login`);
    await page.locator('input[type="email"]').fill(OP_EMAIL);
    await page.locator('input[type="password"]').fill(OP_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));

    // Reachable from the navigation, not only by URL; the first load is the 30-day window.
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/proxy/learning-quality?days=30') && r.request().method() === 'GET', { timeout: 90_000 }),
      page.getByRole('link', { name: 'Question quality' }).first().click(),
    ]);
    expect(res.status()).toBe(200);
    const data = await res.json();
    await page.waitForURL(/\/learning-platform$/);
    await expect(page.getByTestId('learning-quality')).toBeVisible();

    // Aggregates only.
    expect(JSON.stringify(data)).not.toMatch(/@example\.com|"userId"|"email"/);
    expect(data.windowDays).toBe(30);
    expect(data.templates.length).toBe(data.totals.templates);

    const totals = page.getByTestId('lq-totals');
    await expect(totals).toContainText(data.totals.answers.toLocaleString('en-IN'));
    await expect(totals).toContainText(`${data.totals.toLookAt} of ${data.totals.templates}`);
    await expect(page.getByTestId('lq-row')).toHaveCount(data.templates.length);

    // A row opens its sample: the question, exactly one marked answer for option formats, and the gate result.
    const withOptions = data.templates.find((t: { sample: { options?: unknown[] } | null }) => t.sample?.options?.length);
    expect(withOptions).toBeTruthy();
    await page.locator(`[data-testid="lq-row"][data-template="${withOptions.templateId}"]`).click();
    const sample = page.getByTestId('lq-sample');
    await expect(sample).toBeVisible();
    await expect(sample).toContainText(withOptions.sample.prompt.slice(0, 40));
    await expect(sample.locator('li[data-correct="true"]')).toHaveCount(1);
    await expect(sample).toContainText('Refused by the check');

    // Another window is a new read with the same shape.
    const [res7] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/proxy/learning-quality?days=7')),
      page.getByRole('button', { name: '7d' }).click(),
    ]);
    expect(res7.status()).toBe(200);
    expect((await res7.json()).windowDays).toBe(7);

    // Read-only: nothing on the page writes.
    await expect(page.getByTestId('learning-quality').getByRole('button', { name: /delete|disable|retire|edit|save/i })).toHaveCount(0);
  });
});
