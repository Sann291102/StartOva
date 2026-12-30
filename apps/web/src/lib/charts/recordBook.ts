import type { Candle } from '@startova/types';
import type { ChartDrawing } from './drawings';
import { judge, onChartNow, verdictInWords, withDrawn, withRemoved, type ChartIdentity, type DrawingRecord } from './records';
import { recordStore } from './recordStore';

/**
 * The records of this visit, for every chart Tara drew on. In memory only, like the steps
 * that "undo" takes back: a drawing does not outlive the page, and neither does its record.
 */
const store = recordStore;

export function noteDrawn(chart: ChartIdentity, source: string, records: readonly DrawingRecord[], candles: readonly Candle[], now = new Date()): void {
  store.all = withDrawn(store.all, chart, source, records, candles, now);
}

export function noteRemoved(seriesKey: string, sources: readonly string[] | null, why: string, now = new Date()): void {
  store.all = withRemoved(store.all, seriesKey, sources, why, now);
}

/**
 * The records of one chart, brought in line with what is really on it. "Undo" and a change
 * of chart move drawings without telling anybody here, and the chart is what counts. When
 * bars ended a drawing in between, that is the reason that is kept.
 */
export function recordsOf(seriesKey: string, drawings: readonly ChartDrawing[], candles: readonly Candle[] = [], now = new Date()): { here: DrawingRecord[]; gone: DrawingRecord[] } {
  const ids = new Set(drawings.map((d) => d.id));
  store.all = store.all.map((r) => {
    if (r.seriesKey !== seriesKey) return r;
    const there = r.shapes.some((id) => ids.has(id));
    if (there && r.gone) { const { gone: _back, ...rest } = r; return rest; }
    if (there || r.gone) return r;
    const ended = verdictInWords(judge(r, candles), candles);
    return { ...r, gone: { at: now.toISOString(), why: ended ? `Later ${ended}` : 'It was taken back, or the chart was changed in between' } };
  });
  return { here: onChartNow(store.all, seriesKey, drawings), gone: store.all.filter((r) => r.seriesKey === seriesKey && r.gone) };
}
