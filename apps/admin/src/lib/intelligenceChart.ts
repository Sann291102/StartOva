/**
 * Geometry for the admin Intelligence chart (M5 phase 2), framework-free so
 * it is unit-tested. Turns the API's overlays (epoch ms, real prices) into
 * boxes, segments and markers on the chart's own bar times (epoch seconds).
 *
 * Every shape is placed on a bar that exists in the series: a trade's entry
 * or exit time is snapped to the 5-minute bar that contains it. Nothing is
 * drawn at a price the API did not send; a missing level is simply not drawn.
 */
import type { IntelligenceChartOk, IntelligenceChartTrade } from './api';

export const LAYERS = ['zones', 'gaps', 'breaks', 'sweeps', 'vwap', 'trades'] as const;
export type ChartLayer = (typeof LAYERS)[number];

export const LAYER_LABEL: Record<ChartLayer, string> = {
  zones: 'Zones (OB)',
  gaps: 'Fair value gaps',
  breaks: 'Breaks of structure',
  sweeps: 'Sweeps',
  vwap: 'Session VWAP',
  trades: 'Paper trades',
};

/** Gaps are numerous on 5-minute candles: off until asked for. */
export const DEFAULT_LAYERS: ReadonlySet<ChartLayer> = new Set<ChartLayer>(['zones', 'breaks', 'sweeps', 'vwap', 'trades']);

export const COLOR = {
  bull: '#26a69a',
  bear: '#ef5350',
  vwap: '#f5c542',
  entry: '#4aa3ff',
  stop: '#ef5350',
  target: '#26a69a',
  muted: '#8a8f98',
} as const;

export interface ChartBox {
  t1: number;
  t2: number;
  top: number;
  bottom: number;
  color: string;
  /** Broken zones and filled gaps are drawn fainter and dashed. */
  faded: boolean;
  label: string;
}

export interface ChartSegment {
  t1: number;
  t2: number;
  price: number;
  color: string;
  dashed: boolean;
  label: string;
}

export interface ChartMarker {
  time: number;
  position: 'aboveBar' | 'belowBar';
  color: string;
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  text: string;
}

export interface ChartShapes {
  candles: Array<{ time: number; open: number; high: number; low: number; close: number }>;
  /** One run per IST session: VWAP resets each session, so sessions are never joined by a line. */
  vwap: Array<Array<{ time: number; value: number }>>;
  boxes: ChartBox[];
  segments: ChartSegment[];
  markers: ChartMarker[];
}

const sec = (ms: number) => Math.floor(ms / 1000);

/** IST calendar day of an instant: the session key. */
function istDay(ms: number): string {
  return new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
}

/** Split the VWAP points into one run per IST session. */
export function vwapSessions(points: ReadonlyArray<{ t: number; v: number }>): Array<Array<{ time: number; value: number }>> {
  const out: Array<Array<{ time: number; value: number }>> = [];
  let day = '';
  for (const p of points) {
    const d = istDay(p.t);
    if (d !== day) {
      out.push([]);
      day = d;
    }
    out[out.length - 1].push({ time: sec(p.t), value: p.v });
  }
  return out;
}

export function fmtPrice(v: number): string {
  return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * The bar (epoch ms) containing `ms`: the newest bar that opened at or before
 * it, clamped to the loaded candles (a time between sessions lands on the
 * last bar before the break). Null with no candles.
 */
export function barAt(candles: ReadonlyArray<{ t: number }>, ms: number): number | null {
  if (candles.length === 0) return null;
  const first = candles[0].t;
  const last = candles[candles.length - 1].t;
  if (ms <= first) return first;
  if (ms >= last) return last;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (candles[mid].t <= ms) lo = mid;
    else hi = mid - 1;
  }
  return candles[lo].t;
}

/** Is `ms` inside the loaded candle window (bar open of the first to bar close of the last)? */
function inWindow(chart: IntelligenceChartOk, ms: number): boolean {
  const c = chart.candles;
  return c.length > 0 && ms >= c[0].t && ms < c[c.length - 1].t + chart.candleMs;
}

