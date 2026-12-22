import type { HistoricalExample } from './types';

/**
 * How a historical example names itself (Task 4D): instrument, exchange,
 * timeframe, the IST dates it covers and the data source. Pure, so it is
 * unit-tested; an unreadable date shows as "—", never as a guess.
 */

const SOURCE_LABEL: Record<string, string> = { dhan: 'Dhan market data' };
const TIMEFRAME_LABEL: Record<HistoricalExample['timeframe'], string> = { '1d': 'Daily candles', '15m': '15-minute candles' };

/** A candle's open time in IST: the date for daily candles, date and time for intraday. */
export function formatCandleTime(iso: string, timeframe: HistoricalExample['timeframe']): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const date = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  if (timeframe === '1d') return date;
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
  return `${date}, ${time} IST`;
}

export function exampleProvenance(e: HistoricalExample): string {
  const source = SOURCE_LABEL[e.source] ?? e.source;
  return `${e.name} · ${e.exchange} · ${TIMEFRAME_LABEL[e.timeframe]} · ${formatCandleTime(e.from, e.timeframe)} to ${formatCandleTime(e.to, e.timeframe)} · Source: ${source}`;
}
