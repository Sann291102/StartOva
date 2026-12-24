import { expect, test, type Page } from '@playwright/test';
import { API, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * The pages a visitor sees, against a RUNNING stack without a mail or SMS
 * provider (the server then shows codes and links, as on a developer's machine).
 * Nothing in the app is stubbed.
 */
test.beforeEach(() => test.setTimeout(60_000));

const signIn = async (page: Page, email: string, password: string) => {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
};

test('landing: every link leads somewhere, prices equal the price list, nothing overflows', async ({ page, request }) => {
  const faults: string[] = [];
  page.on('pageerror', (e) => faults.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') faults.push(m.text()); });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your next chapter in the markets starts here.');

  const links = await page.locator('a[href]').evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute('href')!))]);
  for (const href of links) {
    const [path, id] = href.split('#');
    if (id) await expect(page.locator(`[id="${id}"]`), href).toHaveCount(path && path !== '/' ? 0 : 1);
    if (path && path !== '/') expect((await request.get(path)).status(), href).toBe(200);
  }

  // The same numbers the checkout charges (packages/types/src/pricing.ts).
  await expect(page.locator('#pricing')).toContainText(/₹499[\s\S]*₹79[\s\S]*₹2,212, ₹5,796, ₹9,912/);
  await expect(page.locator('body')).toContainText('Sample data. Every line is one F&O stock');

  for (const name of ['Research', 'Learning Hub', 'Markets and Trade']) {
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect(page.locator('#platform').getByText('Sample data')).toBeVisible();
  }
  await page.getByRole('group', { name: 'Sample market map' }).getByRole('button', { name: /^METAL02/ }).click();
  await expect(page.locator('#platform').getByRole('status')).toContainText('METAL02, Metals');
  await page.getByRole('button', { name: 'Will you tell me what to buy?' }).click();
  await expect(page.locator('#assistant')).toContainText('If you want a signal service, this is not one.');

  for (const width of [1536, 768, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll('.h-dvh')].map((e) => e.scrollWidth - e.clientWidth))), `${width}px`).toBeLessThanOrEqual(0);
  }
  expect(faults).toEqual([]);
});

test('the theme button changes the page and is remembered', async ({ page }) => {
  await page.goto('/login');
  const theme = () => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  expect(await theme()).toBe('dark');
  await page.getByRole('button', { name: 'Change theme' }).click();
  await expect.poll(theme).toBe('high-contrast');
  await page.reload();
  await expect.poll(theme).toBe('high-contrast');
});

