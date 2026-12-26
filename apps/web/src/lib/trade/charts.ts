import type { Candle, CandleInterval } from '@startova/types';
import type { ChartTimeframe } from '@/lib/store/workspaceStore';

/** What Replay, several charts and the chart tools share with the chart of Trade. Pure. */

/** How far back each candle time reaches: the most the source answers in one question. */
export const TIMES: Record<ChartTimeframe, { interval: CandleInterval; days: number; minutes?: number }> = {
  '1m': { interval: '1m', days: 5, minutes: 1 },
  '5m': { interval: '5m', days: 30, minutes: 5 },
  '15m': { interval: '15m', days: 60, minutes: 15 },
  '1H': { interval: '1h', days: 90, minutes: 60 },
  '1D': { interval: '1d', days: 365 },
  '1W': { interval: '1d', days: 1_095 },
};

export const CHART_STYLES = [
  { value: 'candles', label: 'Candles' }, { value: 'area', label: 'Area' }, { value: 'line', label: 'Line' },
  { value: 'bars', label: 'Bars' }, { value: 'linemarkers', label: 'Line with points' }, { value: 'stepline', label: 'Step line' },
  { value: 'baseline', label: 'Baseline' }, { value: 'columns', label: 'Columns' }, { value: 'heikinashi', label: 'Heikin Ashi' },
] as const;
export type ChartStyle = (typeof CHART_STYLES)[number]['value'];
export const isChartStyle = (v: unknown): v is ChartStyle => CHART_STYLES.some((s) => s.value === v);

const IST = 5.5 * 3_600_000;
const DAY = 86_400_000;
export const timeOf = (c: Pick<Candle, 'timestamp'>) => new Date(c.timestamp).getTime();
/** The day in India of a moment, YYYY-MM-DD. */
export const dayOf = (at: number) => new Date(at + IST).toISOString().slice(0, 10);

/** Weekly candles from daily ones: the week of India from Monday. The first week may be a part of one. */
export function weekly(candles: readonly Candle[]): Candle[] {
  const out: Candle[] = [];
  let week = NaN;
  for (const c of candles) {
    const day = Math.floor((timeOf(c) + IST) / DAY);
    // Day 0 of the count was a Thursday.
    const monday = day - ((day + 3) % 7);
    const last = out[out.length - 1];
    if (!last || monday !== week) { week = monday; out.push({ ...c }); }
    else out[out.length - 1] = { ...last, high: Math.max(last.high, c.high), low: Math.min(last.low, c.low), close: c.close, volume: last.volume + c.volume };
  }
  return out;
}

// ---------------------------------------------------------------- replay

export const SPEEDS = [{ value: '1', label: '1×' }, { value: '2', label: '2×' }, { value: '4', label: '4×' }] as const;
export type Speed = (typeof SPEEDS)[number]['value'];
export const pauseOf = (speed: Speed) => 1_000 / Number(speed);

/** The last candle at or before the end of a day, as its place in the list. Before the first one: the first. */
export function placeOfDay(times: readonly number[], day: string): number {
  const end = Date.parse(`${day}T00:00:00Z`) - IST + DAY;
  let at = 0;
  for (let i = 0; i < times.length; i += 1) if (times[i]! < end) at = i;
  return at;
}

export interface ReplayNote { symbol: string; time: string; text: string; at: string }
export const NOTE_MOST = 600;
/** The account keeps 8 KB of notes; a little is left free. */
const NOTES_BYTES = 7_500;

/** The notes with this one in its place. An empty one is taken away. Null when they no longer fit. */
export function withNote(notes: readonly ReplayNote[], note: ReplayNote): ReplayNote[] | null {
  const others = notes.filter((n) => n.symbol !== note.symbol || n.time !== note.time);
  const text = note.text.trim().slice(0, NOTE_MOST);
  if (!text) return others;
  const next = [{ ...note, text }, ...others];
  return new TextEncoder().encode(JSON.stringify({ notes: next })).length > NOTES_BYTES ? null : next;
}

export function readNotes(raw: unknown): ReplayNote[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((n): n is ReplayNote => !!n && typeof n === 'object' && ['symbol', 'time', 'text', 'at'].every((k) => typeof (n as Record<string, unknown>)[k] === 'string'));
}

// ---------------------------------------------------------- several charts