function tradeShapes(chart: IntelligenceChartOk, t: IntelligenceChartTrade, out: ChartShapes): void {
  const entryMs = t.entryAt ? Date.parse(t.entryAt) : null;
  if (entryMs === null || !inWindow(chart, entryMs)) return;
  const last = chart.candles[chart.candles.length - 1].t;
  const exitMs = t.exitAt ? Date.parse(t.exitAt) : null;
  const t1 = barAt(chart.candles, entryMs)!;
  const t2 = exitMs !== null ? barAt(chart.candles, exitMs)! : last;
  const long = t.side === 'long';
  const tag = `${long ? 'Long' : 'Short'} paper`;
  if (t.entryPrice !== null) out.segments.push({ t1: sec(t1), t2: sec(t2), price: t.entryPrice, color: COLOR.entry, dashed: false, label: `${tag} entry ${fmtPrice(t.entryPrice)}` });
  if (t.stopPrice !== null) out.segments.push({ t1: sec(t1), t2: sec(t2), price: t.stopPrice, color: COLOR.stop, dashed: true, label: `Stop ${fmtPrice(t.stopPrice)}` });
  if (t.targetPrice !== null) out.segments.push({ t1: sec(t1), t2: sec(t2), price: t.targetPrice, color: COLOR.target, dashed: true, label: `Target ${fmtPrice(t.targetPrice)}` });
  out.markers.push({ time: sec(t1), position: long ? 'belowBar' : 'aboveBar', color: COLOR.entry, shape: long ? 'arrowUp' : 'arrowDown', text: `${tag} in` });
  if (exitMs !== null && inWindow(chart, exitMs)) {
    const res = t.result ? ` ${t.result.toLowerCase()}` : '';
    out.markers.push({ time: sec(t2), position: long ? 'aboveBar' : 'belowBar', color: COLOR.muted, shape: 'square', text: `Paper out${res}` });
  }
}

/** Everything to draw for the chosen layers. Markers come back sorted by time, as the chart requires. */
export function chartShapes(chart: IntelligenceChartOk, layers: ReadonlySet<ChartLayer>): ChartShapes {
  const last = chart.candles.length ? chart.candles[chart.candles.length - 1].t : 0;
  const out: ChartShapes = {
    candles: chart.candles.map((c) => ({ time: sec(c.t), open: c.o, high: c.h, low: c.l, close: c.c })),
    vwap: layers.has('vwap') ? vwapSessions(chart.vwap) : [],
    boxes: [],
    segments: [],
    markers: [],
  };

  if (layers.has('zones')) {
    for (const z of chart.zones) {
      const demand = z.kind === 'demand';
      out.boxes.push({
        t1: sec(z.formedAt),
        t2: sec(z.brokenAt ?? last),
        top: z.top,
        bottom: z.bottom,
        color: demand ? COLOR.bull : COLOR.bear,
        faded: z.status === 'broken',
        label: `${demand ? 'Demand' : 'Supply'} ${fmtPrice(z.bottom)}–${fmtPrice(z.top)} · ${z.status}${z.touchedAt.length ? `, ${z.touchedAt.length} return${z.touchedAt.length === 1 ? '' : 's'}` : ''}`,
      });
      for (const t of z.touchedAt) {
        out.markers.push({ time: sec(t), position: demand ? 'belowBar' : 'aboveBar', color: demand ? COLOR.bull : COLOR.bear, shape: 'circle', text: 'Retest' });
      }
    }
  }

  if (layers.has('gaps')) {
    for (const g of chart.gaps) {
      out.boxes.push({
        t1: sec(g.at),
        t2: sec(g.filledAt ?? last),
        top: g.top,
        bottom: g.bottom,
        color: g.bullish ? COLOR.bull : COLOR.bear,
        faded: g.filledAt !== null,
        label: `${g.bullish ? 'Bull' : 'Bear'} FVG ${fmtPrice(g.bottom)}–${fmtPrice(g.top)}${g.filledAt !== null ? ' · filled' : ''}`,
      });
    }
  }

  if (layers.has('breaks')) {
    for (const b of chart.breaks) {
      out.segments.push({ t1: sec(b.from), t2: sec(b.at), price: b.level, color: b.side === 'bull' ? COLOR.bull : COLOR.bear, dashed: false, label: `BOS ${fmtPrice(b.level)}` });
    }
  }

  if (layers.has('sweeps')) {
    for (const s of chart.sweeps) {
      out.markers.push({
        time: sec(s.at),
        position: s.bullish ? 'belowBar' : 'aboveBar',
        color: s.bullish ? COLOR.bull : COLOR.bear,
        shape: s.bullish ? 'arrowUp' : 'arrowDown',
        text: `Sweep ${fmtPrice(s.pool)}`,
      });
    }
  }

  if (layers.has('trades')) for (const t of chart.trades) tradeShapes(chart, t, out);

  out.markers.sort((a, b) => a.time - b.time);
  return out;
}

/** Trades whose entry falls outside the candle window: listed in the table, not drawn. */
export function tradesOffChart(chart: IntelligenceChartOk): IntelligenceChartTrade[] {
  return chart.trades.filter((t) => !t.entryAt || !inWindow(chart, Date.parse(t.entryAt)));
}
