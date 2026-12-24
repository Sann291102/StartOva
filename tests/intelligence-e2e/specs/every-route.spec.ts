import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Browser } from '@playwright/test';
import { API, accessToken, newPerson, registerAndVerify } from './helpers';

/**
 * Every route of a RUNNING isolated server, taken from the list the server itself gives (`/docs-json`): as a visitor,
 * as a person without a plan, as somebody else, and with a body that is wrong. Nothing here is told which routes exist,
 * so a new one is tried without anybody adding it.
 */
interface Route { name: string; method: string; path: string; admin: boolean; guarded: boolean; stream: boolean }

/** They end the session or the account of whoever asks, so the sweep of wrong bodies leaves them out. */
const ENDS_THE_SESSION = /logout|sessions\/revoke|password\/change/;

async function allRoutes(request: APIRequestContext): Promise<Route[]> {
  const doc = await request.get(`${API}/docs-json`);
  test.skip(doc.status() === 404, 'This server does not show its list of routes (SWAGGER_ENABLED)');
  const { paths } = (await doc.json()) as { paths: Record<string, Record<string, { security?: Array<Record<string, unknown>> }>> };
  return Object.entries(paths).flatMap(([path, ways]) => Object.entries(ways).map(([method, spec]) => ({
    name: `${method.toUpperCase()} ${path}`, method: method.toUpperCase(),
    path: path.replace(/\{(\w+)\}/g, (_, key: string) => (/symbol/i.test(key) ? 'TESTONE' : /capability/i.test(key) ? 'sentinel' : randomUUID())),
    admin: /^\/(admin|control|knowledge|graph)(\/|$)|\/admin(\/|$)/.test(path),
    guarded: (spec.security ?? []).length > 0,
    stream: /stream|\/live|\/events$|\/ai\/chat/.test(path),
  })));
}
/** The one admin route that reads its body before it asks who is there gets a right one, so the answer is about the person. */
const A_LESSON = { lessonId: 'a::b' };
const send = (request: APIRequestContext, r: Route, headers: Record<string, string> = {}, data?: unknown) =>
  request.fetch(`${API}${r.path}`, { method: r.method, headers: { 'content-type': 'application/json', ...headers }, ...(r.method === 'GET' ? {} : { data: JSON.stringify(data ?? {}) }), maxRedirects: 0, timeout: 30_000 });

async function inGroups<T>(all: T[], size: number, run: (one: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < all.length; i += size) await Promise.all(all.slice(i, i + size).map(run));
}
async function person(browser: Browser, tag: string) {
  const page = await (await browser.newContext()).newPage();
  await registerAndVerify(page, newPerson(tag));
  return { request: page.request, headers: { Authorization: `Bearer ${await accessToken(page)}` } };
}

test('a visitor gets into no route that names a key, and a person without a role into none of the console', async ({ browser, playwright }) => {
  test.setTimeout(240_000);
  // A context of its own: no cookie of any person.
  const visitor = await playwright.request.newContext();
  const routes = await allRoutes(visitor);
  expect(routes.length).toBeGreaterThan(300);
  const wrong: string[] = [];
  await inGroups(routes.filter((r) => r.guarded), 8, async (r) => { const s = (await send(visitor, r)).status(); if (![401, 403].includes(s)) wrong.push(`${s} visitor ${r.name}`); });

  const customer = await person(browser, 'noroles');
  await inGroups(routes.filter((r) => r.admin), 8, async (r) => {
    const s = (await send(customer.request, r, customer.headers, A_LESSON)).status();
    if (![401, 403].includes(s)) wrong.push(`${s} customer ${r.name}`);
    // A made-up key opens nothing either.
    const k = (await send(customer.request, r, { ...customer.headers, 'x-admin-token': 'x'.repeat(64), 'x-operator-assertion': 'made-up' }, A_LESSON)).status();
    if (![401, 403].includes(k)) wrong.push(`${k} made-up key ${r.name}`);
  });
  expect(wrong).toEqual([]);
  await visitor.dispose();
});

test('without a plan the paid routes stay closed, and what is retired says so', async ({ browser }) => {
  const free = await person(browser, 'freeonly');
  for (const path of ['workstation/overview', 'workstation/stage', 'workstation/agents', 'footprint/bars?key=NSE:TESTONE']) expect([403, 404], path).toContain((await free.request.get(`${API}/${path}`, { headers: free.headers })).status());
  for (const path of ['sentinel-intelligence/reason', 'sentinel-intelligence/rules', 'sentinel-intelligence/reindex', 'sentinel/observe', 'sentinel-py/watch']) expect((await free.request.post(`${API}/${path}`, { headers: free.headers, data: {} })).status(), path).toBe(410);
});

