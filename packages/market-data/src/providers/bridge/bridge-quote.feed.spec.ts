/**
 * Task 5D: the ingestor persists live quotes from the bridge instead of
 * opening a second Dhan socket. Every assertion here is about what must NOT be
 * written as a live price: stand-ins, zeros, repeats, and anything from a
 * bridge that has stopped updating.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMarketFeed, loadMarketDataConfigFromEnv } from '../../registry';
import { BridgeQuoteFeed, ticksFromBridgeSnapshot } from './bridge-quote.feed';

const NOW = new Date('2026-12-22T12:51:40.000Z');
const at = { now: NOW };

const q = (over: Record<string, unknown> = {}) => ({
  instrumentId: '13',
  symbol: 'NIFTY',
  ltp: 25465.2,
  previousClose: 25562.55,
  open: 25570.9,
  high: 25609.55,
  low: 25247.85,
  close: 25465.2,
  bid: null,
  ask: null,
  volume: null,
  priceSource: 'live',
  marketStatus: 'open',
  updatedAt: '2026-12-22T12:51:28.000Z',
  ...over,
});

describe('ticksFromBridgeSnapshot', () => {
  it('maps each group to its Dhan segment and keeps null fields absent', () => {
    const ticks = ticksFromBridgeSnapshot(
      {
        indices: [q()],
        stocks: [q({ instrumentId: '2885', symbol: 'RELIANCE', ltp: 1500, volume: 1000 })],
        commodities: [q({ instrumentId: '559933', symbol: 'GOLD', ltp: 124456 })],
      },
      'dhan',
      at,
    );
    expect(ticks.map((t) => t.ref.exchangeSegment)).toEqual(['IDX_I', 'NSE_EQ', 'MCX_COMM']);
    expect(ticks[0]).toMatchObject({ ref: { symbol: 'NIFTY', securityId: '13' }, ltp: 25465.2, source: 'dhan' });
    expect(ticks[0].bid).toBeUndefined();
    expect(ticks[0].volume).toBeUndefined();
    expect(ticks[1].volume).toBe(1000);
    expect(ticks[0].at.toISOString()).toBe('2026-12-22T12:51:28.000Z');
  });

  it('never turns a previous-close stand-in, a zero or a missing time into a live tick', () => {
    const ticks = ticksFromBridgeSnapshot(
      {
        indices: [
          q({ priceSource: 'previous-close' }),
          q({ priceSource: 'last-session-bar' }),
          q({ ltp: 0 }),
          q({ ltp: null }),
          q({ updatedAt: null }),
          q({ updatedAt: 'not a date' }),
        ],
      },
      'dhan',
      at,
    );
    expect(ticks).toHaveLength(0);
  });

  it('ignores a body that is not a snapshot', () => {
    expect(ticksFromBridgeSnapshot(null, 'dhan')).toEqual([]);
    expect(ticksFromBridgeSnapshot({ indices: 'x' }, 'dhan')).toEqual([]);
  });

  it('drops a "live" price that is no longer current: too old, or its venue closed', () => {
    // On the bridge, `live` means a trade printed in that session, not that the
    // price is current; it keeps the label after the close and when the socket
    // goes quiet.
    const ticks = ticksFromBridgeSnapshot(
      {
        indices: [q({ updatedAt: '2026-12-22T12:41:40.000Z' }), q({ marketStatus: 'closed' })],
      },
      'dhan',
      at,
    );
    expect(ticks).toHaveLength(0);
    expect(
      ticksFromBridgeSnapshot({ indices: [q({ updatedAt: '2026-12-22T12:49:00.000Z' })] }, 'dhan', { now: NOW, maxQuoteAgeMs: 300_000 }),
    ).toHaveLength(1);
  });

  it('allows for the display delay when the bridge serves delayed prices, and only then', () => {
    // 16 minutes old: too old when live, current for a 15-minute delayed view.
    const old = q({ updatedAt: '2026-12-22T12:35:40.000Z' });
    expect(ticksFromBridgeSnapshot({ indices: [old] }, 'dhan', at)).toHaveLength(0);
    expect(
      ticksFromBridgeSnapshot({ indices: [old], display: { mode: 'delayed', delayMinutes: 15, via: 'Dhan' } }, 'dhan', at),
    ).toHaveLength(1);
    expect(
      ticksFromBridgeSnapshot({ indices: [old], display: { mode: 'live', delayMinutes: 0, via: 'Dhan' } }, 'dhan', at),
    ).toHaveLength(0);
  });
});

describe('BridgeQuoteFeed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  function harness(bodies: unknown[]) {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    let i = 0;
    const fetch = vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, headers: init.headers });
      const body = bodies[Math.min(i++, bodies.length - 1)];
      if (body instanceof Error) throw body;
      return { ok: true, status: 200, json: async () => body };
    });
    const feed = new BridgeQuoteFeed({ baseUrl: 'http://127.0.0.1:4600/', pollMs: 2_000, fetch: fetch as never });
    const ticks: unknown[] = [];
    const statuses: Array<{ status: string; reason?: string }> = [];
    feed.onTick((t) => ticks.push(t));
    feed.onStatus((e) => statuses.push({ status: e.status, reason: e.reason }));
    return { feed, fetch, calls, ticks, statuses };
  }

  it('emits only subscribed instruments, once per new update', async () => {
    const body = { indices: [q(), q({ instrumentId: '25', symbol: 'BANKNIFTY' })] };
    const h = harness([body, body, { indices: [q({ updatedAt: '2026-12-22T12:51:30.000Z', ltp: 25466 })] }]);
    await h.feed.subscribe([{ symbol: 'NIFTY', securityId: '13', exchangeSegment: 'IDX_I' }], 'full');
    await h.feed.start();
    expect(h.ticks).toHaveLength(1);
    expect(h.calls[0].url).toBe('http://127.0.0.1:4600/quotes');
    expect(h.calls[0].headers['x-startova-caller']).toBe('market-data');
    expect(h.statuses.at(-1)?.status).toBe('connected');

    await vi.advanceTimersByTimeAsync(2_000); // same updatedAt: nothing new
    expect(h.ticks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000); // newer update
    expect(h.ticks).toHaveLength(2);
    await h.feed.stop();
  });

  it('a bridge that stops updating produces no ticks, so stored quotes show their age', async () => {
    const body = { indices: [q()] };
    const h = harness([body]);
    await h.feed.subscribe([{ symbol: 'NIFTY' }], 'full');
    await h.feed.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.ticks).toHaveLength(1);
    await h.feed.stop();
  });

  it('backs off while the bridge is unreachable and recovers without a restart', async () => {
    const h = harness([new Error('ECONNREFUSED'), new Error('ECONNREFUSED'), { indices: [q()] }]);
    await h.feed.subscribe([{ symbol: 'NIFTY' }], 'full');
    await h.feed.start();
    expect(h.statuses.at(-1)).toMatchObject({ status: 'reconnecting' });
    expect(h.statuses.at(-1)?.reason).toMatch(/bridge unreachable: ECONNREFUSED/);
    await vi.advanceTimersByTimeAsync(4_000); // 2s * 2^1
    expect(h.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(8_000); // 2s * 2^2
    expect(h.fetch).toHaveBeenCalledTimes(3);
    expect(h.statuses.at(-1)?.status).toBe('connected');
    expect(h.ticks).toHaveLength(1);
    await h.feed.stop();
  });

  it('writes nothing on the first poll after a restart when the bridge holds only old prices', async () => {
    // The 5D review finding: the last-emitted map starts empty, so without an
    // age check every old "live" quote was written as fresh.
    const h = harness([{ indices: [q({ updatedAt: '2026-12-22T12:41:40.000Z' })] }]);
    await h.feed.subscribe([{ symbol: 'NIFTY' }], 'full');
    await h.feed.start();
    expect(h.ticks).toHaveLength(0);
    expect(h.statuses.at(-1)?.status).toBe('connected');
    await h.feed.stop();
  });

  it('stop() ends the loop', async () => {
    const h = harness([{ indices: [] }]);
    await h.feed.start();
    await h.feed.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('never needs Dhan credentials', () => {
    expect(() => new BridgeQuoteFeed({ baseUrl: 'http://127.0.0.1:4600' })).not.toThrow();
  });
});

describe('MARKET_DATA_FEED=bridge in the registry', () => {
  it('selects the bridge feed, reads the bridge URL, and keeps the pull provider simulated', () => {
    const config = loadMarketDataConfigFromEnv({ MARKET_DATA_FEED: 'bridge', DHAN_LIVE_URL: 'http://live-feed:4600' });
    expect(config.feed).toBe('bridge');
    expect(config.provider).toBe('simulated');
    expect(config.bridge?.url).toBe('http://live-feed:4600');
    expect(createMarketFeed(config)).toBeInstanceOf(BridgeQuoteFeed);
  });

  it('MARKET_DATA_BRIDGE_URL wins over DHAN_LIVE_URL', () => {
    const config = loadMarketDataConfigFromEnv({
      MARKET_DATA_FEED: 'bridge',
      MARKET_DATA_BRIDGE_URL: 'http://127.0.0.1:4610',
      DHAN_LIVE_URL: 'http://live-feed:4600',
    });
    expect(config.bridge?.url).toBe('http://127.0.0.1:4610');
  });

  it('still defaults to the simulator', () => {
    expect(loadMarketDataConfigFromEnv({}).feed).toBe('simulated');
  });
});
