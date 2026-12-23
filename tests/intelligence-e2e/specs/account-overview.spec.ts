import { expect, test } from '@playwright/test';
import { API, accessToken, grantPlan, newPerson, registerAndVerify } from './helpers';

/**
 * Task 2 (Profile and subscriptions), server side, against a RUNNING isolated
 * stack with nothing stubbed:
 *   - GET /account/overview returns the caller's own identity, plans, add-ons,
 *     history and payments, with access decided by the server;
 *   - an operator-granted plan shows as current, with its expiry and a
 *     server-computed remaining time;
 *   - the profile picture accepts PNG/JPEG/WebP only (decided by the bytes),
 *     is private to its owner, and the routes answer 401 signed out and 429
 *     over the limit.
 */

// A real 1x1 PNG.
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');

type Overview = {
  serverTime: string;
  identity: { accountId: string; email: string; firstName: string | null; lastName: string | null; emailVerified: boolean; status: string; createdAt: string; avatarUpdatedAt: string | null };
  current: Array<{ planCode: string; state: string; renewal: string; source: string; expiresAt: string | null; remainingSeconds: number | null; isAddOn: boolean }>;
  addOns: unknown[];
  history: unknown[];
  payments: unknown[];
};

test('the account overview and profile picture are the caller’s own, decided by the server', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const person = newPerson('account');
  await registerAndVerify(page, person);
  const token = await accessToken(page);
  const auth = { Authorization: `Bearer ${token}` };

  // Signed out: every account route answers 401.
  expect((await page.request.get(`${API}/account/overview`)).status()).toBe(401);
  expect((await page.request.get(`${API}/account/avatar`)).status()).toBe(401);
  expect((await page.request.put(`${API}/account/avatar`, { data: { mime: 'image/png', data: PNG_1X1 } })).status()).toBe(401);

  // A new free account: identity filled in, nothing held, nothing paid.
  let res = await page.request.get(`${API}/account/overview`, { headers: auth });
  expect(res.status(), await res.text()).toBe(200);
  let o = (await res.json()) as Overview;
  expect(o.identity).toMatchObject({ email: person.email, firstName: person.firstName, lastName: person.lastName, emailVerified: true, status: 'active', avatarUpdatedAt: null });
  expect(o.identity.accountId).toMatch(/^[0-9a-f-]{36}$/);
  expect(o.current).toEqual([]);
  expect(o.addOns).toEqual([]);
  expect(o.payments).toEqual([]);

  // An operator grants Intelligence for 30 days: it is current, granted (no renewal), counting down.
  await grantPlan(page.request, token, 'intelligence');
  o = (await (await page.request.get(`${API}/account/overview`, { headers: auth })).json()) as Overview;
  expect(o.current).toHaveLength(1);
  expect(o.current[0]).toMatchObject({ planCode: 'intelligence', state: 'active', source: 'granted', renewal: 'none', isAddOn: false });
  const left = o.current[0].remainingSeconds!;
  expect(left).toBeGreaterThan(29 * 86_400);
  expect(left).toBeLessThanOrEqual(30 * 86_400);
  expect(new Date(o.current[0].expiresAt!).getTime() - new Date(o.serverTime).getTime()).toBeCloseTo(left * 1000, -4);

  // Profile picture: a real PNG is stored and read back exactly.
  res = await page.request.put(`${API}/account/avatar`, { headers: auth, data: { mime: 'image/png', data: PNG_1X1 } });
  expect(res.status(), await res.text()).toBe(200);
  res = await page.request.get(`${API}/account/avatar`, { headers: auth });
  expect(await res.json()).toMatchObject({ mime: 'image/png', data: PNG_1X1 });
  o = (await (await page.request.get(`${API}/account/overview`, { headers: auth })).json()) as Overview;
  expect(o.identity.avatarUpdatedAt).not.toBeNull();

  // SVG is refused whatever it is labelled; a mislabelled picture is refused.
  for (const data of [
    { mime: 'image/svg+xml', data: SVG },
    { mime: 'image/png', data: SVG },
    { mime: 'image/jpeg', data: PNG_1X1 },
  ]) {
    res = await page.request.put(`${API}/account/avatar`, { headers: auth, data });
    expect(res.status(), data.mime).toBe(400);
  }

  // Another customer sees only their own account, never this one's picture.
  const other = await browser.newPage();
  const otherPerson = newPerson('account2');
  await registerAndVerify(other, otherPerson);
  const otherAuth = { Authorization: `Bearer ${await accessToken(other)}` };
  expect((await other.request.get(`${API}/account/avatar`, { headers: otherAuth })).status()).toBe(404);
  const otherOverview = (await (await other.request.get(`${API}/account/overview`, { headers: otherAuth })).json()) as Overview;
  expect(otherOverview.identity.email).toBe(otherPerson.email);
  expect(otherOverview.current).toEqual([]);
  await other.close();

  // Removing the picture.
  res = await page.request.delete(`${API}/account/avatar`, { headers: auth });
  expect(res.status()).toBe(200);
  expect((await page.request.get(`${API}/account/avatar`, { headers: auth })).status()).toBe(404);

  // Uploads are rate-limited: keep writing until the route bucket refuses.
  let limited = false;
  for (let i = 0; i < 60 && !limited; i++) {
    res = await page.request.put(`${API}/account/avatar`, { headers: auth, data: { mime: 'image/png', data: PNG_1X1 } });
    limited = res.status() === 429;
  }
  expect(limited).toBe(true);
});
