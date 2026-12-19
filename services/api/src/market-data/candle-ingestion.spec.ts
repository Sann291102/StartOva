import { describe, expect, it, vi } from 'vitest';
import {
  CandleIngestionService,
  DAILY_MAX_BACKFILL_DAYS,
  INTRADAY_MAX_BACKFILL_DAYS,
  clampSyncDays,
  isPlaceholderBar,
} from './candle-ingestion.service';

describe('CandleIngestionService bounds and filtering', () => {
  it('clamps intraday and daily backfill requests within Dhan limits', () => {
    expect(clampSyncDays('15m', 500)).toBe(INTRADAY_MAX_BACKFILL_DAYS);
    expect(clampSyncDays('1d', 1000)).toBe(DAILY_MAX_BACKFILL_DAYS);
    expect(clampSyncDays('15m', 0)).toBe(1);
    expect(clampSyncDays('1d', 30)).toBe(30);
  });

  it('drops zero-volume placeholder bars and preserves valid OHLCV bars', () => {
    expect(isPlaceholderBar({ timestamp: 1, open: 100, high: 100, low: 100, close: 100, volume: 0 })).toBe(true);
    expect(isPlaceholderBar({ timestamp: 1, open: 0, high: 0, low: 0, close: 0, volume: 0 })).toBe(true);
    expect(isPlaceholderBar({ timestamp: 1, open: 100, high: 102, low: 99, close: 101, volume: 0 })).toBe(false);
    expect(isPlaceholderBar({ timestamp: 1, open: 100, high: 100, low: 100, close: 100, volume: 10 })).toBe(false);
  });

  it('includes Indian index & benchmark equities only (never BTCUSDT or GOLD)', () => {
    const svc = new CandleIngestionService({} as never, { register: vi.fn(), isLeader: () => true } as never);
    const symbols = svc.targetSymbols();
    expect(symbols).toEqual(expect.arrayContaining(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']));
    expect(symbols).not.toContain('BTCUSDT');
    expect(symbols).not.toContain('GOLD');
  });

  it('idempotently upserts 15m and 1d bars and updates lastSuccessfulIngestionAt', async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const prisma = {
      instrument: {
        findMany: vi.fn().mockResolvedValue([{ id: 'inst-nifty', symbol: 'NIFTY' }]),
      },
      candle: {
        upsert,
        findFirst: vi.fn().mockResolvedValue({ bucketStart: new Date('2026-12-15T08:00:00.000Z') }),
      },
    };
    const svc = new CandleIngestionService(prisma as never, { register: vi.fn(), isLeader: () => true } as never);

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('NIFTY') && url.includes('interval=15m')) {
        return new Response(
          JSON.stringify({
            source: 'dhan',
            candles: [
              { timestamp: Date.parse('2026-12-15T08:00:00.000Z'), open: 25940, high: 25955, low: 25938, close: 25950, volume: 1200 },
              { timestamp: Date.parse('2026-12-15T08:15:00.000Z'), open: 25950, high: 25950, low: 25950, close: 25950, volume: 0 },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          source: 'dhan',
          candles: [{ timestamp: Date.parse('2026-12-14T18:30:00.000Z'), open: 25900, high: 26000, low: 25880, close: 25950, volume: 0 }],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    try {
      const status = await svc.syncAll({ now: new Date('2026-12-15T08:05:00.000Z') });
      expect(status.lastSuccessfulIngestionAt).not.toBeNull();
      expect(status.candlesWrittenLastPass).toBe(2);
      expect(upsert).toHaveBeenCalledTimes(2);
      expect(upsert.mock.calls[0][0].create.source).toBe('dhan');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
