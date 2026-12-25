import type { QuoteView } from './last-price';

/**
 * The shares outside F&O, for the market map only.
 *
 * About 2,400 of them. In the main snapshot, which goes to every open page
 * several times a second, they would make it ten times as large; and that
 * snapshot also prices paper orders and is the universe of the scans and
 * agents, which must not change. So they travel apart, on request, as plain
 * rows: `fields` names the columns once.
 */
export const CASH_FIELDS = ['id', 'symbol', 'name', 'ltp', 'previousClose', 'changePct', 'open', 'high', 'low', 'volume', 'session', 'at', 'live'] as const;
export type CashRow = [string, string, string, number | null, number | null, number | null, number | null, number | null, number | null, number | null, string | null, string | null, 0 | 1];

export function cashRow(meta: { securityId: string; symbol: string; displayName: string }, view: QuoteView, day: { open: number | null; high: number | null; low: number | null; volume: number | null }): CashRow {
  return [meta.securityId, meta.symbol, meta.displayName, view.ltp, view.previousClose, view.changePct, day.open, day.high, day.low, day.volume, view.session, view.at, view.source === 'live' ? 1 : 0];
}

/** Newest price time of the rows, for the delayed display: a delayed page must not get a younger one. */
export function newestCashMs(rows: readonly CashRow[]): number | null {
  let newest: number | null = null;
  for (const r of rows) {
    const at = r[11] ? Date.parse(r[11]) : NaN;
    if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

/** The last session of an instrument, from its daily bars: that day's figures and the close before. Null without a usable bar. */
export function lastSessionFromDailyBars(bars: ReadonlyArray<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }>) {
  const good = bars.filter((b) => Number.isFinite(b.close) && b.close > 0).sort((a, b) => a.timestamp - b.timestamp);
  const last = good[good.length - 1];
  if (!last) return null;
  const before = good[good.length - 2];
  // A daily bar is stamped at midnight in India; its close is the price at 15:30.
  return { ltp: last.close, previousClose: before?.close, open: last.open, high: last.high, low: last.low, close: last.close, volume: last.volume, at: new Date(last.timestamp + 15.5 * 3_600_000) };
}
