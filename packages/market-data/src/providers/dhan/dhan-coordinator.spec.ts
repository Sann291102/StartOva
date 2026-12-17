import { describe, expect, it } from 'vitest';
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

    // Success clears charts family after probe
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