test('sign up, log out, come back to the wanted page, reset the password', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const person = newPerson('public');
  await page.goto('/signup');
  const form = page.locator('form');
  await form.getByLabel('First name').fill(person.firstName);
  await form.getByLabel('Last name').fill(person.lastName);
  await form.getByLabel('Email address').fill(person.email);
  await form.getByLabel('Password', { exact: true }).fill('short');
  await form.getByLabel('Confirm password').fill('other');
  const create = form.getByRole('button', { name: 'Create account' });
  await create.click();
  const note = page.locator('p[role="alert"]');
  await expect(note).toHaveText('The two passwords do not match.');
  await form.getByLabel('Confirm password').fill('short');
  await create.click();
  await expect(note).toHaveText('Use at least 8 characters, including a letter and a number.');
  await form.getByLabel('Password', { exact: true }).fill(person.password);
  await form.getByLabel('Confirm password').fill(person.password);
  await create.click();
  await expect(note).toHaveText('Please accept the Terms of Service and Privacy Policy to continue.');
  await form.getByRole('checkbox').check();
  await create.click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.getByRole('link', { name: /verification link/i }).click();
  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to Home' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await passDisciplineGate(page);

  await page.goto('/profile');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('heading', { name: 'You are logged out' })).toBeVisible();
  expect(await page.evaluate(() => [sessionStorage.getItem('startova_token'), localStorage.getItem('startova_token'), localStorage.getItem('startova_session')])).toEqual([null, null, null]);

  await page.goto('/settings/account');
  await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Faccount/);
  await signIn(page, person.email, 'Wrong-password-1');
  await expect(note).toHaveText('Email or password is incorrect.');
  await expect(page.getByLabel('Email address')).toHaveValue(person.email);
  // A change of mind keeps the wanted page and what was typed.
  await page.getByRole('button', { name: 'Need an account?' }).click();
  await expect(page).toHaveURL(/\/signup\?next=/);
  await expect(page.getByLabel('Email address')).toHaveValue(person.email);
  await page.getByRole('button', { name: 'Already have an account?' }).click();
  await signIn(page, person.email, person.password);
  await expect(page).toHaveURL(/\/settings\/account/);

  const other = await browser.newContext();
  const visitor = await other.newPage();
  await visitor.goto('/reset');
  await visitor.getByLabel('Email address').fill(`nobody-${Date.now()}@example.com`);
  await visitor.getByRole('button', { name: 'Send reset code' }).click();
  await expect(visitor.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await visitor.getByRole('button', { name: /Use another address/ }).click();
  await visitor.getByLabel('Email address').fill(person.email);
  await visitor.getByRole('button', { name: 'Send reset code' }).click();
  await expect(visitor.getByLabel('Code from the email')).toHaveValue(/^\d{6}$/);
  await visitor.getByLabel('New password', { exact: true }).fill('Brand-new-pw-1');
  await visitor.getByLabel('New password again').fill('Brand-new-pw-1');
  await visitor.getByRole('button', { name: 'Save password' }).click();
  await expect(visitor.getByText('Your password is changed.')).toBeVisible();
  await signIn(visitor, person.email, 'Brand-new-pw-1');
  await expect(visitor).toHaveURL(/\/dashboard/);
  await other.close();

  // The reset ended the first browser's session: it cannot renew any more.
  const session = await page.evaluate(() => sessionStorage.getItem('startova_session')!);
  expect((await page.request.post('/api/auth/refresh', { headers: { 'X-Session': session }, data: {} })).status()).toBe(401);
});

test('a slow phone: what is typed before the page is ready stays', async ({ page }) => {
  // The scripts of the page arrive late; the form is there at once.
  await page.route(/\/_next\/static\/.*\.js/, async (r) => { await new Promise((x) => setTimeout(x, 2_500)); await r.continue().catch(() => {}); });
  await page.goto('/login', { waitUntil: 'commit' });
  const button = page.locator('form').getByRole('button', { name: 'Sign in' });
  await page.getByLabel('Email address').fill('early@example.com');
  await expect(button).toBeDisabled();
  await expect(button).toBeEnabled({ timeout: 60_000 });
  await page.getByLabel('Password', { exact: true }).fill('Not-the-one-1');
  await expect(page.getByLabel('Email address')).toHaveValue('early@example.com');
  await button.click();
  await expect(page.locator('p[role="alert"]')).toHaveText('Email or password is incorrect.');
  expect(page.url()).not.toContain('early');
});

test('two tabs of one person both stay signed in when each renews', async ({ page, context }) => {
  await registerAndVerify(page, newPerson('tabs'));
  await page.goto('/dashboard');
  const second = await context.newPage();
  await second.goto('/news');
  await expect.poll(() => second.evaluate(() => sessionStorage.getItem('startova_token'))).not.toBeNull();
  for (const tab of [page, second, page, second]) await renews(tab);
  await expect(second).toHaveURL(/\/news/);
});

/** An access token that is no longer accepted makes the next request renew the session. */
async function renews(tab: Page) {
  await tab.evaluate(() => { const [h, b] = sessionStorage.getItem('startova_token')!.split('.'); sessionStorage.setItem('startova_token', `${h}.${b}.spoiled`); });
  await tab.reload();
  await expect.poll(() => tab.evaluate(() => sessionStorage.getItem('startova_token') ?? 'gone')).not.toMatch(/spoiled$|^gone$/);
}
const stored = (tab: Page) => tab.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }, document.cookie]));

