import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * Checkout, order status and the billing part of Profile on a RUNNING isolated stack
 * where payments are off (no Stripe keys). Paying with Stripe's test cards is in
 * tests/billing-e2e, which needs test keys.
 */
test.use({ actionTimeout: 15_000 });

test('a billing address is checked, saved and used by checkout, and nothing can be paid while payments are off', async ({ page }) => {
  const catalog = (await (await page.request.get(`${API}/payments/catalog`)).json()) as { billingEnabled: boolean; items: Array<{ id: string; label: string; priceLabel: string }> };
  test.skip(catalog.billingEnabled, 'this stack takes payments');
  await registerAndVerify(page, newPerson('billing'));
  await page.goto('/profile#billing');
  await passDisciplineGate(page);

  await page.getByRole('button', { name: 'Add billing address' }).click();
  const form = page.getByRole('dialog').getByRole('form', { name: 'Billing address' });
  await expect(form.getByLabel('Country')).toHaveValue('IN');
  await form.getByLabel('Name').fill('Asha Rao');
  await form.getByLabel('Address line 1').fill('12 Test Street');
  await form.getByLabel('City').fill('Hyderabad');
  await form.getByLabel('State').fill('Telangana');
  await form.getByLabel('PIN code').fill('123');
  await form.getByRole('button', { name: 'Save address' }).click();
  await expect(form.getByText('Indian PIN code must be 6 digits.').first()).toBeVisible();
  await form.getByLabel('PIN code').fill('500001');
  await form.getByRole('button', { name: 'Save address' }).click();
  await expect(page.getByText('Billing address saved.')).toBeVisible();
  await expect(page.locator('#billing')).toContainText('Asha Rao, 12 Test Street, Hyderabad, Telangana 500001, IN');

  await page.goto('/checkout');
  const plans = page.getByRole('group', { name: 'Plan' });
  await expect(plans.getByRole('radio')).toHaveCount(catalog.items.length);
  const first = catalog.items[0]!;
  await plans.getByRole('radio').first().check();
  await expect(page).toHaveURL(new RegExp(`item=${first.id}`));
  const summary = page.getByRole('region', { name: '3. Summary' });
  await expect(summary).toContainText(first.label);
  await expect(summary).toContainText(first.priceLabel);
  await expect(page.getByText('12 Test Street, Hyderabad, Telangana 500001, IN')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Payments are not enabled' })).toBeDisabled();

  // An order that is not mine, or does not exist, is not shown.
  await page.goto('/checkout/orders/00000000-0000-4000-8000-000000000000');
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  await expect(page.getByText("You're all set")).toHaveCount(0);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.get(`${API}/checkout/orders/00000000-0000-4000-8000-000000000000`, { headers })).status()).toBe(404);
  expect((await page.request.get(`${API}/checkout/orders/00000000-0000-4000-8000-000000000000`)).status()).toBe(401);
});
