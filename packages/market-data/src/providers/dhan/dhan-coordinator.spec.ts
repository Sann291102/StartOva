import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DhanRequestCoordinator, endpointFamily } from './dhan-coordinator';
import { DhanUpstreamError } from './dhan-fault';

describe('endpointFamily', () => {
  it('routes Dhan REST paths to their proper endpoint family', () => {
    expect(endpointFamily('/charts/intraday')).toBe('charts');
    expect(endpointFamily('/charts/historical')).toBe('charts');
    expect(endpointFamily('/optionchain')).toBe('optionchain');
    expect(endpointFamily('/optionchain/expirylist')).toBe('optionchain');
    expect(endpointFamily('/data/companyinfo')).toBe('companyinfo');
  });
});

describe('DhanRequestCoordinator', () => {
  it('isolates circuit breakers by endpoint family so /charts 429 does not block /optionchain', () => {
    let t = 1_000_000;
    const coord = new DhanRequestCoordinator({ now: () => t });

    coord.noteError(
      '/charts/intraday',
      new DhanUpstreamError('rate-limit', 429, 'DH-904 too many requests', '/charts/intraday'),
      'sentinel',
    );

    expect(coord.isOpen('charts', 'api')?.kind).toBe('rate-limit');
    expect(coord.isOpen('/charts/historical')?.kind).toBe('rate-limit');
    // Unrelated families MUST stay open for business!
    expect(coord.isOpen('optionchain')).toBeNull();
    expect(coord.isOpen('/optionchain')).toBeNull();
    expect(coord.isOpen('companyinfo')).toBeNull();

    // Success clears charts family after probe, which comes when the pause is over
    t += 15_001;
    coord.noteSuccess('/charts/intraday');
    expect(coord.isOpen('charts')).toBeNull();
    expect(coord.stats().totalRateLimitEvents).toBe(1);
    expect(coord.stats().consumers.find((c) => c.consumer === 'sentinel')?.rateLimitRejects).toBe(1);
  });

  it('paces concurrent chart misses in a FIFO queue instead of slamming Dhan simultaneously', async () => {
    let t = 10_000;
    const sleeps: number[] = [];
    const coord = new DhanRequestCoordinator({
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
      families: { charts: { minGapMs: 220, maxWaitMs: 5_000 } },
    });

    const callTimes: number[] = [];
    await Promise.all(
      ['NIFTY', 'BANKNIFTY', 'SENSEX'].map((sym) =>
        coord.schedule(
          'charts',
          async () => {
            callTimes.push(t);
            return sym;
          },
          'api',
        ),
      ),
    );

    expect(callTimes).toEqual([10_000, 10_220, 10_440]);
    expect(sleeps).toEqual([220, 220]);
    const stats = coord.stats();
    expect(stats.families.charts.upstreamCalls).toBe(3);
    expect(stats.families.charts.queueWaitMsMax).toBeGreaterThanOrEqual(440);
  });

  it('sheds excess queued requests above maxWaitMs and tracks attribution cleanly', async () => {
    let t = 10_000;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const coord = new DhanRequestCoordinator({
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
      families: { optionchain: { minGapMs: 3_100, maxWaitMs: 3_500 } },
    });

    const p1 = coord.schedule('optionchain', () => firstGate, 'web');
    const p2 = coord.schedule('optionchain', async () => 'second', 'sentinel');
    await expect(coord.schedule('optionchain', async () => 'third', 'api')).rejects.toThrow(/Shed rather than queued/);

    releaseFirst();
    await expect(p1).resolves.toBeUndefined();
    await expect(p2).resolves.toBe('second');

    const stats = coord.stats();
    expect(stats.totalQueueShed).toBe(1);
    expect(stats.consumers.find((c) => c.consumer === 'api')?.rateLimitRejects).toBe(1);
  });
});

/**
 * REGRESSION, 30 December 2026. Dhan took 1.6 s to answer a chart request in market hours, not
 * the 0.2 s of the days before. One request at a time, a scan of 230 shares then needs six
 * minutes, and a new candle closes every five: the records of the agents came up to 35 minutes late.
 */