test('two people in two tabs: the 30-day token is out of reach, and one can log out', async ({ page, context, browser }) => {
  const [anna, ben] = [newPerson('anna'), newPerson('ben')];
  await registerAndVerify(page, anna);
  await page.goto('/news');
  const held = async () => (await context.cookies()).filter((c) => c.name.startsWith('so_session_'));
  const [cookie] = await held();
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/auth' });
  expect(await stored(page)).not.toContain(cookie!.value);
  // Neither the cookie without our header, nor a request from another site, renews anything.
  expect((await page.request.post('/api/auth/refresh', { data: {} })).status()).toBe(401);
  expect((await page.request.post('/api/auth/refresh', { headers: { 'X-Session': cookie!.name.slice(11), 'Sec-Fetch-Site': 'cross-site' }, data: {} })).status()).toBe(403);

  // Ben signs up elsewhere, then signs in here, in a tab of his own.
  const elsewhere = await browser.newContext();
  await registerAndVerify(await elsewhere.newPage(), ben);
  await elsewhere.close();
  const second = await context.newPage();
  await second.addInitScript(() => sessionStorage.setItem('startova_tab_claimed', '1'));
  await second.goto('/login');
  await signIn(second, ben.email, ben.password);
  await expect(second).toHaveURL(/\/dashboard/);
  expect(await held()).toHaveLength(2);
  await second.goto('/profile');
  // On a trading day the rules window opens a moment after the page.
  await passDisciplineGate(second);
  await second.getByRole('button', { name: 'Log out' }).click();
  await expect(second.getByRole('heading', { name: 'You are logged out' })).toBeVisible();
  expect(await held()).toHaveLength(1);

  // Anna's next full page load is not sent to sign in for good, and she can still renew.
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/profile/);
  await expect(page.getByText(anna.email).first()).toBeVisible();
  await renews(page);
  await expect(page).toHaveURL(/\/profile/);
});

test('a person who signed in before the change stays signed in', async ({ page, context }) => {
  const person = newPerson('before');
  await registerAndVerify(page, person);
  await context.clearCookies();
  // A client without the header still gets its token in the answer, as every browser did.
  const old = (await (await page.request.post(`${API}/auth/login`, { data: { email: person.email, password: person.password } })).json()) as { accessToken: string; refreshToken: string };
  await page.evaluate(({ accessToken, refreshToken }) => {
    const { sub } = JSON.parse(atob(accessToken.split('.')[1]!)) as { sub: string };
    for (const s of [sessionStorage, localStorage]) {
      s.removeItem('startova_session');
      s.setItem('startova_token', accessToken);
      s.setItem('startova_refresh_token', refreshToken);
    }
    localStorage.setItem(`startova_refresh:${sub}`, refreshToken);
    document.cookie = 'tw_auth=1; path=/';
  }, old);
  await page.goto('/profile');
  await renews(page);
  await expect(page).toHaveURL(/\/profile/);
  await expect(page.getByText(person.email).first()).toBeVisible();
  expect(await stored(page)).not.toContain(old.refreshToken);
  expect((await context.cookies()).filter((c) => c.name.startsWith('so_session_'))).toHaveLength(1);
  await renews(page);
});

test('Google that did not finish, a wrong address, and the legal pages', async ({ page }) => {
  await page.goto('/auth/callback#failed=1');
  await expect(page.getByRole('heading', { name: "Google sign-in didn't finish" })).toBeVisible();
  await page.getByRole('link', { name: 'Use email' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to StartOva.' })).toBeVisible();

  for (const slug of ['disclaimer', 'risk-disclosure', 'terms', 'privacy', 'cookies', 'security', 'responsible-trading']) {
    await page.goto(`/legal/${slug}`);
    await expect(page.getByRole('navigation', { name: 'Documents' }).getByRole('link')).toHaveCount(7);
    await expect(page.getByText(/not reviewed by a lawyer/)).toBeVisible();
  }
  const answer = await page.goto('/legal/no-such-page');
  expect(answer!.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
  await registerAndVerify(page, newPerson('lost'));
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
});
