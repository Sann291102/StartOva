/**
 * The silent-socket gap, and the over-limit subscribe that corrupted state.
 *
 * Reconnects used to happen only when the socket CLOSED. A half-open TCP
 * connection never closes, so the client kept saying "connected" while no tick
 * arrived, and nothing acted on it until someone restarted the bridge. Dhan
 * pings every 10s even with the market shut, so a socket with neither data nor
 * pings for the timeout is dead and is replaced.
 *
 * The watchdog must never kill a healthy socket: it stays unarmed until a ping
 * proves pings reach the client, because a closed market sends no data.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachPingSignal, DhanMarketFeed, MAX_INSTRUMENTS_PER_CONNECTION } from './dhan.feed';

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onclose: ((e: { code?: number; reason?: string }) => void) | null = null;
  onping: (() => void) | null = null;
  readonly sent: string[] = [];
  terminated = false;
  closed = false;
  readyState = 1;
  send(payload: string): void {
    this.sent.push(payload);
  }
  close(): void {
    this.closed = true;
    this.onclose?.({ code: 1000 });
  }
  terminate(): void {
    this.terminated = true;
  }
}

const TIMEOUT = 45_000;

describe('DhanMarketFeed silence watchdog', () => {
  let sockets: FakeSocket[];
  let feed: DhanMarketFeed;
  const statuses: Array<{ status: string; reason?: string }> = [];

  const build = (silenceTimeoutMs: number | undefined = TIMEOUT) => {
    sockets = [];
    statuses.length = 0;
    feed = new DhanMarketFeed({
      accessToken: 'test-token',
      clientId: 'test-client',
      silenceTimeoutMs,
      webSocketFactory: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s as never;
      },
    });
    feed.onStatus((e) => statuses.push({ status: e.status, reason: e.reason }));
  };

  const open = async () => {
    await feed.start();
    sockets[sockets.length - 1].onopen?.();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T05:00:00Z'));
  });
  afterEach(async () => {
    await feed?.stop();
    vi.useRealTimers();
  });

  it('replaces a socket that goes silent after pings were flowing', async () => {
    build();
    await open();
    sockets[0].onping?.();
    vi.advanceTimersByTime(TIMEOUT + 5_000);

    expect(sockets[0].terminated).toBe(true);
    expect(feed.liveness.silenceReconnects).toBe(1);
    expect(statuses.some((s) => s.status === 'error' && /no data or ping from Dhan/.test(s.reason ?? ''))).toBe(true);
    // The replacement is dialled through the normal backoff (about a second).
    vi.advanceTimersByTime(2_000);
    expect(sockets).toHaveLength(2);
  });

  it('keeps a quiet socket that is still being pinged (market closed)', async () => {
    build();
    await open();
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(10_000);
      sockets[0].onping?.();
    }
    expect(sockets[0].terminated).toBe(false);
    expect(sockets).toHaveLength(1);
    expect(feed.liveness.silenceReconnects).toBe(0);
    expect(feed.liveness.armed).toBe(true);
  });

  it('counts data packets as activity', async () => {
    build();
    await open();
    sockets[0].onping?.();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(20_000);
      sockets[0].onmessage?.({ data: Buffer.alloc(0) });
    }
    expect(sockets[0].terminated).toBe(false);
    expect(sockets).toHaveLength(1);
  });

  it('never arms when no ping has ever been seen (factory without ping wiring)', async () => {
    build();
    await open();
    vi.advanceTimersByTime(10 * TIMEOUT);
    expect(sockets[0].terminated).toBe(false);
    expect(sockets).toHaveLength(1);
    expect(feed.liveness.armed).toBe(false);
  });

  it('is off when no timeout is configured', async () => {
    build(0);
    await open();
    sockets[0].onping?.();
    vi.advanceTimersByTime(10 * TIMEOUT);
    expect(sockets[0].terminated).toBe(false);
    expect(feed.liveness.silenceTimeoutMs).toBeNull();
  });

  it('detaches the replaced socket so its late close cannot schedule a second reconnect', async () => {
    build();
    await open();
    sockets[0].onping?.();
    const dead = sockets[0];
    vi.advanceTimersByTime(TIMEOUT + 5_000);
    expect(dead.onclose).toBeNull();
    expect(dead.onmessage).toBeNull();
    vi.advanceTimersByTime(5_000);
    expect(sockets).toHaveLength(2);
  });

  it('a socket that opens and never delivers keeps escalating the backoff', async () => {
    build();
    await open();
    sockets[0].onping?.(); // proves wiring, then nothing more on any socket
    const delays: number[] = [];
    for (let round = 0; round < 3; round++) {
      const before = sockets.length;
      const current = sockets[before - 1];
      while (!current.terminated) vi.advanceTimersByTime(250); // silence kill
      const killedAt = Date.now();
      while (sockets.length === before) vi.advanceTimersByTime(250);
      delays.push(Date.now() - killedAt);
      sockets[sockets.length - 1].onopen?.();
    }
    // 1s, 2s, 4s ladders (with jitter at 50-100%): the third wait is longer than the first.
    expect(delays[2]).toBeGreaterThan(delays[0]);
  });

  it('stop() clears the watchdog', async () => {
    build();
    await open();
    sockets[0].onping?.();
    await feed.stop();
    vi.advanceTimersByTime(10 * TIMEOUT);
    expect(sockets[0].terminated).toBe(false);
    expect(sockets).toHaveLength(1);
  });
});

describe('attachPingSignal', () => {
  it('forwards a ws-style ping event to onping', () => {
    const handlers: Record<string, () => void> = {};
    const raw = { on: (ev: string, fn: () => void) => (handlers[ev] = fn), onping: null as null | (() => void) };
    const socket = attachPingSignal(raw);
    let pinged = 0;
    socket.onping = () => pinged++;
    handlers.ping();
    expect(pinged).toBe(1);
  });

  it('passes through a socket without an event emitter', () => {
    const raw = { send() {}, close() {} };
    expect(attachPingSignal(raw)).toBe(raw);
  });
});

describe('DhanMarketFeed subscription limit', () => {
  const ref = (i: number) => ({ symbol: `S${i}`, securityId: String(i), exchangeSegment: 'NSE_EQ' }) as never;

  it('refuses an over-limit subscribe without storing any of it', async () => {
    const feed = new DhanMarketFeed({
      accessToken: 't',
      clientId: 'c',
      webSocketFactory: () => new FakeSocket() as never,
    });
    const first = Array.from({ length: MAX_INSTRUMENTS_PER_CONNECTION - 10 }, (_, i) => ref(i));
    await feed.subscribe(first, 'quote');
    expect(feed.subscriptionCount).toBe(MAX_INSTRUMENTS_PER_CONNECTION - 10);

    const tooMany = Array.from({ length: 20 }, (_, i) => ref(100_000 + i));
    await expect(feed.subscribe(tooMany, 'quote')).rejects.toThrow(/would exceed/);
    expect(feed.subscriptionCount).toBe(MAX_INSTRUMENTS_PER_CONNECTION - 10);

    // A subscribe that fits still works afterwards.
    await feed.subscribe(tooMany.slice(0, 10), 'quote');
    expect(feed.subscriptionCount).toBe(MAX_INSTRUMENTS_PER_CONNECTION);
  });

  it('does not count refs already subscribed against the limit', async () => {
    const feed = new DhanMarketFeed({
      accessToken: 't',
      clientId: 'c',
      webSocketFactory: () => new FakeSocket() as never,
    });
    const all = Array.from({ length: MAX_INSTRUMENTS_PER_CONNECTION }, (_, i) => ref(i));
    await feed.subscribe(all, 'quote');
    await expect(feed.subscribe(all.slice(0, 50), 'quote')).resolves.toBeUndefined();
    expect(feed.subscriptionCount).toBe(MAX_INSTRUMENTS_PER_CONNECTION);
  });
});
