'use client';

import { useEffect, useRef } from 'react';
import {
  CrosshairMode,
  TickMarkType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { COLOR, chartShapes, type ChartLayer } from '@/lib/intelligenceChart';
import type { IntelligenceChartOk } from '@/lib/api';
import { StructurePrimitive } from './structurePrimitive';

const IST = 'Asia/Kolkata';

function tick(time: Time, type: TickMarkType): string {
  const d = new Date((time as number) * 1000);
  if (type === TickMarkType.DayOfMonth || type === TickMarkType.Month || type === TickMarkType.Year) {
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', timeZone: IST });
  }
  return d.toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: IST });
}

function crosshair(time: Time): string {
  const d = new Date((time as number) * 1000);
  return `${d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: IST })} IST`;
}

/**
 * The admin Intelligence chart: closed 5-minute candles, the session VWAP
 * line, and the structure overlays with their prices. Times on the axis are
 * IST whatever the browser's own zone.
 */
export function IntelligenceChartCanvas({ chart, layers, labels }: { chart: IntelligenceChartOk; layers: ReadonlySet<ChartLayer>; labels: boolean }) {
  const host = useRef<HTMLDivElement | null>(null);
  const api = useRef<{ chart: IChartApi; candles: ISeriesApi<'Candlestick'>; vwap: ISeriesApi<'Line'>[]; primitive: StructurePrimitive } | null>(null);

  // One chart per loaded symbol.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const c = createChart(el, {
      width: el.clientWidth,
      height: 520,
      layout: { background: { color: '#0b0e11' }, textColor: '#c9ccd1', fontSize: 11 },
      grid: { vertLines: { color: 'rgba(255,255,255,0.04)' }, horzLines: { color: 'rgba(255,255,255,0.04)' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.1)' },
      timeScale: { borderColor: 'rgba(255,255,255,0.1)', timeVisible: true, secondsVisible: false, tickMarkFormatter: tick },
      localization: { timeFormatter: crosshair },
    });
    const candles = c.addCandlestickSeries({ upColor: COLOR.bull, downColor: COLOR.bear, wickUpColor: COLOR.bull, wickDownColor: COLOR.bear, borderVisible: false });
    const primitive = new StructurePrimitive();
    candles.attachPrimitive(primitive);
    api.current = { chart: c, candles, vwap: [], primitive };
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) c.applyOptions({ width: w });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      api.current = null;
      c.remove();
    };
  }, [chart.symbol, chart.at]);

  // Data and layers: no new chart, only new shapes.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const s = chartShapes(chart, layers);
    a.candles.setData(s.candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
    // One line per session (VWAP resets daily); only the newest carries the axis label.
    while (a.vwap.length > s.vwap.length) a.chart.removeSeries(a.vwap.pop()!);
    while (a.vwap.length < s.vwap.length) a.vwap.push(a.chart.addLineSeries({ color: COLOR.vwap, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }));
    s.vwap.forEach((run, i) => {
      a.vwap[i].applyOptions({ lastValueVisible: i === s.vwap.length - 1, title: i === s.vwap.length - 1 ? 'VWAP' : '' });
      a.vwap[i].setData(run.map((p) => ({ ...p, time: p.time as UTCTimestamp })));
    });
    a.candles.setMarkers(s.markers.map((m) => ({ ...m, time: m.time as UTCTimestamp })) as SeriesMarker<Time>[]);
    a.primitive.set(s.boxes, s.segments, labels);
  }, [chart, layers, labels]);

  // First load only: show the newest session, not five days squeezed together.
  useEffect(() => {
    const a = api.current;
    if (!a || chart.candles.length === 0) return;
    const n = chart.candles.length;
    a.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 90), to: n + 3 });
  }, [chart.symbol, chart.at, chart.candles.length]);

  return <div ref={host} data-testid="intel-admin-chart" className="w-full overflow-hidden rounded-lg border border-white/10" />;
}
