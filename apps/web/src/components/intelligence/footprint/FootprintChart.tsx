'use client';

import { useEffect, useRef } from 'react';
import { NativeRenderer, Vela, type OHLCV } from '@luxalgo/vela';
import { InlineSeriesFeed } from '@/components/charts/vela/VelaChartView';
import { FOOTPRINT_STYLE, FOOT_PX, ensureFootprintStyle, type FootprintLayerData } from '@/lib/charts/vela/footprintLayer';
import { buildVelaConfigPatch, readStartOvaTheme } from '@/lib/charts/vela/theme';
import type { FootprintSeriesBar } from '@/lib/intelligence/footprint/rows';
import { useSettingsStore } from '@/lib/store/settingsStore';

/** The first view: as many candles as fit with room for both numbers. */
const CANDLE_PX = 80;
const PRICES_PX = 66;
const AXIS_PX = 24;
/** The colours of the ground the chart stands on; on the stage, up and down are its own green and red. */
function lookOf(el: Element) {
  const css = getComputedStyle(el), t = readStartOvaTheme(el);
  const read = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
  const upColor = read('--green', t.upColor), downColor = read('--red', t.downColor);
  return { ...t, upColor, downColor, accent: read('--accent', t.textColor), theme: { ...t.theme, upColor, downColor } };
}
const istDay = (ms: number) => Math.floor((ms + 19_800_000) / 86_400_000);
const ohlc = (b: FootprintSeriesBar): OHLCV => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: 0 });

export interface FootprintChartProps {
  symbol: string;
  minutes: number;
  bars: readonly FootprintSeriesBar[];
  tick: number;
  steps: number | null;
  ratio: number;
  /** The shade of the stage; the chart reads its colours again when it changes. */
  shade: string;
  label: string;
  onMode: (rows: boolean) => void;
  /** The candle whose footprint is open beside it, by its start. */
  open: number | null;
  /** A click on the chart: the start of the candle there, or null beside the candles. A drag is not a click. */
  onCandle: (time: number | null) => void;
  onPlace: (x: number) => void;
}

