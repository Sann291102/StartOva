import { describe, expect, it } from 'vitest';
import type { InstrumentRef } from '../../contracts/instrument-ref';
import { DhanMarketFeed, type WebSocketLike } from './dhan.feed';

class MockSocket implements WebSocketLike {
  readyState = 1;
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  send(data: string | Uint8Array): void {
    if (typeof data === 'string') this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1000, reason: 'closed' });
  }
}

const NIFTY_REF: InstrumentRef = {
  symbol: 'NIFTY',
  exchangeSegment: 'IDX_I',
  securityId: '13',
};

const BANKNIFTY_REF: InstrumentRef = {
  symbol: 'BANKNIFTY',
  exchangeSegment: 'IDX_I',
  securityId: '25',
};

describe('DhanMarketFeed reconnect subscription integrity', () => {
  it('never creates duplicate subscriptions when subscribing repeatedly or reconnecting after disconnect', async () => {
    const sockets: MockSocket[] = [];
    const feed = new DhanMarketFeed({
      accessToken: 'test-token',
      clientId: 'test-client',
      webSocketFactory: () => {
        const s = new MockSocket();
        sockets.push(s);
        return s;
      },
    });

    await feed.start();
    expect(sockets).toHaveLength(1);
    sockets[0].onopen?.();

    // Subscribe once and again for overlapping symbol — internal subscription map stays 2 unique keys.
    await feed.subscribe([NIFTY_REF, BANKNIFTY_REF], 'quote');
    await feed.subscribe([NIFTY_REF], 'quote');

    // Simulate clean disconnect & immediate restart/reconnect
    await feed.stop();
    await feed.start();
    expect(sockets).toHaveLength(2);
    sockets[1].onopen?.();

    // Expect a single batched subscription packet for ONLY the 2 unique instruments, not 3!
    expect(sockets[1].sent).toHaveLength(1);
    const payload = JSON.parse(sockets[1].sent[0]) as { InstrumentCount: number; InstrumentList: Array<{ SecurityId: string }> };
    expect(payload.InstrumentCount).toBe(2);
    expect(payload.InstrumentList.map((x) => x.SecurityId).sort()).toEqual(['13', '25']);

    await feed.stop();
  });
});
