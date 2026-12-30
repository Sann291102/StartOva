import type { Candle } from '@startova/types';
import type { ChartDrawing } from './drawings';
import { onChartNow, withDrawn, withRemoved, type ChartIdentity, type DrawingRecord } from './records';

/**
 * The records of this visit, for every chart Tara drew on. In memory only, like the steps
 * that "undo" takes back: a drawing does not outlive the page, and neither does its record.
 */
let book: DrawingRecord[] = [];

export const forgetRecords = () => { book = []; };

export function noteDrawn(chart: ChartIdentity, source: string, records: readonly DrawingRecord[], candles: readonly Candle[], now = new Date()): void {
  book = withDrawn(book, chart, source, records, candles, now);
}

export function noteRemoved(seriesKey: string, sources: readonly string[] | null, why: string, now = new Date()): void {
  book = withRemoved(book, seriesKey, sources, why, now);
}

/**
 * The records of one chart, brought in line with what is really on it. "Undo" and a change
 * of chart move drawings without telling anybody here, and the chart is what counts.
 */
export function recordsOf(seriesKey: string, drawings: readonly ChartDrawing[], now = new Date()): { here: DrawingRecord[]; gone: DrawingRecord[] } {
  const ids = new Set(drawings.map((d) => d.id));
  book = book.map((r) => {
    if (r.seriesKey !== seriesKey) return r;
    const there = r.shapes.some((id) => ids.has(id));
    if (there && r.gone) { const { gone: _back, ...rest } = r; return rest; }
    return !there && !r.gone ? { ...r, gone: { at: now.toISOString(), why: 'It was taken back, or the chart was changed in between' } } : r;
  });
  return { here: onChartNow(book, seriesKey, drawings), gone: book.filter((r) => r.seriesKey === seriesKey && r.gone) };
}
