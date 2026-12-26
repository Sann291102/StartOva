import type { OHLCV } from '@luxalgo/vela';
import type { CandleInterval } from '@startova/types';
import { fetchDhanCandles } from '@/lib/dhanLiveFeed';

/** The lengths the source has, by the words of the chart library, and how far back each goes. */
const FINER: Record<string, { interval: CandleInterval; days: number }> = {
  '1': { interval: '1m', days: 5 },
  '5': { interval: '5m', days: 30 },
  '15': { interval: '15m', days: 60 },
  '60': { interval: '1h', days: 90 },
  D: { interval: '1d', days: 365 },
  '1D': { interval: '1d', days: 365 },
};

/** Shorter candles for the Magnifier. None when the source has none so far back: it then says so. */
export async function finerCandles(symbol: string, timeframe: string, from: number, now = Date.now()): Promise<OHLCV[]> {
  const kind = FINER[timeframe];
  if (!kind || from < now - kind.days * 86_400_000) return [];
  const bars = await fetchDhanCandles(symbol, kind.interval, kind.days);
  return bars.map((b) => ({ time: new Date(b.timestamp).getTime(), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })).sort((a, b) => a.time - b.time);
}
