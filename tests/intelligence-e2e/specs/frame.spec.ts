import { expect, test, type Page } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The frame around every page (milestone M3), against the running stack: nothing
 * stubbed, TEST DATA prices.
 *
 *   - menu, account and search by mouse and by keyboard; the choice is remembered;
 *   - a phone: five places, "More" for the rest, nothing lies over a button;
 *   - trading rules: set once, stricter now, looser on the next trading day;
 *   - a session that ends while somebody works, and no connection: one message each.
 *
 * Whether the rules window opens by itself depends on the hour (a trading day after
 * 09:15). The day after the first is tested in discipline-rules.db.spec.ts.
 */
const rail = (page: Page) => page.getByRole('navigation', { name: 'Main', exact: true });
const PLACES = ['Home', 'Markets', 'Portfolio', 'Trade', 'Intelligence', 'Learning', 'Backtesting', 'Research', 'News', 'Alerts', 'Calendar', 'Community', 'Settings', 'Profile'];

/** A person whose rules are set through the API, so that no window opens in between. */
async function personWithRules(page: Page, tag: string) {
  const person = newPerson(tag);
  await registerAndVerify(page, person);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const saved = await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 240, maxTrades: 10, maxLoss: 10_000 } });
  expect(saved.status()).toBe(200);
  return { person, headers };
}

test('menu, account and search, by mouse and by keyboard', async ({ page }) => {
  await personWithRules(page, 'frame');
  await page.goto('/news');
  await expect(rail(page).getByRole('link', { name: /./ }).and(page.locator('nav[aria-label="Main"] > ul > li > a'))).toHaveCount(PLACES.length);
  for (const name of PLACES) await expect(rail(page).locator('> ul > li > a').and(page.getByRole('link', { name, exact: true }))).toBeVisible();
  await expect(page.locator('main')).toHaveCount(1);

  // Closed, a place shows its parts beside it; also when it is reached with the keyboard.
  await rail(page).getByRole('link', { name: 'Settings', exact: true }).focus();
  await rail(page).getByRole('link', { name: 'Appearance' }).click();
  await expect(page).toHaveURL(/\/settings\/appearance$/);

  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('[');
  await expect(rail(page).getByRole('button', { name: 'Close menu' })).toBeVisible();
  await expect(rail(page).getByText('Pro', { exact: true })).toBeVisible();
  await page.reload();
  await expect(rail(page).getByRole('button', { name: 'Close menu' })).toBeVisible();
  await rail(page).getByRole('button', { name: 'Close menu' }).click();

  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: 'Search' });
  await search.getByRole('combobox').fill('relian');
  await expect(search.getByRole('option').first()).toContainText('RELIANCE');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/trade/);
  await expect(page.getByRole('heading', { name: /reliance/i }).first()).toBeVisible({ timeout: 30_000 });

  await page.locator('main').focus();
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();

  await page.getByRole('button', { name: /^Your account, E2E frame/ }).click();
  await expect(page.getByRole('link', { name: "Today's limits" }).last()).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('heading', { name: 'You are logged out' })).toBeVisible();
});

