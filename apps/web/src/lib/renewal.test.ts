import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiForThisSession, clearToken, finishLogOuts, getToken, logOutOnServer, renewSession, setSession, startSession } from './api';
import { getSessionId, pendingLogOuts } from './session-storage';

/** Renewing the session in the browser. STUBBED: the server's answers and the two storages. */
const access = (sub: string, n: number) => `h.${btoa(JSON.stringify({ sub, n }))}.s`;
const box = (start: Record<string, string> = {}) => {
  const m = new Map(Object.entries(start));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), all: () => Object.fromEntries(m) };
};
const answer = (status: number, body: object = {}) => new Response(JSON.stringify(body), { status });
const renewed = (sub: string, n: number, sessionId: string) => answer(200, { accessToken: access(sub, n), sessionId });
type Box = ReturnType<typeof box>;

let server: ReturnType<typeof vi.fn>;
let device: Box;
/** Look at another tab, or open one. */
const focus = (tab: Box) => (vi.stubGlobal('window', { localStorage: device, sessionStorage: tab, location: { protocol: 'http:' } }), tab);
const sent = () => server.mock.calls.map(([url, o]) => [String(url).split('/').pop(), (o as { headers: Record<string, string> }).headers['X-Session'], JSON.parse((o as { body?: string }).body ?? '{}').refreshToken]);

beforeEach(() => {
  device = box();
  focus(box());
  vi.stubGlobal('document', { cookie: '' });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('fetch', (server = vi.fn()));
});
afterEach(() => vi.unstubAllGlobals());

describe('renewing a session', () => {
  beforeEach(() => setSession(access('a', 1), 'S1'));

  it('sends the number of this tab and the cookie, and stores no 30-day token', async () => {
    server.mockResolvedValueOnce(renewed('a', 2, 'S1'));
    expect(await renewSession()).toBe('renewed');
    expect(sent()).toEqual([['refresh', 'S1', undefined]]);
    expect(server.mock.calls[0]![1]).toMatchObject({ credentials: 'include' });
    expect(device.all()).toEqual({ startova_token: access('a', 2), startova_session: 'S1' });
  });

  it('does not undo a log-out of this tab while the answer was on its way', async () => {
    server.mockImplementationOnce(async () => (clearToken(), renewed('a', 2, 'S1')));
    expect(await renewSession()).toBe('refused');
    expect([getToken(), getSessionId()]).toEqual([null, null]);
  });

  it('does not bring back on the device what another tab logged out or replaced', async () => {
    const other = box();
    server.mockImplementationOnce(async () => {
      const mine = window.sessionStorage as unknown as Box;
      focus(other);
      setSession(access('b', 1), 'S2');
      focus(mine);
      return renewed('a', 2, 'S1');
    });
    expect(await renewSession()).toBe('renewed');
    expect(getSessionId()).toBe('S1');
    expect(device.all()).toEqual({ startova_token: access('b', 1), startova_session: 'S2' });
  });

  it('gives up on a server that does not answer, and keeps the person signed in', async () => {
    server.mockRejectedValueOnce(new DOMException('late', 'TimeoutError'));
    expect(await renewSession()).toBe('unavailable');
    expect((server.mock.calls[0]![1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
    expect(getSessionId()).toBe('S1');
  });
});

describe('a log-out that does not reach the server', () => {
  it('is finished at the next page load, and not forgotten before', async () => {
    setSession(access('a', 1), 'S1');
    server.mockRejectedValue(new TypeError('no connection'));
    await logOutOnServer();
    clearToken();
    await finishLogOuts();
    expect(pendingLogOuts()).toEqual(['S1']);
    server.mockReset().mockResolvedValueOnce(renewed('a', 2, 'S1')).mockResolvedValueOnce(answer(200, { ok: true }));
    await finishLogOuts();
    expect(sent()).toEqual([['refresh', 'S1', undefined], ['logout', 'S1', undefined]]);
    expect([pendingLogOuts(), getToken()]).toEqual([[], null]);
  });

  it('is nothing to finish when the session was over anyway', async () => {
    setSession(access('a', 1), 'S1');
    server.mockResolvedValue(answer(401));
    await logOutOnServer();
    expect(pendingLogOuts()).toEqual([]);
  });
});

describe('back from Google', () => {
  it('a number that is not ours changes nothing for the person who is signed in', async () => {
    setSession(access('a', 1), 'S1');
    server.mockResolvedValueOnce(answer(401));
    expect(await startSession('S9')).toBe(false);
    expect([getToken(), getSessionId()]).toEqual([access('a', 1), 'S1']);
    server.mockResolvedValueOnce(renewed('b', 1, 'S2'));
    expect(await startSession('S2')).toBe(true);
    expect([getToken(), getSessionId()]).toEqual([access('b', 1), 'S2']);
  });
});

/** OLD TOKEN: what a browser holds that signed in before the change. */
describe('a person who was signed in before the change', () => {
  const old = { startova_token: access('a', 1), startova_refresh_token: 'r1', startova_tab_claimed: '1' };
  beforeEach(() => {
    device = box({ startova_token: access('a', 1), startova_refresh_token: 'r1', 'startova_refresh:a': 'r1' });
  });

  it('stays signed in, in both tabs, and the old token is gone from the browser', async () => {
    const one = focus(box(old));
    server.mockResolvedValueOnce(renewed('a', 2, 'S1'));
    expect(await renewSession()).toBe('renewed');
    const two = focus(box({ ...old }));
    server.mockResolvedValueOnce(renewed('a', 3, 'S1'));
    expect(await renewSession()).toBe('renewed');
    expect(sent()).toEqual([['refresh', 'new', 'r1'], ['refresh', 'S1', undefined]]);
    expect(JSON.stringify([device.all(), one.all(), two.all()])).not.toContain('r1');
  });

  it('tells its other tabs also when it signed in long ago, before they shared a token', async () => {
    device = box({ startova_token: access('a', 1), startova_refresh_token: 'r1' });
    focus(box(old));
    server.mockResolvedValueOnce(renewed('a', 2, 'S1'));
    await renewSession();
    focus(box({ ...old }));
    server.mockResolvedValueOnce(renewed('a', 3, 'S1'));
    await renewSession();
    expect(sent()[1]).toEqual(['refresh', 'S1', undefined]);
  });

  it('a new tab never mixes one person with the session number of another', () => {
    // Anna moved; then Ben, in a tab on the old version, signed in or renewed.
    device = box({ startova_session: 'anna', startova_token: access('b', 1), startova_refresh_token: 'ben' });
    focus(box());
    expect(getToken()).toBe(access('b', 1));
    expect(getSessionId()).toBeNull();
  });

  it('signing in again removes an old token that was kept for all tabs', () => {
    focus(box());
    setSession(access('a', 2), 'S5');
    expect(JSON.stringify(device.all())).not.toContain('r1');
  });

  it('logs out properly: gets its number first', async () => {
    focus(box(old));
    server.mockResolvedValueOnce(renewed('a', 2, 'S1')).mockResolvedValueOnce(answer(200, { ok: true }));
    await apiForThisSession('/auth/logout');
    expect(sent()).toEqual([['refresh', 'new', 'r1'], ['logout', 'S1', undefined]]);
  });

  it('does not come back after a log-out in another tab', async () => {
    focus(box(old));
    clearToken();
    focus(box({ ...old }));
    expect(await renewSession()).toBe('refused');
    expect(server).not.toHaveBeenCalled();
  });
});
