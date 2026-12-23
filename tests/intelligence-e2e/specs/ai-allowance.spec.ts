import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The daily AI allowance (owner decisions 2026-12-22: Free is 5 requests and
 * 40,000 tokens a day). Against a RUNNING isolated stack with a REAL model
 * provider configured on the API: nothing stubbed, no scripted model.
 *
 * It proves, for a new Free customer:
 *   - Tara's panel shows what the server says is left (5 of 5);
 *   - an answered question spends one, and the line follows the server;
 *   - deterministic answers ("what can you do?") spend nothing;
 *   - once the five are spent, Tara says so with the reset time instead of
 *     answering, and `POST /ai/ask` answers 429 `ai_quota_exhausted`.
 *
 * Each question is a real model call, so this journey costs a few thousand
 * tokens per question on whichever provider the stack is configured with.
 */
test('a Free customer gets five AI questions a day, and Tara says when they are spent', async ({ page }) => {
  test.setTimeout(480_000);
  const person = newPerson('allowance');
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  const auth = { Authorization: `Bearer ${token}` };

  await page.goto('/dashboard');
  await passDisciplineGate(page);

  const box = page.getByRole('textbox', { name: /^Message / });
  if (!(await box.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: /^Ask / }).last().click();
  }
  await expect(box).toBeVisible();
  const line = page.getByTestId('ai-usage-line');
  await expect(line).toHaveText('5 of 5 AI questions left today. Resets at midnight IST.');

  // Deterministic: answered without the model, so nothing is spent.
  const capability = await page.request.post(`${API}/ai/ask`, { headers: auth, data: { text: 'What can you do?' } });
  expect(capability.status()).toBe(201);
  expect((await (await page.request.get(`${API}/ai/usage`, { headers: auth })).json()).requests.used).toBe(0);

  // One real question through the panel.
  await box.fill('What does India VIX measure?');
  await box.press('Enter');
  await expect(line).toHaveText(/^4 of 5 AI questions left today/, { timeout: 150_000 });

  // Spend the rest through the API (each one a real model call).
  for (const q of [
    'Explain what open interest tells me about BANKNIFTY?',
    'How do FII flows usually affect NIFTY?',
    'What does a rising put-call ratio usually indicate?',
    'How did the IT sector do in the last session?',
  ]) {
    const res = await page.request.post(`${API}/ai/ask`, { headers: auth, data: { text: q }, timeout: 150_000 });
    expect(res.status(), await res.text()).toBe(201);
  }

  const refused = await page.request.post(`${API}/ai/ask`, { headers: auth, data: { text: 'Why is NIFTY moving today?' } });
  expect(refused.status()).toBe(429);
  const body = await refused.json();
  expect(body).toMatchObject({ code: 'ai_quota_exhausted', metric: 'requests', limit: 5, used: 5 });
  expect(typeof body.resetsAt).toBe('string');

  // In the panel: Tara says the day's questions are used and when they reset.
  await box.fill('Why is BANKNIFTY moving today?');
  await box.press('Enter');
  await expect(page.getByText(/You've used all 5 of today's AI questions\. It resets at 12:00\s?am IST/i)).toBeVisible({
    timeout: 60_000,
  });
  await expect(line).toHaveText(/^0 of 5 AI questions left today/);
});
