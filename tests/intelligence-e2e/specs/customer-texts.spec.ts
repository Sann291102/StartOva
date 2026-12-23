import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/** A configuration name, such as an environment variable. */
const CONFIG_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;

/**
 * What a customer reads is true and written for them. Against a RUNNING
 * isolated stack, nothing stubbed. The research check matters most on a stack
 * with no company-data key, which is where the raw setting name used to show.
 */
test('Backtesting, Help and Research speak to the customer', async ({ page, request }) => {
  await registerAndVerify(page, newPerson('texts'));
  const token = await accessToken(page);

  await page.goto('/backtesting');
  await passDisciplineGate(page);
  await expect(page.getByText('You cannot run a backtest from the website yet')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('main').first()).not.toContainText('repository');

  await page.goto('/settings/help');
  await expect(page.getByText('Contact support')).toBeVisible({ timeout: 60_000 });
  expect(await page.locator('main').first().innerText()).not.toMatch(CONFIG_NAME);

  const res = await request.get(`${API}/research/RELIANCE?period=annual`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(200);
  const reasons = [...(await res.text()).matchAll(/"reason":"([^"]*)"/g)].map((m) => m[1]);
  for (const reason of reasons) expect(reason).not.toMatch(CONFIG_NAME);

  await page.goto('/research?symbol=RELIANCE');
  await expect(page.locator('main').first()).toContainText('RELIANCE', { timeout: 60_000 });
  expect(await page.locator('main').first().innerText()).not.toMatch(CONFIG_NAME);
});
