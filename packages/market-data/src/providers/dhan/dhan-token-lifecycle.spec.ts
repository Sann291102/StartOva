import { describe, expect, it, vi } from 'vitest';
import type { InstrumentRef } from '../../contracts/instrument-ref';
import { DhanCredential, type ResolvedCredential } from './dhan-credential';
import { decodeDhanTokenExpiry, minutesUntil } from './dhan-token-expiry';
import { DhanMarketFeed, type WebSocketLike } from './dhan.feed';

/** A syntactically valid, unsigned JWT with the given `exp` (seconds). */
function jwt(expSeconds: number, extra: Record<string, unknown> = {}): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${enc({ alg: 'HS512', typ: 'JWT' })}.${enc({ exp: expSeconds, ...extra })}.signature`;
}

describe('decodeDhanTokenExpiry', () => {
  it('reads the exp claim', () => {
    const exp = Math.floor(Date.parse('2026-12-18T01:49:00Z') / 1000);
    expect(decodeDhanTokenExpiry(jwt(exp))?.toISOString()).toBe('2026-12-18T01:49:00.000Z');
  });

  it('returns null for anything that is not a JWT with a numeric exp', () => {
    expect(decodeDhanTokenExpiry(null)).toBeNull();
    expect(decodeDhanTokenExpiry('opaque-token')).toBeNull();
    expect(decodeDhanTokenExpiry('a.b.c')).toBeNull();
    expect(decodeDhanTokenExpiry(jwt(Number.NaN))).toBeNull();
  });

  it('minutesUntil goes negative once past', () => {
    const now = Date.parse('2026-12-17T10:00:00Z');
    expect(minutesUntil('2026-12-17T11:30:00Z', now)).toBe(90);
    expect(minutesUntil(new Date('2026-12-17T09:59:00Z'), now)).toBe(-1);
    expect(minutesUntil(null, now)).toBeNull();
  });
});

describe('DhanCredential token lifecycle', () => {
  function harness(initial: ResolvedCredential | null) {
    let now = Date.parse('2026-12-17T03:00:00Z');
    let current = initial;
    const resolve = vi.fn(async () => current);
    const cred = new DhanCredential({
      resolve,
      now: () => now,
      fingerprint: (t) => `fp:${t.slice(-6)}`,
    });
    return {
      cred,
      resolve,
      set: (next: ResolvedCredential | null) => (current = next),
      advance: (ms: number) => (now += ms),
    };
  }

  it('refresh() picks up a renewed token immediately, without waiting for the proactive refresh', async () => {
    const h = harness({ accessToken: 'old-token-AAAAAA', source: 'env' });
    expect(await h.cred.get()).toBe('old-token-AAAAAA');
    h.set({ accessToken: 'new-token-BBBBBB', source: 'env' });
    // Not stale yet, so get() keeps the old one...
    expect(await h.cred.get()).toBe('old-token-AAAAAA');
    // ...but refresh() re-reads the source now.
    expect(await h.cred.refresh()).toBe('new-token-BBBBBB');
    expect(h.cred.state().fingerprint).toBe('fp:BBBBBB');
  });

  it('reports the advisory expiry and flags a lapsed token without treating it as stale', async () => {
    const h = harness({
      accessToken: 'tok-CCCCCC',
      source: 'env',
      tokenExpiresAt: new Date('2026-12-17T04:00:00Z'),
    });
    await h.cred.get();
    expect(h.cred.state().tokenExpiresAt).toBe('2026-12-17T04:00:00.000Z');
    expect(h.cred.lapsed).toBe(false);
    h.advance(61 * 60_000);
    expect(h.cred.lapsed).toBe(true);
    // Advisory expiry must not turn every read into a re-resolution. (One
    // proactive refresh is due after an hour; after that, reads are cached.)
    await h.cred.get();
    const calls = h.resolve.mock.calls.length;
    await h.cred.get();
    await h.cred.get();
    expect(h.resolve.mock.calls.length).toBe(calls);
  });

  it('never exposes the token itself in state()', async () => {
    const h = harness({ accessToken: 'secret-token-value-DDDDDD', source: 'env' });
    await h.cred.get();
    expect(JSON.stringify(h.cred.state())).not.toContain('secret-token-value');
  });
});

class MockSocket implements WebSocketLike {
  readyState = 1;
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  constructor(readonly url: string) {}
  send(data: string | Uint8Array): void {
    if (typeof data === 'string') this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1000, reason: 'closed' });
  }
}

const NIFTY: InstrumentRef = { symbol: 'NIFTY', exchangeSegment: 'IDX_I', securityId: '13' };

describe('DhanMarketFeed.updateAccessToken', () => {
  it('reconnects with the new token and replays subscriptions', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockSocket[] = [];
      const feed = new DhanMarketFeed({
        accessToken: 'old-token',
        clientId: 'client',
        webSocketFactory: (url) => {
          const s = new MockSocket(url);
          sockets.push(s);
          return s;
        },
      });
      await feed.start();
      sockets[0].onopen?.();
      await feed.subscribe([NIFTY], 'quote');
      expect(sockets[0].url).toContain('token=old-token');

      expect(feed.updateAccessToken('new-token')).toBe(true);
      // The old socket was closed; the reconnect is scheduled on the backoff.
      await vi.advanceTimersByTimeAsync(2_000);
      expect(sockets).toHaveLength(2);
      expect(sockets[1].url).toContain('token=new-token');
      expect(sockets[1].url).not.toContain('old-token');

      sockets[1].onopen?.();
      const replay = JSON.parse(sockets[1].sent[0]) as { InstrumentList: Array<{ SecurityId: string }> };
      expect(replay.InstrumentList.map((i) => i.SecurityId)).toEqual(['13']);
      await feed.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is a no-op for the token already in use', async () => {
    const sockets: MockSocket[] = [];
    const feed = new DhanMarketFeed({
      accessToken: 'same-token',
      clientId: 'client',
      webSocketFactory: (url) => {
        const s = new MockSocket(url);
        sockets.push(s);
        return s;
      },
    });
    await feed.start();
    sockets[0].onopen?.();
    expect(feed.updateAccessToken('same-token')).toBe(false);
    expect(sockets).toHaveLength(1);
    await feed.stop();
  });

  it('dials immediately when it was waiting to reconnect with a dead token', async () => {
    vi.useFakeTimers();
    try {
      const sockets: MockSocket[] = [];
      const feed = new DhanMarketFeed({
        accessToken: 'dead-token',
        clientId: 'client',
        maxReconnectDelayMs: 30_000,
        webSocketFactory: (url) => {
          const s = new MockSocket(url);
          sockets.push(s);
          return s;
        },
      });
      await feed.start();
      // Server drops the connection (as it does for a refused token).
      sockets[0].close();
      expect(sockets).toHaveLength(1);
      feed.updateAccessToken('good-token');
      expect(sockets).toHaveLength(2);
      expect(sockets[1].url).toContain('token=good-token');
      await feed.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
