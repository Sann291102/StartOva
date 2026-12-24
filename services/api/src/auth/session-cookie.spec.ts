import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller';
import { SESSIONS_PER_BROWSER, pageSession, sessionCookie, sessionCookies } from './session-cookie';

/** The 30-day token stays in a cookie no script can read. STUBBED: the service behind the routes. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const token = (n: number) => `token-number-${n}`.padEnd(24, 'x');
const request = (headers: Record<string, string>) => ({ headers, ip: '::1', user: { sub: 'u1' } });
const browser = (session: string, ...held: number[]) => request({ 'x-session': session, 'sec-fetch-site': 'same-origin', 'x-forwarded-host': 'example.com', cookie: ['tw_auth=1', ...held.map((n) => `so_session_${id(n)}=${token(n)}`)].join('; ') });
function answer() {
  const cookies: string[] = [];
  return { cookies, append: (_: string, line: string) => void cookies.push(line) };
}
const signedIn = (n: number) => ({ accessToken: 'a', refreshToken: token(n), sessionId: id(n), user: { id: 'u1', email: 'a@example.com' } });
const routes = (auth: object) => Object.assign(Object.create(AuthController.prototype), { auth: { refreshDays: 30, surplusSessions: async () => [], ...auth } }) as AuthController;
afterEach(() => vi.unstubAllEnvs());

describe('the session cookie', () => {
  it('cannot be read by a script, sent by another site or seen outside the sign-in routes', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(sessionCookie(browser('new'), id(1), token(1), 30)).toBe(`so_session_${id(1)}=${token(1)}; Path=/api/auth; Max-Age=2592000; HttpOnly; SameSite=Strict; Secure`);
    expect(sessionCookie(request({}), id(1), null, 30)).toMatch(/Path=\/auth; Max-Age=0;/);
  });

  it('is read back only under its own name and shape', () => {
    expect(sessionCookies(browser('new', 1, 2))).toEqual([{ id: id(1), token: token(1) }, { id: id(2), token: token(2) }]);
    expect(sessionCookies(request({ cookie: `xso_session_${id(1)}=${token(1)}; so_session_${id(2)}=a b; so_session_x=${token(3)}` }))).toEqual([]);
  });
});

describe('who may speak for a session', () => {
  it.each([
    ['another site', { 'x-session': 'new', 'sec-fetch-site': 'cross-site' }, 403],
    ['an older browser on another site', { 'x-session': 'new', origin: 'https://evil.example', 'x-forwarded-host': 'app.example.com' }, 403],
    ['a made-up number', { 'x-session': `${id(1)}; Path=/` }, 400],
  ])('not %s', (_, headers, status) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FRONTEND_URL', 'https://app.example.com');
    expect(() => pageSession(request(headers))).toThrow(expect.objectContaining({ status }));
  });
  it('our own page, in a new browser and in an old one', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FRONTEND_URL', 'https://app.example.com');
    expect(pageSession(browser(id(1)))).toEqual({ id: id(1) });
    expect(pageSession(request({ 'x-session': 'new', origin: 'https://app.example.com' }))).toEqual({ id: null });
    expect(pageSession(request({ 'x-session': 'new', origin: 'http://10.0.0.5:3200', 'x-forwarded-host': '10.0.0.5:3200' }))).toEqual({ id: null });
    expect(pageSession(request({}))).toBeNull();
  });
});

describe('the routes', () => {
  it('sign-in: the token goes to the cookie and not into the answer', async () => {
    const res = answer();
    const body = await routes({ login: async () => signedIn(1) }).login(browser('new'), res, {} as never);
    expect(JSON.stringify(body)).not.toContain(token(1));
    expect(body).toMatchObject({ accessToken: 'a', sessionId: id(1) });
    expect(res.cookies).toHaveLength(1);
    expect(res.cookies[0]).toContain(token(1));
  });

  it('sign-in from a client that keeps its own token: as before, and no cookie', async () => {
    const res = answer();
    expect(await routes({ login: async () => signedIn(1) }).login(request({}), res, {} as never)).toEqual(signedIn(1));
    expect(res.cookies).toEqual([]);
  });

  it('renewal: each tab uses the cookie of its own number, and never another', async () => {
    const refresh = vi.fn(async () => signedIn(2));
    const c = routes({ refresh });
    await c.refresh(browser(id(2), 1, 2), answer(), {});
    expect(refresh).toHaveBeenLastCalledWith(token(2), expect.anything());
    await expect(c.refresh(browser(id(3), 1, 2), answer(), {})).rejects.toMatchObject({ status: 401 });
    // The cookie alone, without the header another site cannot send, renews nothing.
    await expect(c.refresh(request({ cookie: browser(id(1), 1).headers.cookie }), answer(), {})).rejects.toMatchObject({ status: 401 });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('renewal: a token from before the change is exchanged for a cookie', async () => {
    const refresh = vi.fn(async () => signedIn(1));
    const res = answer();
    const body = await routes({ refresh }).refresh(browser('new'), res, { refreshToken: 'old' });
    expect(refresh).toHaveBeenCalledWith('old', expect.anything());
    expect(body).not.toHaveProperty('refreshToken');
    expect(res.cookies[0]).toContain(`so_session_${id(1)}=${token(1)}`);
  });

  it('renewal: a tab on the old version is not signed out because another tab moved', async () => {
    await expect(routes({}).refresh(request({}), answer(), { refreshToken: `session:${id(1)}` })).rejects.toMatchObject({ status: 503 });
  });

  it('a sixth sign-in on one browser: what the service drops loses its cookie', async () => {
    const surplusSessions = vi.fn(async () => [id(1)]);
    const res = answer();
    await routes({ login: async () => signedIn(6), surplusSessions }).login(browser('new', 1, 2, 3, 4, 5), res, {} as never);
    expect(surplusSessions).toHaveBeenCalledWith(expect.objectContaining({ length: 5 }), SESSIONS_PER_BROWSER - 1);
    expect(res.cookies.map((c) => [c.slice(11, 47), /Max-Age=0;/.test(c)])).toEqual([[id(1), true], [id(6), false]]);
  });

  it('log-out: ends its own number only, and never "all" because a number is missing', async () => {
    const logout = vi.fn(async () => ({ ok: true }));
    const res = answer();
    await routes({ logout }).logout(browser(id(1), 1, 2), res, {});
    expect(logout).toHaveBeenCalledWith('u1', undefined, expect.anything(), id(1));
    expect(res.cookies).toEqual([expect.stringMatching(/Max-Age=0;/)]);
    expect(() => routes({ logout }).logout(browser('new'), answer(), {})).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('back from Google: the address carries the number, not a token', async () => {
    const lines: string[] = [];
    const redirect = vi.fn();
    const google = { frontendUrl: 'https://app.example.com', stateMatches: () => true, exchange: async () => ({}) };
    const c = routes({ loginWithGoogle: async () => signedIn(1) });
    Object.assign(c, { google, links: { readGoogleTicket: async () => null } });
    await c.googleCallback({ headers: { 'x-forwarded-host': 'x' } }, { setHeader: (_: string, l: string) => lines.push(l), append: (_: string, l: string) => lines.push(l), redirect }, 'code', 'state');
    expect(redirect).toHaveBeenCalledWith(`https://app.example.com/auth/callback#session=${id(1)}`);
    expect(lines.at(-1)).toContain(token(1));
  });
});