export const COUNTS = [1, 2, 4, 8] as const;
export type Count = (typeof COUNTS)[number];
export const MANY_TIMES = ['5m', '15m', '1H', '1D'] as const;
export type ManyTime = (typeof MANY_TIMES)[number];
export interface ManyCharts {
  /** How prices are drawn on the charts of Trade. */
  style: ChartStyle;
  /** Board meetings and news under their days on the chart of Trade. */
  events: boolean;
  count: Count;
  /** Always eight; the first `count` are shown, so a smaller number forgets nothing. */
  charts: Array<{ symbol: string; time: ManyTime }>;
  together: { time: boolean; pointer: boolean; symbol: boolean };
}
export const FIRST_CHARTS: ManyCharts = {
  style: 'candles',
  events: true,
  count: 4,
  charts: ['NIFTY', 'BANKNIFTY', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'ICICIBANK', 'SBIN'].map((symbol) => ({ symbol, time: '1D' })),
  together: { time: true, pointer: true, symbol: false },
};

export function readCharts(raw: unknown): ManyCharts {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ManyCharts, unknown>>;
  const list = Array.isArray(r.charts) ? (r.charts as unknown[]) : [];
  const t = (r.together && typeof r.together === 'object' ? r.together : {}) as Record<string, unknown>;
  const yes = (v: unknown, first: boolean) => (typeof v === 'boolean' ? v : first);
  return {
    style: isChartStyle(r.style) ? r.style : FIRST_CHARTS.style,
    events: yes(r.events, true),
    count: COUNTS.find((n) => n === r.count) ?? FIRST_CHARTS.count,
    charts: FIRST_CHARTS.charts.map((first, i) => {
      const kept = (list[i] ?? {}) as Record<string, unknown>;
      return {
        symbol: typeof kept.symbol === 'string' && /^[A-Z0-9&_.\-/ ]{1,40}$/i.test(kept.symbol) ? kept.symbol : first.symbol,
        time: MANY_TIMES.find((x) => x === kept.time) ?? first.time,
      };
    }),
    together: { time: yes(t.time, true), pointer: yes(t.pointer, true), symbol: yes(t.symbol, false) },
  };
}

/** Another instrument in one chart, or in all of them when the symbol moves together. */
export const withSymbol = (c: ManyCharts, at: number, symbol: string): ManyCharts => ({ ...c, charts: c.charts.map((x, i) => (i === at || c.together.symbol ? { ...x, symbol } : x)) });
export const withTime = (c: ManyCharts, at: number, time: ManyTime): ManyCharts => ({ ...c, charts: c.charts.map((x, i) => (i === at || c.together.time ? { ...x, time } : x)) });

// -------------------------------------------------------- a line of the person

/** The lines an alert can stand on: straight ones, and level ones of a single point. */
const STRAIGHT = new Set(['trendline', 'ray', 'extendedline', 'infoline', 'trendangle', 'arrow']);
const LEVEL = new Set(['hline', 'hray']);
interface Drawn { id: string; type: string; anchors: ReadonlyArray<{ time: number; price: number }>; visible?: boolean }
export const isAlertLine = (d: Pick<Drawn, 'type'>) => STRAIGHT.has(d.type) || LEVEL.has(d.type);

export interface LineNow {
  /** The price of the line at the newest candle. */
  value: number;
  /** What it moves with every candle. */
  step: number;
  /** The newest candle. */
  from: number;
}

/** Where a drawn line stands at the newest candle, carried on to the right. Null when it is upright or an end is off the candles. */
export function lineNow(line: Drawn, times: readonly number[]): LineNow | null {
  const last = times.length - 1;
  if (last < 1) return null;
  const [a, b] = line.anchors;
  const from = times[last]!;
  if (!a || !Number.isFinite(a.price)) return null;
  const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
  const sure = (value: number, step: number): LineNow | null => (value > 0 ? { value: round(value, 2), step: round(step, 6), from } : null);
  if (LEVEL.has(line.type)) return sure(a.price, 0);
  if (!STRAIGHT.has(line.type) || !b) return null;
  const place = (at: number): number | null => {
    if (at < times[0]!) return null;
    // An end in the free room on the right stands past the last candle; its place there is not certain.
    if (at > from + (from - times[last - 1]!)) return null;
    let i = 0;
    while (i < last && times[i + 1]! <= at) i += 1;
    return i;
  };
  const [i, j] = [place(a.time), place(b.time)];
  if (i === null || j === null || i === j) return null;
  const step = (b.price - a.price) / (j - i);
  return sure(a.price + step * (last - i), step);
}
