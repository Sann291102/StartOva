import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getToken, setSession } from '../api';
import { useSessionStore } from './sessionStore';

/**
 * A server that is restarting, busy or unreachable says nothing about whether a
 * person is signed in. Only a refused session ends one.
 *
 * Real `api()` and real storage logic; the network and the two browser stores
 * are stand-ins.
 */
class FakeStorage {
  private data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, String(v));
  removeItem = (k: string) => void this.data.delete(k);
}

const answer = (status: number, body: object = { statusCode: status, message: `status ${status}` }) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** What the server says to each path; `/auth/refresh` is only asked after a 401. */
function serve(routes: { me: () => Response; refresh?: () => Response }) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/auth/refresh')) return (routes.refresh ?? (() => answer(401)))();
    if (url.endsWith('/entitlements/me')) return answer(200, { capabilities: ['sentinel'] });
    return routes.me();
  }));
}
const down = () => {
  throw new TypeError('Failed to fetch');
};
const user = { id: 'u1', email: 'u@example.com' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { sessionStorage: new FakeStorage(), localStorage: new FakeStorage() });
  useSessionStore.setState({ status: 'idle', user: null, capabilities: [], offline: false });
  setSession('access', 'refresh');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('loading the session', () => {
  it.each([429, 500, 502, 503])('keeps it when the server answers %i', async (status) => {
    serve({ me: () => answer(status) });
    await useSessionStore.getState().init();
    expect(getToken()).toBe('access');
    expect(useSessionStore.getState().offline).toBe(true);
  });

  it('keeps it when the access token is old and the renewal cannot be asked', async () => {
    serve({ me: () => answer(401), refresh: () => answer(503) });
    await useSessionStore.getState().init();
    expect(getToken()).toBe('access');

    serve({ me: () => answer(401), refresh: down });
    await useSessionStore.getState().init();
    expect(getToken()).toBe('access');
  });

  it('ends it when the renewal is refused', async () => {
    serve({ me: () => answer(401), refresh: () => answer(401) });
    await useSessionStore.getState().init();
    expect(getToken()).toBeNull();
    expect(useSessionStore.getState()).toMatchObject({ status: 'unauthenticated', offline: false });
  });

  it('comes back by itself once the server answers again', async () => {
    serve({ me: () => answer(503) });
    await useSessionStore.getState().init();
    serve({ me: () => answer(200, user) });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(useSessionStore.getState()).toMatchObject({ status: 'authenticated', offline: false, capabilities: ['sentinel'] });
  });
});
