import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiForThisSession, clearToken, getRefreshToken, getToken, renewSession, setSession } from './api';

/** Renewing the session in the browser. STUBBED: the server's answers and the two storages. */
const access = (sub: string, n: number) => `h.${btoa(JSON.stringify({ sub, n }))}.s`;
const box = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const answer = (status: number, body: object = {}) => new Response(JSON.stringify(body), { status });
const sent = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string).refreshToken;

let server: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('window', { localStorage: box(), sessionStorage: box(), location: { protocol: 'http:' } });
  vi.stubGlobal('document', { cookie: '' });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('fetch', (server = vi.fn()));
  setSession(access('a', 1), 'a1');
});
afterEach(() => vi.unstubAllGlobals());

describe('renewing a session', () => {
  it('logs out the session that is open now, not the one the renewal replaced', async () => {
    server
      .mockResolvedValueOnce(answer(401))
      .mockResolvedValueOnce(answer(200, { accessToken: access('a', 2), refreshToken: 'a2' }))
      .mockResolvedValueOnce(answer(200, { ok: true }));
    await apiForThisSession('/auth/logout');
    expect(server.mock.calls.map(sent)).toEqual(['a1', 'a1', 'a2']);
  });

  it('does not undo a log-out that happened while the answer was on its way', async () => {
    server.mockImplementationOnce(async () => {
      clearToken();
      return answer(200, { accessToken: access('a', 2), refreshToken: 'a2' });
    });
    server.mockResolvedValueOnce(answer(200, { ok: true }));
    expect(await renewSession()).toBe('refused');
    expect([getToken(), getRefreshToken()]).toEqual([null, null]);
    expect(server.mock.calls[1]![0]).toMatch(/\/auth\/logout$/);
    expect(sent(server.mock.calls[1]!)).toBe('a2');
  });

  it('gives up on a server that does not answer, and keeps the person signed in', async () => {
    server.mockRejectedValueOnce(new DOMException('late', 'TimeoutError'));
    expect(await renewSession()).toBe('unavailable');
    expect((server.mock.calls[0]![1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
    expect(getRefreshToken()).toBe('a1');
  });
});