test("nobody reads, changes or removes what is somebody else's", async ({ browser }) => {
  test.setTimeout(180_000);
  const [mine, theirs] = [await person(browser, 'owner'), await person(browser, 'stranger')];
  const make = async (path: string, data: object) => {
    const answer = await mine.request.post(`${API}/${path}`, { headers: mine.headers, data });
    expect(answer.status(), `${path}: ${await answer.text()}`).toBeLessThan(300);
    return answer.json();
  };
  expect((await mine.request.put(`${API}/discipline/rules`, { headers: mine.headers, data: { maxMinutes: 1440, maxTrades: 50, maxLoss: 500_000 } })).status()).toBe(200);
  await make('alerts', { symbol: 'TESTONE', kind: 'ABOVE', value: 999_999 });
  await make('watchlists', { name: 'Only mine' });
  await make('markets/saved-scans', { name: 'Only mine', conditions: { priceMin: 1 } });
  await make('notifications', { category: 'system', title: 'Only mine', body: 'Only mine' }).catch(() => undefined);
  await make('sim/orders', { symbol: 'TESTONE', side: 'BUY', type: 'LIMIT', price: 1, productType: 'CNC', quantity: 1 });

  const ids = async (who: typeof mine, path: string) => [...(await (await who.request.get(`${API}/${path}`, { headers: who.headers })).text()).matchAll(/"id":"([0-9a-f-]{36})"/g)].map((m) => m[1]!);
  const tries: Array<[string, string, object]> = [['alerts', 'alerts', { paused: true }], ['watchlists', 'watchlists', { name: 'Taken' }], ['markets/saved-scans', 'markets/saved-scans', {}], ['sim/orders', 'sim/orders', { quantity: 2 }], ['notifications', 'notifications', {}]];
  for (const [list, base, change] of tries) {
    const own = await ids(mine, list);
    const seen = await ids(theirs, list);
    expect(own.filter((id) => seen.includes(id)), `${list} in the list of a stranger`).toEqual([]);
    if (list !== 'notifications') expect(own.length, list).toBeGreaterThan(0);
    for (const id of own) {
      for (const [method, path, data] of [['PATCH', `${base}/${id}`, change], ['DELETE', `${base}/${id}`, undefined]] as const) {
        const s = (await theirs.request.fetch(`${API}/${path}`, { method, headers: theirs.headers, data })).status();
        expect([400, 403, 404], `${method} ${path}`).toContain(s);
      }
    }
    expect(await ids(mine, list), `${list} is still all there`).toEqual(own);
  }
});

test('a wrong body is refused in words, and never breaks the server', async ({ browser }) => {
  test.setTimeout(300_000);
  const who = await person(browser, 'wrongbody');
  const routes = (await allRoutes(who.request)).filter((r) => r.method !== 'GET' && !r.admin && !ENDS_THE_SESSION.test(r.path) && !r.stream);
  expect(routes.length).toBeGreaterThan(50);
  const long = 'x'.repeat(12_000); // all of them together stay under the server's own limit of 100 KB
  const zero = 'a\u0000b'; // Postgres cannot store it
  const broken: string[] = [];
  await inGroups(routes, 6, async (r) => {
    for (const [what, body] of [['a list', []], ['numbers for words', { name: 7, text: 7, symbol: 7, lessonId: 7, email: 7, userId: 7, quantity: 'many', value: 'high' }], ['far too long', { name: long, text: long, symbol: long, lessonId: `a::${long}`, question: long, email: `${long}@example.com`, content: long }], ['a zero byte', { name: zero, text: zero, title: zero, body: zero, category: 'system', symbol: zero, lessonId: zero, question: zero, content: zero, code: zero, reason: zero, email: `${zero}@example.com`, password: zero, token: zero, refreshToken: zero, value: zero }], ['objects', { name: { $ne: null }, text: {}, symbol: { a: 1 }, items: { length: 9e9 }, confirm: 'true' }]] as const) {
      const answer = await send(who.request, r, who.headers, body);
      // 502 and 503 say that a part of the stack is not running here; that is an honest answer.
      if (answer.status() === 500 || answer.status() > 503) broken.push(`${answer.status()} ${what} ${r.name}`);
      if (answer.status() >= 400 && /\bat \w.*\.(js|ts):\d+|prisma\.|SELECT /i.test(await answer.text())) broken.push(`inner words ${what} ${r.name}`);
    }
  });
  expect(broken).toEqual([]);

  const bad: Array<[string, object]> = [
    ['ai/ask', { text: 7 }], ['ai/ask', {}], ['ai/ask', { text: 'x'.repeat(4001) }], ['assistant/interpret', { utterance: ['a'] }], ['market-analysis', { symbol: 7 }], ['market-analysis', { symbol: 'TESTONE', includeContracts: 'yes' }],
    ['learning/teacher', { lessonId: 'a::b' }], ['learning/progress/lesson-complete', {}], ['learning/progress/quiz', { lessonId: 'a::b', score: 'all', total: 3 }], ['learning/progress/quiz', { lessonId: 'a::b', score: 1e9, total: 3 }],
    ['entitlements/redeem', { code: 7 }], ['ai/persona/validate', { name: {} }], ['sim/wallet/reset', { confirm: 'true' }],
  ];
  for (const [path, data] of bad) expect((await who.request.post(`${API}/${path}`, { headers: who.headers, data })).status(), `${path} ${JSON.stringify(data).slice(0, 60)}`).toBe(400);
  expect((await who.request.post(`${API}/ai/persona/validate`, { data: { name: 'x'.repeat(200_000) } })).status()).toBe(413);
  // Only lessons that exist are kept in a person's progress.
  expect([403, 404, 502, 503]).toContain((await who.request.post(`${API}/learning/progress/lesson-complete`, { headers: who.headers, data: { lessonId: `made-up::${randomUUID()}` } })).status());
  // An address that belongs to a phone number is nobody's to take.
  expect((await who.request.post(`${API}/auth/signup`, { data: { ...newPerson('phone'), email: '910000000000@phone.startova.local', acceptedTerms: true, acceptTerms: true } })).status()).toBe(400);
  // The body the website sends is still taken.
  expect(await (await who.request.post(`${API}/ai/persona/validate`, { data: { name: 'Nova' } })).json()).toMatchObject({ ok: true });
});
