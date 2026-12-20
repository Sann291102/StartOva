import type { Candle, CandleInterval } from '@startova/types';
import type { OHLCV } from '@luxalgo/vela';

/**
 * Bidirectional timeframe mapping between StartOva's UI/backend intervals and
 * Vela's canonical timeframe strings (uppercase `'1D'`/`'1W'`, bare minutes
 * `'1'`/`'5'`/`'15'`/`'60'`).
 *
 * Keeps `Asia/Kolkata` trading-day alignment consistent across historical REST
 * bars (Dhan raw IST midnight = 18:30Z prior day) and Postgres-persisted daily
 * bars (00:00Z UTC).
 */

export type StartOvaUiTimeframe = '1m' | '5m' | '15m' | '1H' | '1D' | '1W';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const TO_VELA_TIMEFRAME: Record<CandleInterval | StartOvaUiTimeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '1H': '60',
  '1d': '1D',
  '1D': '1D',
  '1W': '1W',
};

export const VELA_TO_BACKEND_INTERVAL: Record<string, CandleInterval> = {
  '1': '1m',
  '1m': '1m',
  '5': '5m',
  '5m': '5m',
  '15': '15m',
  '15m': '15m',
  '60': '1h',
  '1h': '1h',
  '1H': '1h',
  D: '1d',
  '1D': '1d',
  '1d': '1d',
  W: '1d',
  '1W': '1d',
  '1w': '1d',
};

export const INTRADAY_MINUTES_MAP: Readonly<Record<string, number>> = {
  '1': 1,
  '1m': 1,
  '5': 5,
  '5m': 5,
  '15': 15,
  '15m': 15,
  '60': 60,
  '1h': 60,
  '1H': 60,
};

/** Measured Dhan API lookback ceilings (see ChartPanel.tsx audit). */
export const DHAN_MAX_INTRADAY_DAYS = 90;
export const DHAN_MAX_DAILY_DAYS = 365;

export function toVelaTimeframe(tf: CandleInterval | StartOvaUiTimeframe): string {
  return TO_VELA_TIMEFRAME[tf] ?? '15';
}

export function isWeeklyTimeframe(tf: string): boolean {
  return tf === '1W' || tf === 'W' || tf === '1w';
}

export function isDailyOrHigherTimeframe(tf: string): boolean {
  return tf === '1D' || tf === 'D' || tf === '1d' || isWeeklyTimeframe(tf);
}

export function toBackendInterval(velaTf: string): CandleInterval {
  return VELA_TO_BACKEND_INTERVAL[velaTf] ?? '15m';
}

export function clampDaysForDhan(interval: CandleInterval, requestedDays: number): number {
  const safe = Number.isFinite(requestedDays) && requestedDays > 0 ? Math.ceil(requestedDays) : 5;
  const max = interval === '1d' ? DHAN_MAX_DAILY_DAYS : DHAN_MAX_INTRADAY_DAYS;
  return Math.min(safe, max);
}

/**
 * Convert StartOva `Candle[]` (Date timestamps) into Vela `OHLCV[]` (epoch ms),
 * sorted ascending and deduplicated by `time` (last occurrence wins).
 */
export function candlesToVelaOhlcv(candles: readonly Candle[]): OHLCV[] {
  if (candles.length === 0) return [];
  const byTime = new Map<number, OHLCV>();
  for (const c of candles) {
    const time = c.timestamp instanceof Date ? c.timestamp.getTime() : Number(c.timestamp);
    if (!Number.isFinite(time)) continue;
    if (!Number.isFinite(c.open) || !Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) {
      continue;
    }
    byTime.set(time, {
      time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
    });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/**
 * Aggregate ascending daily bars into Monday–Friday IST weekly bars.
 * Preserves the exact open of the first session, highest high, lowest low,
 * close of the last session, and summed volume.
 */
export function aggregateDailyToWeekly(bars: readonly OHLCV[]): OHLCV[] {
  if (bars.length === 0) return [];
  const buckets = new Map<number, OHLCV>();

  for (const bar of bars) {
    const istMs = bar.time + IST_OFFSET_MS;
    const istDate = new Date(istMs);
    // UTC day-of-week of the IST-shifted instant: 0=Sun, 1=Mon, ..., 6=Sat.
    const dow = istDate.getUTCDay();
    const offsetDays = dow === 0 ? 6 : dow - 1;
    const weekStartIstMidnight = Date.UTC(
      istDate.getUTCFullYear(),
      istDate.getUTCMonth(),
      istDate.getUTCDate() - offsetDays,
    );
    const key = weekStartIstMidnight - IST_OFFSET_MS;

    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        time: key,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume ?? 0,
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume = (existing.volume ?? 0) + (bar.volume ?? 0);
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

/**
 * Canonical IST trading day key (`YYYY-MM-DD`) for an epoch-ms timestamp.
 */
export function istDateKey(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Normalize daily bar timestamps so identical IST trading sessions share one
 * exact epoch-ms slot (IST midnight = 18:30Z prior day, matching Dhan bridge
 * `/candles` output and `liveCandle.ts`'s `istDayStart`).
 */
export function normalizeDailyBarTime(ms: number): number {
  return Math.floor((ms + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
}

/**
 * Format an epoch-ms instant as IST `YYYY-MM-DD` / `HH:mm`.
 */
export function formatIstShort(ms: number, includeTime: boolean): string {
  const d = new Date(ms);
  const date = d.toLocaleString('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' });
  if (!includeTime) return date;
  const time = d.toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
  return `${date} ${time}`;
}