describe('a slow Dhan', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const slow = (ms: number, log: { starts: number[]; now: number; most: number }) => async () => {
    log.starts.push(Date.now());
    log.most = Math.max(log.most, ++log.now);
    await new Promise((r) => setTimeout(r, ms));
    log.now -= 1;
  };
  const newLog = () => ({ starts: [] as number[], now: 0, most: 0 });

  it('does not slow the pace of the charts: the limit is on requests a second, not on open ones', async () => {
    const coord = new DhanRequestCoordinator({ families: { charts: { maxWaitMs: 600_000 } } }), log = newLog(), from = Date.now();
    let done = 0;
    const all = Promise.all(Array.from({ length: 230 }, () => coord.schedule('charts', slow(1_600, log)).then(() => { done = Date.now(); })));
    await vi.runAllTimersAsync();
    await all;
    expect((done - from) / 1000, 'seconds for 230 shares').toBeLessThan(60);
    const gaps = log.starts.slice(1).map((t, i) => t - log.starts[i]!);
    expect(Math.min(...gaps), 'never faster than before').toBeGreaterThanOrEqual(220);
    expect(log.most).toBeLessThanOrEqual(8);
    expect(coord.stats().families.charts).toMatchObject({ queueDepth: 0, upstreamCalls: 230 });
  });

  it('never has more than its share open, however slow it gets', async () => {
    const coord = new DhanRequestCoordinator({ families: { charts: { maxWaitMs: 600_000, maxInFlight: 3 } } }), log = newLog();
    const all = Promise.all(Array.from({ length: 20 }, () => coord.schedule('charts', slow(10_000, log))));
    await vi.runAllTimersAsync();
    await all;
    expect(log.most).toBe(3);
  });

  it('leaves the option chain at one request at a time', async () => {
    const coord = new DhanRequestCoordinator({ families: { optionchain: { maxWaitMs: 60_000 } } }), log = newLog();
    const all = Promise.all([1, 2, 3].map(() => coord.schedule('optionchain', slow(5_000, log))));
    await vi.runAllTimersAsync();
    await all;
    expect(log.most).toBe(1);
  });
});

/** REGRESSION, 28 December 2026: Dhan refused, and for four hours a pass read 12 of 230 shares. */
describe('after a refusal', () => {
  const refused = () => new DhanUpstreamError('rate-limit', 429, 'DH-904 too many requests', '/charts/intraday');
  const at = () => { let t = 1_000_000; return { now: () => t, sleep: async (ms: number) => { t += ms; }, pass: (ms: number) => { t += ms; } }; };

  it('forgets the requests it turned away, so the queue does not fill up with nothing', async () => {
    const clock = at(), coord = new DhanRequestCoordinator(clock);
    const first = coord.schedule('charts', async () => { coord.noteError('/charts/intraday', refused()); throw refused(); });
    const waiting = Array.from({ length: 5 }, () => coord.schedule('charts', async () => 'read'));
    expect((await Promise.allSettled([first, ...waiting])).every((r) => r.status === 'rejected')).toBe(true);
    expect(coord.stats().families.charts.queueDepth).toBe(0);
  });

  it('is not ended by the answer to a call that was open before it', async () => {
    const clock = at(), coord = new DhanRequestCoordinator(clock);
    coord.noteError('/charts/intraday', refused());
    coord.noteSuccess('/charts/intraday');
    expect(coord.isOpen('charts')?.kind).toBe('rate-limit');
    clock.pass(15_001);
    expect(coord.isOpen('charts')).toBeNull();
    coord.noteSuccess('/charts/intraday');
    coord.noteError('/charts/intraday', refused());
    expect(coord.stats().families.charts.breaker.consecutive, 'an answer after the pause starts the count anew').toBe(1);
  });

  it('goes slower, and finds its way back to the old pace', async () => {
    const clock = at(), coord = new DhanRequestCoordinator(clock), gap = () => coord.stats().families.charts.gapMs;
    expect(gap()).toBe(220);
    coord.noteError('/charts/intraday', refused());
    expect(gap()).toBe(440);
    // Requests that were open at the same moment tell nothing new.
    coord.noteError('/charts/intraday', refused());
    expect(gap()).toBe(440);
    clock.pass(20_000);
    coord.noteError('/charts/intraday', refused());
    expect(gap()).toBe(880);
    clock.pass(60_000);
    for (let i = 0; i < 400; i++) coord.noteSuccess('/charts/intraday');
    expect(gap()).toBe(220);
  });

  it('keeps the pace of the option chain, which Dhan states', () => {
    const coord = new DhanRequestCoordinator(at());
    coord.noteError('/optionchain', new DhanUpstreamError('rate-limit', 429, 'x', '/optionchain'));
    expect(coord.stats().families.optionchain.gapMs).toBe(3_100);
  });
});