/** One footprint on Vela. A new stock or candle length is a new chart (`key` at the caller); everything else flows in. */
export default function FootprintChart({ symbol, minutes, bars, tick, steps, ratio, shade, label, onMode, open, onCandle, onPlace }: FootprintChartProps) {
  const box = useRef<HTMLDivElement>(null);
  const live = useRef<{ chart: Vela; renderer: NativeRenderer; feed: InlineSeriesFeed; shown: readonly FootprintSeriesBar[] } | null>(null);
  const now = useRef({ bars, tick, steps, ratio, onMode, open, onPlace, onCandle });
  now.current = { bars, tick, steps, ratio, onMode, open, onPlace, onCandle };

  const push = useRef(() => {});
  push.current = () => {
    const el = box.current, l = live.current;
    if (!el || !l) return;
    const { bars: b, onCandle: _, ...rest } = now.current;
    const t = lookOf(el);
    const data: FootprintLayerData = {
      ...rest, bars: new Map(b.map((x) => [x.time, x])),
      colors: { text: t.textColor, muted: t.mutedColor, card: t.cardColor, line: t.border2Color, up: t.upColor, down: t.downColor, accent: t.accent, font: t.theme.fontFamily ?? 'sans-serif' },
    };
    l.renderer.setNativeData(FOOTPRINT_STYLE, data);
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    ensureFootprintStyle();
    const first = now.current.bars;
    const theme = lookOf(el);
    const feed = new InlineSeriesFeed(first.map(ohlc), symbol, false);
    const renderer = new NativeRenderer();
    const chart = new Vela(el, { symbol, timeframe: String(minutes), live: true, theme: theme.theme, volume: false, currentPriceLine: true, nativeBackend: 'auto', drawings: false, height: '100%' }, { renderer, dataFeed: feed });
    live.current = { chart, renderer, feed, shown: first };
    // The mark would lie on the delta of the first candle. The licence allows a visible credit
    // on the same screen in its place: the legend's "Charts by Vela".
    chart.renderer.set('attribution', false);
    // A renderer that is handed in does not read the chart's own options. Without motion the
    // price on the axis is always a real one, never a step on the way to it.
    chart.renderer.set('priceStyle', FOOTPRINT_STYLE);
    for (const motion of ['intro', 'animLiveBar', 'animAutoscale']) chart.renderer.set(motion, false);
    const style = () => {
      const t = lookOf(el);
      chart.setTheme(t.theme);
      const plot = Math.max(120, el.clientHeight - AXIS_PX);
      chart.renderer.applyConfig({ ...buildVelaConfigPatch(t, useSettingsStore.getState().prefs.appearance, { timezone: 'Asia/Kolkata' }), margins: { top: 9, bottom: Math.min(45, ((FOOT_PX + 14) / plot) * 100), right: 0.6 } });
      push.current();
    };
    style();
    const frame = () => {
      const b = now.current.bars;
      if (!b.length) return;
      const room = el.clientWidth - PRICES_PX;
      // A phone takes narrower candles rather than fewer than four.
      // Normal candles alone need no room for numbers: the last session as far as it fits.
      const plain = b.every((x) => !x.rows.length);
      const session = b.length - b.findIndex((x) => istDay(x.time) === istDay(b[b.length - 1]!.time));
      const fit = plain ? Math.max(1, Math.min(session, Math.floor(room / 7))) : Math.max(3, Math.floor(room / (room < 400 ? 70 : CANDLE_PX)));
      // Half a candle more on the left, so the first one is whole.
      const fromBar = b[Math.max(0, Math.min(b.length - 1, b.length - fit))]!;
      const toBar = b[b.length - 1]!;
      chart.setVisibleRange({ from: fromBar.time - minutes * 30_000, to: toBar.time + minutes * 36_000 });
    };
    const offLoad = chart.on('load:end', frame);
    const offClick = renderer.onClick((e) => now.current.onCandle(e.time));
    const themes = new MutationObserver(style);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-candle-up', 'data-candle-down'] });
    // One chart alone has room for more candles than one of four.
    let width = el.clientWidth;
    const size = new ResizeObserver(() => { style(); if (Math.abs(el.clientWidth - width) > 120) frame(); width = el.clientWidth; });
    size.observe(el);
    restyle.current = style;
    return () => { offLoad(); offClick(); themes.disconnect(); size.disconnect(); live.current = null; chart.destroy(); };
    // The caller gives a new `key` for a new stock or candle length.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const restyle = useRef(() => {});
  useEffect(() => restyle.current(), [shade]);

  useEffect(() => {
    const l = live.current;
    if (!l) return;
    const was = l.shown;
    l.shown = bars;
    push.current();
    if (was === bars || !bars.length) return;
    const last = was[was.length - 1]?.time ?? -Infinity;
    // Older candles arrived (the history after the first rows): load the series again.
    if (was[0]?.time !== bars[0]!.time || was.length === 0) {
      l.feed.setBars(bars.map(ohlc));
      void l.chart.setMarket({ symbol, timeframe: String(minutes), bars: bars.length }).catch(() => undefined);
      return;
    }
    for (const b of bars) if (b.time >= last) l.feed.pushBar(ohlc(b));
  }, [bars, minutes, symbol]);
  useEffect(() => push.current(), [tick, steps, ratio, onMode, open]);
  // Opened with the keys or the buttons, a candle may stand outside the picture: the chart moves, the zoom stays.
  useEffect(() => {
    const chart = live.current?.chart, seen = open === null ? null : chart?.getVisibleRange();
    if (!chart || !seen || open === null || (open >= seen.from && open <= seen.to)) return;
    const half = (seen.to - seen.from) / 2;
    chart.setVisibleRange({ from: open - half, to: open + half });
  }, [open]);

  return (
    <div ref={box} role="img" aria-label={label} data-chart-engine="vela" className="absolute inset-0 overflow-hidden" />
  );
}