test('a phone: five places, the rest under More, and nothing over the buttons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await registerAndVerify(page, newPerson('phone'));
  await page.goto('/discipline');
  const rules = page.getByRole('dialog', { name: 'Your trading rules' });
  if (!(await rules.isVisible({ timeout: 4000 }).catch(() => false))) await page.getByRole('button', { name: /^(Set|Change) my rules$/ }).click();
  const save = rules.getByRole('button', { name: 'Save my rules' });
  const box = (await save.boundingBox())!;
  // The right end of the button is the button (F-20: Tara lay over it).
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('button')?.textContent, [box.x + box.width - 6, box.y + box.height / 2])).toBe('Save my rules');
  await save.click();
  await expect(rules).toBeHidden();

  const bar = page.getByRole('navigation', { name: 'Quick' });
  await expect(bar.getByRole('link')).toHaveText(['Home', 'Markets', 'Trade', 'Learning', 'More']);
  await expect(rail(page)).toBeHidden();
  await bar.getByRole('link', { name: 'More' }).click();
  await expect(page).toHaveURL(/\/more$/);
  for (const name of ['Portfolio', 'Intelligence', 'Research', 'News', 'Calendar', 'Alerts', 'Settings', 'Help', 'Legal']) await expect(page.locator('main').getByRole('link', { name, exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.locator('header').getByRole('button', { name: 'Ask Tara' }).click();
  const tara = page.getByRole('dialog', { name: /assistant$/ });
  await expect(tara).toBeVisible();
  expect((await tara.boundingBox())!.width).toBeCloseTo(390, 0);
  await tara.getByRole('button', { name: 'Back' }).click();
  await expect(tara).toBeHidden();
});

test('trading rules: any number, stricter at once, looser on the next trading day', async ({ page }) => {
  const { headers } = await personWithRules(page, 'rules');
  const server = async () => (await page.request.get(`${API}/discipline/rules`, { headers })).json();
  const today = async () => (await page.request.get(`${API}/discipline/today`, { headers })).json();
  await page.goto('/discipline');
  const rules = page.getByRole('dialog', { name: 'Your trading rules' });
  await page.getByRole('button', { name: 'Change my rules' }).click();
  await expect(rules.getByRole('button', { name: '10', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await rules.getByLabel('Or type your own hours').fill('2.5');
  await rules.getByLabel('Or type your own number').fill('0');
  await expect(rules.getByText('Between 1 and 500.')).toBeVisible();
  await expect(rules.getByRole('button', { name: 'Save my rules' })).toBeDisabled();
  await rules.getByLabel('Or type your own number').fill('7');
  await rules.getByLabel('Or type any amount').fill('37,500');
  await expect(rules.getByText('2.5 hours, 7 trades, ₹37,500 loss')).toBeVisible();
  await rules.getByRole('button', { name: 'Save my rules' }).click();
  await expect(rules).toBeHidden();

  const day = await today();
  const stored = await server();
  if (day.session) {
    // A trading day is under way: fewer trades now, the larger loss later.
    expect(day.session).toMatchObject({ maxMinutes: 150, maxTrades: 7, maxLoss: 10_000 });
    expect(stored).toMatchObject({ rules: { maxTrades: 7, maxLoss: 10_000 }, next: { maxLoss: 37_500 } });
    await expect(page.getByRole('status').filter({ hasText: /^From .*₹37,500 loss/ })).toBeVisible();
    await page.goto('/trade');
    await expect(page.getByRole('region', { name: 'Your trading rules' })).toContainText('0 of 7');
  } else {
    expect(stored).toMatchObject({ rules: { maxMinutes: 150, maxTrades: 7, maxLoss: 37_500 }, next: null });
  }
  await page.reload();
  await page.waitForTimeout(3000);
  await expect(rules).toBeHidden();

  // Nobody else's rules, and no numbers outside the bounds.
  expect((await page.request.get(`${API}/discipline/rules`)).status()).toBe(401);
  expect((await page.request.put(`${API}/discipline/rules`, { headers, data: { maxMinutes: 240, maxTrades: 0, maxLoss: 1 } })).status()).toBe(400);
});

test('a session that ends while somebody works: one message, and back to the same page', async ({ page }) => {
  const { person, headers } = await personWithRules(page, 'ended');
  await page.goto('/portfolio');
  await expect(page.getByRole('button', { name: /^Your account/ })).toBeVisible();
  // Every session of the person ends on the server; the access token of this tab is no longer accepted.
  expect((await page.request.post(`${API}/auth/logout`, { headers, data: {} })).status()).toBe(201);
  await page.evaluate(() => { const [h, b] = sessionStorage.getItem('startova_token')!.split('.'); sessionStorage.setItem('startova_token', `${h}.${b}.spoiled`); });
  await rail(page).getByRole('link', { name: 'Settings', exact: true }).focus();
  await rail(page).getByRole('link', { name: 'Security' }).click();
  const message = page.getByRole('alert').filter({ hasText: 'Your session ended' });
  await expect(message).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main')).not.toContainText(/401|unauthori[sz]ed/i);
  await expect(page.getByRole('button', { name: /^Your account/ })).toHaveCount(0);
  await message.getByRole('link', { name: 'Log in again' }).click();
  await page.getByLabel('Email address').fill(person.email);
  await page.getByLabel('Password', { exact: true }).fill(person.password);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(page.getByRole('button', { name: /^Your account/ })).toBeVisible();

  // Somebody else signs in, in the same tab and without a reload: nothing of the first is left.
  const context = await page.context().browser()!.newContext();
  const next = newPerson('next');
  await registerAndVerify(await context.newPage(), next);
  await context.close();
  await page.goto('/discipline');
  await expect(page.getByText('4 hours, 10 trades, ₹10,000 loss')).toBeVisible();
  const own = { Authorization: `Bearer ${await accessToken(page)}` };
  expect((await page.request.post(`${API}/auth/logout`, { headers: own, data: {} })).status()).toBe(201);
  await page.evaluate(() => { const [h, b] = sessionStorage.getItem('startova_token')!.split('.'); sessionStorage.setItem('startova_token', `${h}.${b}.spoiled`); });
  await rail(page).getByRole('link', { name: 'Settings', exact: true }).focus();
  await rail(page).getByRole('link', { name: 'Security' }).click();
  await page.getByRole('link', { name: 'Log in again' }).click();
  await page.getByLabel('Email address').fill(next.email);
  await page.getByLabel('Password', { exact: true }).fill(next.password);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: /^Your account, E2E next/ })).toBeVisible();
  const first = page.getByRole('dialog', { name: 'Your trading rules' });
  if (await first.isVisible({ timeout: 4000 }).catch(() => false)) await first.getByRole('button', { name: 'Look around without trading' }).click();
  await rail(page).getByRole('link', { name: 'Trade', exact: true }).focus();
  await rail(page).getByRole('link', { name: "Today's limits" }).click();
  await expect(page.getByRole('button', { name: 'Set my rules' }).last()).toBeVisible();
  await expect(page.getByText('4 hours, 10 trades, ₹10,000 loss')).toHaveCount(0);
});

test('no connection: one line, and it goes when the connection is back', async ({ page, context }) => {
  await personWithRules(page, 'offline');
  await page.goto('/news');
  await passDisciplineGate(page);
  await expect(page.getByTestId('ticker-display-source')).not.toContainText('Loading', { timeout: 30_000 });
  await context.setOffline(true);
  const line = page.getByRole('status').filter({ hasText: 'You are offline.' });
  await expect(line).toBeVisible();
  await expect(line).toContainText('You are still signed in.');
  await context.setOffline(false);
  await expect(line).toBeHidden();

  await page.goto('/prices');
  const now = page.locator('li[aria-current="true"]');
  await expect(now).toHaveCount(1, { timeout: 30_000 });
  const said = (await page.getByTestId('ticker-display-source').innerText()).split('\n')[0]!.trim();
  await expect(now).toContainText(said);
});
