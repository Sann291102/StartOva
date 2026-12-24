import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * An announcement goes out only after the operator has seen it and who it
 * reaches. Against a RUNNING isolated stack, nothing stubbed: the confirmed
 * send really writes to the accounts of that throwaway database. Email is never
 * chosen here.
 *
 *   E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD  a throwaway operator on that stack
 */
const ADMIN = process.env.E2E_ADMIN_URL || 'http://localhost:3101';
const OP_EMAIL = process.env.E2E_OPERATOR_EMAIL ?? '';
const OP_PASSWORD = process.env.E2E_OPERATOR_PASSWORD ?? '';

test('a broadcast is previewed, can be cancelled, and is sent only when confirmed', async ({ page, browser, request }) => {
  test.skip(!OP_EMAIL || !OP_PASSWORD, 'E2E_OPERATOR_EMAIL / E2E_OPERATOR_PASSWORD not set');
  const customer = await (await browser.newContext()).newPage();
  await registerAndVerify(customer, newPerson('broadcast'));
  const headers = { Authorization: `Bearer ${await accessToken(customer)}` };

  // Counting recipients is for operators only.
  expect((await request.get(`${API}/admin/notifications/broadcast/recipients`)).status()).toBe(401);
  expect([401, 403]).toContain((await request.get(`${API}/admin/notifications/broadcast/recipients`, { headers })).status());

  await page.goto(`${ADMIN}/login`);
  await page.locator('input[type="email"]').fill(OP_EMAIL);
  await page.locator('input[type="password"]').fill(OP_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.goto(`${ADMIN}/messages`);

  const sends: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/notifications/broadcast')) sends.push(r.url());
  });
  const title = `Test announcement ${randomUUID().slice(0, 8)}`;
  const received = async () => (await (await request.get(`${API}/notifications?limit=100`, { headers })).text()).includes(title);

  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Message', { exact: true }).fill('Written by an automated check on a throwaway stack.');
  await page.getByRole('button', { name: 'Preview' }).click();
  const confirm = page.getByRole('group', { name: 'Confirm announcement' });
  await expect(confirm).toContainText(title);
  await expect(confirm).toContainText(/Goes to[\d,]+ of [\d,]+ customers?/);
  const send = confirm.getByRole('button', { name: /^Send to [\d,]+ customers?$/ });
  await send.click();
  const ask = page.getByRole('dialog', { name: /^Send to/ });
  await expect(ask).toContainText(/\d+ accounts? will get this notification\. No email will be sent\./);

  await ask.getByRole('button', { name: 'Go back' }).click();
  await expect(page.getByLabel('Title')).toHaveValue(title);
  expect(sends).toEqual([]);
  expect(await received()).toBe(false);

  // It asks for a reason and for the number itself, so nobody sends by a slip.
  await send.click();
  const promised = Number((await ask.innerText()).match(/(\d+) accounts?/)![1]);
  const go = ask.getByRole('button', { name: /^Send to/ });
  await ask.getByLabel('Reason').fill('Journey of the console');
  await expect(go).toBeDisabled();
  await ask.getByLabel(/^Type/).fill(String(promised));
  await go.click();
  await expect(page.getByText(`Sent to ${promised} account${promised === 1 ? '' : 's'}.`)).toBeVisible({ timeout: 60_000 });
  expect(sends).toHaveLength(1);
  expect(await received()).toBe(true);
  await expect(page.getByRole('table', { name: 'Sent before' }).getByRole('row').filter({ hasText: title })).toContainText(OP_EMAIL);
});
