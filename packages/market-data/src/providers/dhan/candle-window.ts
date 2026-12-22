/**
 * The window the bridge actually fetches for a `/candles?days=N` request.
 *
 * `/feed/candles` is public and `days` runs from 1 to 3650, so every distinct
 * value used to be its own cache key and its own metered Dhan call: a caller
 * stepping through `days` could spend the shared charts budget that paper
 * fills, Sentinel and the scanner also need. Requests are now rounded UP to a
 * small fixed set of windows and the answer is sliced back to what was asked,
 * so any symbol and interval has at most `CANDLE_FETCH_WINDOWS.length` cache
 * entries, whatever the callers send. Intraday requests up to 8 days were
 * already shared this way; this extends the same idea to every request.
 */
export const CANDLE_FETCH_WINDOWS = [8, 30, 90, 180, 365, 730, 1825, 3650] as const;
/** Finer steps for intraday bars, which are far denser per day. */
export const INTRADAY_FETCH_WINDOWS = [8, 15, 30, 60, 90, 180, 365, 730, 1825, 3650] as const;

export function candleFetchDays(requestedDays: number, intraday = false): number {
  const days = Math.max(1, Math.min(3650, Math.floor(Number.isFinite(requestedDays) ? requestedDays : 5)));
  const windows: readonly number[] = intraday ? INTRADAY_FETCH_WINDOWS : CANDLE_FETCH_WINDOWS;
  for (const w of windows) if (days <= w) return w;
  return windows[windows.length - 1];
}
