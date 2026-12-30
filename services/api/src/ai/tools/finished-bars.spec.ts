import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import { askBridge, finishedBars, marketStructure } from './context-tools';

const NOW = new Date('2026-12-24T11:00:00Z'); // 16:30 in India, the market is closed
const MIN = 60_000;
/** Bars of 15 minutes, the newest one ending at `end`. */
const bars = (n: number, end: Date) => Array.from({ length: n }, (_, i) => { const mid = 100 + Math.sin(i / 3) * 5; return { timestamp: new Date(end.getTime() - (n - i) * 15 * MIN), open: mid, high: mid + 1, low: mid - 1, close: mid + 0.5, volume: 10 }; });
const CLOSE = new Date('2026-12-24T10:00:00Z');
const db = (rows: ReturnType<typeof bars>) => ({ candle: { findMany: vi.fn(async () => [...rows].reverse().map((b) => ({ ...b, bucketStart: b.timestamp, source: 'dhan' }))) } }) as unknown as PrismaService;

describe('finished bars', () => {
  it('are the stored ones when they are of today', async () => {
    const ask = vi.fn();
    expect(await finishedBars(db(bars(40, CLOSE)), 'TITAN', '15m', NOW, 220, ask)).toMatchObject({ source: 'postgres-candle(dhan)' });
    expect(ask).not.toHaveBeenCalled();
  });
  it('come from the price service when nothing or too little is stored', async () => {
    const got = await finishedBars(db([]), 'TITAN', '15m', NOW, 220, async () => bars(60, CLOSE));
    expect(got).toMatchObject({ source: 'live-feed' });
    expect(got!.candles).toHaveLength(60);
    expect((await marketStructure(db(bars(3, CLOSE)), { symbol: 'TITAN' }, NOW, async () => bars(60, CLOSE))).data).toMatchObject({ symbol: 'TITAN', bars: 60 });
  });
  it('that never turned are not called undefined', async () => {
    const rising = bars(60, CLOSE).map((b, i) => ({ ...b, open: 100 + i, high: 101 + i, low: 99.5 + i, close: 100.8 + i }));
    const e = await marketStructure(db([]), { symbol: 'TITAN' }, NOW, async () => rising);
    expect(e.data).toMatchObject({ structure: { state: 'too few turns to name one' } });
    expect(JSON.stringify(e)).not.toContain('undefined');
  });
  it('leave out a bar that is still open', async () => {
    const got = await finishedBars(db([]), 'TITAN', '15m', new Date(CLOSE.getTime() - 5 * MIN), 220, async () => bars(60, CLOSE));
    expect(got!.candles).toHaveLength(59);
  });
  it('stay the stored ones when the price service has none, or older ones', async () => {
    const old = bars(40, new Date('2026-12-23T10:00:00Z'));
    expect((await finishedBars(db(old), 'TITAN', '15m', NOW, 220, async () => null))!.source).toBe('postgres-candle(dhan)');
    expect((await finishedBars(db(old), 'TITAN', '15m', NOW, 220, async () => bars(60, new Date('2026-12-22T10:00:00Z'))))!.source).toBe('postgres-candle(dhan)');
    expect(await finishedBars(db([]), 'TITAN', '15m', NOW, 220, async () => null)).toBeNull();
  });
});

describe('asking the price service', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body })));
  it('reads its bars in order and drops what is no bar', async () => {
    answer({ candles: [{ timestamp: 2_000, open: 1, high: 2, low: 1, close: 2, volume: 5 }, { timestamp: 1_000, open: 1, high: 2, low: 1, close: 1 }, { timestamp: 3_000, open: 1, high: 1, low: 2, close: 1 }] });
    expect((await askBridge('http://feed.test')('TITAN', '15m'))!.map((c) => c.timestamp.getTime())).toEqual([1_000, 2_000]);
    expect(vi.mocked(fetch).mock.calls[0]![0]).toBe('http://feed.test/candles?symbol=TITAN&interval=15m&days=12');
  });
  it('takes a fault for no bars, never for an empty market', async () => {
    for (const body of [{ candles: [], fault: 'rate-limit' }, { candles: [], source: 'error' }, null]) { answer(body); expect(await askBridge('http://feed.test')('TITAN', '1d')).toBeNull(); }
    answer({}, false); expect(await askBridge('http://feed.test')('TITAN', '1d')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); })); expect(await askBridge('http://feed.test')('TITAN', '1d')).toBeNull();
  });
});
