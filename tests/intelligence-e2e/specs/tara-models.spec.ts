import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Who answers in Tara: locked for customers, open for admins. Against a RUNNING isolated stack whose API has a
 * deliberately wrong ANTHROPIC_API_KEY and no key for OpenAI and xAI. So "the key is not
 * accepted" is Anthropic's own answer, and nothing is stubbed.
 *
 * E2E_PG_CONTAINER is the throwaway database container: an admin is made there, as an
 * operator would. With a real key the same window shows "Works"; that run costs money
 * and is done by hand.
 */
const PG = process.env.E2E_PG_CONTAINER ?? 'startova-claude-modelchoice-pg';
const sql = (q: string) => execFileSync('docker', ['exec', PG, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'startova', '-d', 'startova', '-c', q]);
const makeAdmin = (email: string) => sql(`UPDATE "User" SET "isAdmin" = true WHERE email = '${email}'`);
/** What the plan will grant one day, given to one person. */
const openMajor = (email: string) => sql(`INSERT INTO "EntitlementOverride" (id, "userId", capability, granted, reason, "grantedBy") SELECT gen_random_uuid(), id, 'ai_major_models', true, 'e2e', 'e2e' FROM "User" WHERE email = '${email}'`);

async function openTara(page: Page) {
  await page.goto('/dashboard');
  await passDisciplineGate(page);
  const box = page.getByRole('textbox', { name: /^Message / });
  if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: /^Ask / }).last().click();
  await expect(box).toBeVisible();
  return box;
}

test('a customer sees the large models locked and cannot send one', async ({ page }) => {
  await registerAndVerify(page, newPerson('models-customer'));
  // Left in this browser by somebody else: it must not be sent either.
  await page.evaluate(() => localStorage.setItem('startova.tara.model', 'claude-opus-5-6'));
  await openTara(page);
  await expect(page.getByTestId('ai-usage-line')).toBeVisible();
  const button = page.getByTestId('tara-model-button'), rows = page.getByTestId('tara-model');
  await expect(button).toHaveText('Automatic');
  await button.click();
  await expect(page.getByTestId('tara-models')).toContainText('Premium plan');
  await expect(page.getByTestId('tara-models')).not.toContainText(/FreeLLMAPI|API_KEY/);
  await expect(page.locator('[data-testid="tara-model"][data-model="automatic"]').getByRole('button')).toBeEnabled();
  const locked = page.locator('[data-testid="tara-model"][data-state="locked"]');
  expect(await locked.count()).toBe((await rows.count()) - 1);
  for (const b of await locked.getByRole('button').all()) await expect(b).toBeDisabled();
  await page.screenshot({ path: 'test-results/tara-models-customer.png' });
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await (await page.request.get(`${API}/ai/models`, { headers })).json()).models.every((m: { state: string }) => m.state === 'locked')).toBe(true);
  for (const path of ['ask', 'chat']) expect((await page.request.post(`${API}/ai/${path}`, { headers, data: { text: 'Why is NIFTY weak today?', model: 'claude-opus-5-6' } })).status(), path).toBe(403);
  expect((await page.request.post(`${API}/ai/models/check`, { headers, data: { model: 'claude-opus-5-6' } })).status()).toBe(403);
  const sent = page.waitForRequest((r) => r.url().endsWith('/ai/chat'));
  const box = page.getByRole('textbox', { name: /^Message / });
  await box.fill('Why is NIFTY weak today?');
  await box.press('Enter');
  expect((await sent).postDataJSON()).not.toHaveProperty('model');
});

test('a customer with the right chooses a large model, and sees none of our settings', async ({ page }) => {
  const person = newPerson('models-premium');
  await registerAndVerify(page, person);
  openMajor(person.email);
  const box = await openTara(page), button = page.getByTestId('tara-model-button'), row = (id: string) => page.locator(`[data-testid="tara-model"][data-model="${id}"]`);
  await button.click();
  await expect(row('claude-haiku-5-5')).toHaveAttribute('data-state', 'ready');
  await expect(row('grok-4.7').getByRole('button')).toBeDisabled();
  await expect(page.getByTestId('tara-models')).not.toContainText(/FreeLLMAPI|API_KEY|Check/);
  await row('claude-haiku-5-5').getByRole('button').click();
  await expect(button).toHaveText('Claude Haiku 5.5');
  const sent = page.waitForRequest((r) => r.url().endsWith('/ai/chat'));
  await box.fill('Why is NIFTY weak today?');
  await box.press('Enter');
  expect((await sent).postDataJSON()).toMatchObject({ model: 'claude-haiku-5-5' });
  // The question went to the company, which does not know this key.
  await expect(page.getByText(/Claude Haiku 5\.5 did not answer/)).toBeVisible({ timeout: 90_000 });
});

test('an admin sees what works, chooses, and is told plainly when it does not', async ({ page }) => {
  const person = newPerson('models-admin');
  await registerAndVerify(page, person);
  makeAdmin(person.email);
  const box = await openTara(page), button = page.getByTestId('tara-model-button'), row = (id: string) => page.locator(`[data-testid="tara-model"][data-model="${id}"]`);
  await expect(button).toHaveText('Automatic');
  await button.click();
  await expect(row('claude-sonnet-5-6')).toHaveAttribute('data-state', 'untested');
  await expect(row('grok-4.7')).toHaveAttribute('data-state', 'no_key');
  await expect(row('grok-4.7').getByRole('button').first()).toBeDisabled();
  await expect(page.getByTestId('tara-models')).toContainText('XAI_API_KEY');
  await page.screenshot({ path: 'test-results/tara-models-window.png' });

  // A real question to the company, which does not know this key.
  await page.getByRole('button', { name: 'Check Claude Sonnet 5.6' }).click();
  await expect(row('claude-sonnet-5-6')).toContainText('Key not accepted', { timeout: 60_000 });
  await expect(row('claude-opus-5-6')).toHaveAttribute('data-state', 'untested');

  await row('claude-sonnet-5-6').getByRole('button').first().click();
  await expect(button).toHaveText('Claude Sonnet 5.6');
  await box.fill('Why is NIFTY weak today?');
  await box.press('Enter');
  await expect(page.getByText(/Claude Sonnet 5\.6 did not answer: the company did not accept the key\./)).toBeVisible({ timeout: 90_000 });
  await page.screenshot({ path: 'test-results/tara-models-answer.png' });

  // It is still chosen after a reload, and Automatic takes it back.
  await page.reload();
  await openTara(page);
  await expect(button).toHaveText('Claude Sonnet 5.6');
  await button.click();
  await row('automatic').getByRole('button').click();
  await expect(button).toHaveText('Automatic');
});

test('on a phone the window fits', async ({ page }) => {
  const person = newPerson('models-phone');
  await registerAndVerify(page, person);
  makeAdmin(person.email);
  // On a phone she covers the whole screen, so the trading rules are answered before she is opened.
  await page.goto('/dashboard');
  const rules = page.getByRole('dialog').filter({ hasText: 'Your trading rules' });
  await expect(rules).toBeVisible();
  await passDisciplineGate(page);
  await expect(rules).toBeHidden();
  await page.setViewportSize({ width: 375, height: 812 });
  await openTara(page);
  await page.getByTestId('tara-model-button').click();
  await expect(page.getByTestId('tara-models')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/tara-models-phone.png' });
});
