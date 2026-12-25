'use client';

import { useEffect, useRef, useState } from 'react';
import { Vela, type BarRange, type MarketDataFeed, type MarketConfig, type OHLCV, type SymbolInfo } from '@luxalgo/vela';
import type { Candle } from '@startova/types';
import { cn } from '@startova/ui';
import type { ChartDrawing } from '@/lib/charts/drawings';
import { useSettingsStore } from '@/lib/store/settingsStore';
import {
  buildVelaConfigPatch,
  readCssToken,
  readStartOvaTheme,
} from '@/lib/charts/vela/theme';
import {
  STARTOVA_DRAWINGS_LAYER_ID,
  ensureStartOvaDrawingsLayer,
} from '@/lib/charts/vela/drawingsLayer';
import {
  STARTOVA_LEVELS_LAYER_ID,
  ensureStartOvaLevelsLayer,
  type VelaLevelSpec,
} from '@/lib/charts/vela/levelOverlayLayer';
import { chartMarkersToTimelineMarks } from '@/lib/charts/vela/marksAdapter';
import { finerCandles } from '@/lib/charts/vela/finerCandles';
import { candlesToVelaOhlcv } from '@/lib/charts/vela/timeframeMap';
import {
  VELA_ATTRIBUTION_LABEL,
  VELA_ATTRIBUTION_URL,
  isEditableTarget,
  loadPersistedDrawings,
  savePersistedDrawings,
} from '@/lib/charts/vela/symbolSafety';
import {
  AVERAGE_TYPES,
  averageLength,
  registerVelaController,
  unregisterVelaController,
} from '@/lib/charts/vela/chartControl';
import type { Inputs } from '@/lib/charts/vela/indicatorEntry';
import { ReadingRenderer } from '@/lib/charts/vela/readingRenderer';
import { ensureTaraStarLayer, exactView } from '@/lib/charts/vela/starLayer';
import { usePlay } from '@/lib/charts/motion/usePlay';
import { VelaErrorBoundary } from './VelaErrorBoundary';
import { IndicatorPickerBar } from './IndicatorPickerBar';
import type { ChartMarker, ChartPriceLine } from '@/lib/charts/types';

export interface VelaChartViewProps {
  candles: Candle[];
  height?: number;
  className?: string;
  'aria-label'?: string;
  priceLines?: ChartPriceLine[];
  markers?: ChartMarker[];
  intervalMinutes?: number;
  liveLast?: number;
  fitKey?: string;
  seriesType?: 'candlestick' | 'area';
  /** One of the styles of the chart (`CHART_STYLES`). Without it `seriesType` decides. */
  priceStyle?: string;
  /** A second instrument as a line, with candles of the same length. Both then stand on a scale of percent, from 0% at the left edge. */
  compare?: { symbol: string; candles: Candle[] } | null;
  /** The name the source of candles knows this chart by, so the Magnifier can ask for shorter ones. */
  sourceSymbol?: string;
  drawings?: ChartDrawing[];
  /** Enable Vela's interactive 79-tool drawing toolbar (default false). */
  showDrawingToolbar?: boolean;
  /** Show compact StartOva native indicator picker bar above chart (default false). */
  showIndicatorBar?: boolean;
  /** Enable volume indicator when symbol has volume data (default false). */
  showVolume?: boolean;
  /** The candles carry volume, so what needs it can be offered. `showVolume` implies it. */
  hasVolume?: boolean;
  /** Opens and closes the drawing tools from outside; without it the chart decides by its size. */
  toolsOpen?: boolean;
  /** Logarithmic price scale (default false). */
  logScale?: boolean;
  /** LocalStorage key scope for persisting manual user drawings. */
  persistenceKey?: string;
  /** LocalStorage key for persisting active native indicators across TF switches (defaults to symbol). */
  indicatorPersistKey?: string;
  /** Account/user scope separating persisted drawings/indicators across logins (defaults to 'local'). */
  persistenceScope?: string;
  /** Optional display symbol label passed to Vela. */
  symbol?: string;
  /** Opt in to Tara's chart controller registry (only primary active chart). */
  registerAssistantControl?: boolean;
  /** Optional callback giving parent access to the live Vela instance. */
  onChartReady?: (chart: Vela | null) => void;
}

/**
 * Lightweight in-memory `MarketDataFeed` for prop-driven Vela charts.
 *
 * Gives TRUE O(1) forming-bar live updates (`onBar`) with ZERO full series
 * reload and ZERO zoom/pan reset when `liveLast` ticks.
 */
export class InlineSeriesFeed implements MarketDataFeed {
  private bars: OHLCV[] = [];
  private onBarCb: ((bar: OHLCV) => void) | null = null;
  private ticker: string;
  private volume: boolean;
  private readonly others = new Map<string, OHLCV[]>();
  private readonly otherCbs = new Map<string, (bar: OHLCV) => void>();
  /** The length of the candles it holds, in the words of the library. */
  timeframe = '';
  /** Candles of another length, or none. */
  finer: (timeframe: string, from: number) => Promise<OHLCV[]> = async () => [];

  constructor(initialBars: OHLCV[], ticker: string, volume: boolean) {
    this.bars = initialBars;
    this.ticker = ticker;
    this.volume = volume;
  }

  setBars(next: OHLCV[], ticker?: string, volume?: boolean): void {
    this.bars = next;
    if (ticker) this.ticker = ticker;
    if (volume !== undefined) this.volume = volume;
  }

  pushBar(bar: OHLCV): void {
    if (this.bars.length > 0 && this.bars[this.bars.length - 1].time === bar.time) {
      this.bars[this.bars.length - 1] = bar;
    } else {
      this.bars.push(bar);
    }
    this.onBarCb?.(bar);
  }

  /** The candles of a second instrument, for the comparison. */
  setOther(symbol: string, bars: OHLCV[] | null): void {
    if (!bars) { this.others.delete(symbol); return; }
    this.others.set(symbol, bars);
    if (bars.length > 0) this.otherCbs.get(symbol)?.(bars[bars.length - 1]);
  }

  async load(): Promise<OHLCV[]> {
    return this.bars;
  }

  /** What the comparison and the Magnifier ask for. Never the candles of this chart under another name or length. */
  async loadRange(cfg: MarketConfig, range: BarRange): Promise<OHLCV[]> {
    const other = cfg.symbol ? this.others.get(cfg.symbol) : undefined;
    const from = range.from ?? 0, to = range.to ?? Infinity;
    const bars = other ?? (cfg.symbol && cfg.symbol !== this.ticker ? [] : !cfg.timeframe || cfg.timeframe === this.timeframe ? this.bars : await this.finer(cfg.timeframe, from));
    return bars.filter((b) => b.time >= from && b.time <= to);
  }

  subscribe(cfg: MarketConfig, onBar: (bar: OHLCV) => void): () => void {
    const symbol = cfg.symbol;
    if (symbol && this.others.has(symbol)) {
      this.otherCbs.set(symbol, onBar);
      return () => { if (this.otherCbs.get(symbol) === onBar) this.otherCbs.delete(symbol); };
    }
    this.onBarCb = onBar;
    return () => {
      if (this.onBarCb === onBar) this.onBarCb = null;
    };
  }

  symbolInfo(): SymbolInfo {
    return {
      ticker: this.ticker,
      timezone: 'Asia/Kolkata',
      session: '0915-1530',
      session_extended: '0900-1530',
      mintick: 0.05,
      volume: this.volume,
      ohlc: true,
    };
  }
}

/**
 * Structural signature of the closed series — changes ONLY when history truly
 * reloads (new symbol, timeframe, or bar count/closed values), NOT on every
 * live LTP mutation of the forming bar.
 */
function historySignature(bars: readonly OHLCV[], fitKey: string, intervalMinutes?: number): string {
  const tf = intervalMinutes ?? 'D';
  if (bars.length === 0) return `${fitKey}|${tf}|0`;
  const first = bars[0];
  const prev = bars.length > 1 ? bars[bars.length - 2] : bars[0];
  const last = bars[bars.length - 1];
  return `${fitKey}|${tf}|${bars.length}|${first.time}|${prev.time}:${prev.close}|${last.time}:${last.open}`;
}

function tfStringFromMinutes(intervalMinutes?: number): string {
  if (!intervalMinutes) return '1D';
  return String(intervalMinutes);
}

function VelaChartInner({
  candles,
  height = 320,
  className,
  intervalMinutes,
  liveLast,
  fitKey = '',
  priceLines,
  markers,
  seriesType = 'candlestick',
  priceStyle,
  compare,
  sourceSymbol,
  drawings,
  showDrawingToolbar = false,
  showIndicatorBar = false,
  showVolume = false,
  hasVolume = false,
  toolsOpen,
  logScale = false,
  persistenceKey,
  indicatorPersistKey,
  persistenceScope = 'local',
  symbol = 'STARTOVA',
  registerAssistantControl = false,
  onChartReady,
  ...aria
}: VelaChartViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<Vela | null>(null);
  const rendererRef = useRef<ReadingRenderer | null>(null);
  const feedRef = useRef<InlineSeriesFeed | null>(null);
  const [readyChart, setReadyChart] = useState<Vela | null>(null);
  // Auto-collapse the 79-tool drawing toolbar on narrow mobile viewports or
  // compact stacked tiles (< 300px tall) so candles and attribution have full
  // room; users can toggle it open anytime via `Tools`.
  const [toolsOwn, setToolsVisible] = useState<boolean>(() =>
    height >= 300 && (typeof window !== 'undefined' ? window.innerWidth >= 640 : true),
  );

  const toolsVisible = toolsOpen ?? toolsOwn;

  /** The view of the person before Tara moved closer, until they touch the chart. */
  const ownViewRef = useRef<{ from: number; to: number } | null>(null);
  const lastSigRef = useRef<string>('');
  const lastLoadedPersistKeyRef = useRef<string>('');
  const lastDirectionRef = useRef<'up' | 'down'>('up');
  const barsRef = useRef<OHLCV[]>([]);
  const drawingsRef = useRef<ChartDrawing[] | undefined>(drawings);
  const levelsRef = useRef<VelaLevelSpec[]>([]);
  drawingsRef.current = drawings;
  levelsRef.current = (priceLines ?? []).map((p) => ({
    price: p.price,
    title: p.title,
    colorToken: p.colorToken,
    dashed: p.dashed,
  }));

  const chartChrome = useSettingsStore((s) => {
    const a = s.prefs.appearance;
    return `${a.showChartGrid}|${a.showCrosshair}|${a.hollowUpCandles}`;
  });

  // Mount Vela chart once per container lifecycle.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    ensureStartOvaDrawingsLayer();
    ensureStartOvaLevelsLayer();
    ensureTaraStarLayer();

    const initialBars = candlesToVelaOhlcv(candles);
    barsRef.current = initialBars;
    lastDirectionRef.current =
      initialBars.length < 2 || initialBars[initialBars.length - 1].close >= initialBars[0].close ? 'up' : 'down';

    const resolvedTheme = readStartOvaTheme();
    const appearance = useSettingsStore.getState().prefs.appearance;
    const feed = new InlineSeriesFeed(initialBars, symbol, showVolume || hasVolume);
    feed.timeframe = tfStringFromMinutes(intervalMinutes);
    const renderer = new ReadingRenderer();
    feedRef.current = feed;
    rendererRef.current = renderer;

    const chart = new Vela(
      el,
      {
        symbol,
        timeframe: tfStringFromMinutes(intervalMinutes),
        live: true,
        theme: resolvedTheme.theme,
        priceStyle: (priceStyle ?? (seriesType === 'area' ? 'area' : 'candles')) as 'candles',
        logScale,
        currentPriceLine: true,
        nativeBackend: 'auto',
        animations: false,
        drawings: showDrawingToolbar && toolsVisible,
        height: '100%',
      },
      { renderer, dataFeed: feed },
    );

    renderer.paneOrder = () => chart.panes.list().sort((a, b) => a.order - b.order).map((p) => p.id);
    chart.renderer.set('priceAxisTicks', renderer.noteScale);

    chartRef.current = chart;
    lastSigRef.current = historySignature(initialBars, fitKey, intervalMinutes);

    // Keep default Vela attribution mark enabled (Apache-2.0 NOTICE §4(d)).
    chart.renderer.set('attribution', true);
    chart.renderer.applyConfig(
      buildVelaConfigPatch(resolvedTheme, appearance, {
        areaDirection: lastDirectionRef.current,
        timezone: 'Asia/Kolkata',
      }),
    );

    // Push initial StartOva overlay channels.
    renderer.setNativeData(STARTOVA_DRAWINGS_LAYER_ID, drawingsRef.current ?? []);
    renderer.setNativeData(STARTOVA_LEVELS_LAYER_ID, levelsRef.current);

    if (showVolume) {
      chart.addNativeIndicator('volume');
    }

    // Restore persisted user drawings if scoped key is configured.
    if (showDrawingToolbar && persistenceKey) {
      const fullKey = `${persistenceScope}:${persistenceKey}`;
      lastLoadedPersistKeyRef.current = fullKey;
      const saved = loadPersistedDrawings(persistenceScope, persistenceKey);
      if (saved) {
        try {
          chart.drawings.fromJSON(saved);
        } catch {
          // Corrupt saved state must never break chart render.
        }
      }
    }

    const persistNow = () => {
      if (!showDrawingToolbar || !persistenceKey || !chartRef.current) return;
      savePersistedDrawings(persistenceScope, persistenceKey, chartRef.current.drawings.toJSON());
    };
    // A price that came while the candles were still loading is not lost.
    const uLoaded = chart.on('load:end', () => {
      const last = barsRef.current[barsRef.current.length - 1];
      if (last) feed.pushBar(last);
    });
    const uCreated = chart.on('drawing:created', persistNow);
    const uEdited = chart.on('drawing:edited', persistNow);
    const uRemoved = chart.on('drawing:removed', persistNow);
    // An undone step and a group are part of the drawings too.
    const uHistory = chart.on('drawing:history', persistNow);
    const uGroups = chart.on('drawing:groups', persistNow);

    // Theme + candle-color observer (same contract as legacy TradeChart).
    const applyLiveTheme = () => {
      if (!chartRef.current) return;
      const nextTheme = readStartOvaTheme();
      const nextAppearance = useSettingsStore.getState().prefs.appearance;
      chartRef.current.setTheme(nextTheme.theme);
      chartRef.current.renderer.applyConfig(
        buildVelaConfigPatch(nextTheme, nextAppearance, {
          areaDirection: lastDirectionRef.current,
          timezone: 'Asia/Kolkata',
        }),
      );
    };

    const themeObserver = new MutationObserver(applyLiveTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-candle-up', 'data-candle-down'],
    });

    setReadyChart(chart);
    onChartReady?.(chart);

    return () => {
      uLoaded();
      uCreated();
      uEdited();
      uRemoved();
      uHistory();
      uGroups();
      themeObserver.disconnect();
      onChartReady?.(null);
      setReadyChart(null);
      chartRef.current = null;
      rendererRef.current = null;
      feedRef.current = null;
      chart.destroy();
    };
    // Mount once; incremental updates flow through dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDrawingToolbar]);

  // What Tara drew. New shapes are drawn by her star, once (`lib/charts/motion`).
  const visit = usePlay(rendererRef, containerRef, drawings, fitKey, !!readyChart);

  // After "move closer" the first touch gives the person's own view back.
  useEffect(() => {
    const box = containerRef.current;
    if (!box || !readyChart) return;
    const back = () => {
      const own = ownViewRef.current;
      ownViewRef.current = null;
      if (own) try { readyChart.setVisibleRange(own); } catch { /* the chart is being taken down */ }
    };
    const on = { capture: true, passive: true } as const;
    box.addEventListener('pointerdown', back, on);
    box.addEventListener('wheel', back, on);
    return () => { ownViewRef.current = null; box.removeEventListener('pointerdown', back, on); box.removeEventListener('wheel', back, on); };
  }, [readyChart, fitKey]);

  // Expose safe native-indicator control ONLY for primary charts that opt in,
  // keyed by `fitKey` so sibling charts can never hijack Tara's active chart.
  useEffect(() => {
    if (!readyChart || !registerAssistantControl || !fitKey) return;
    const key = fitKey;
    const safePresent = (): string[] => {
      try {
        return readyChart.presentNativeIndicators();
      } catch {
        return [];
      }
    };
    const averages = () =>
      readyChart.indicators()
        .filter((h) => h.nativeType && AVERAGE_TYPES.includes(h.nativeType))
        .map((h) => ({ id: h.id, type: h.nativeType!, length: averageLength(h.inputValues().length) }));
    const controller = {
      seriesKey: key,
      averages() {
        try { return averages(); } catch { return []; }
      },
      read: (id: string) => rendererRef.current?.read(id) ?? null,
      follow(id: string, line?: string) {
        const renderer = rendererRef.current;
        // The first line is the one the indicator is named after; the others stand around it.
        const lines = renderer?.read(id)?.lines;
        const points = (lines?.find((l) => l.name === line) ?? lines?.[0])?.points.flatMap((p) => (p.value === null ? [] : [{ time: p.time / 1000, value: p.value }]));
        if (!renderer || !points?.length) return false;
        return visit([{ kind: 'trace', id: `trace:${id}`, points, toY: (value) => renderer.yOf(id, value) }]);
      },
      closer(range: { from: number; to: number }, smooth: boolean) {
        const box = containerRef.current, now = box && exactView(box);
        const target = { from: range.from * 1000, to: range.to * 1000 };
        if (!now || !box || now.to - now.from < (target.to - target.from) * 1.6) return Promise.resolve(false);
        ownViewRef.current ??= now;
        return new Promise<boolean>((done) => {
          const began = performance.now();
          const step = () => {
            // Touched on the way: their view is back already.
            if (!ownViewRef.current) return done(true);
            const p = smooth ? Math.min(1, (performance.now() - began) / 650) : 1, e = p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
            try { readyChart.setVisibleRange({ from: now.from + (target.from - now.from) * e, to: now.to + (target.to - now.to) * e }); } catch { return done(false); }
            if (p < 1) requestAnimationFrame(step); else done(true);
          };
          step();
        });
      },
      view() {
        const box = containerRef.current, now = box && exactView(box);
        return now ? { from: now.from / 1000, to: now.to / 1000 } : null;
      },
      async replay(from: number, msPerBar: number) {
        const { replay } = readyChart, box = containerRef.current;
        await replay.start({ from: from * 1000 });
        await new Promise<void>((done) => {
          const off = readyChart.on('replay:end', () => { box?.removeEventListener('pointerdown', stop, true); off(); done(); });
          const stop = () => replay.stop();
          box?.addEventListener('pointerdown', stop, { capture: true, once: true });
          replay.play(msPerBar);
        });
      },
      removeById(id: string) {
        try {
          const handle = readyChart.indicators().find((h) => h.id === id);
          handle?.remove();
          return !!handle;
        } catch {
          return false;
        }
      },
      addIndicator(type: string, inputs?: Inputs) {
        try {
          const presentBefore = safePresent();
          // Asked for without settings, any one of the type will do.
          const same = readyChart.indicators().filter((h) => h.nativeType === type).findLast((h) => {
            const now = h.inputValues();
            return Object.entries(inputs ?? {}).every(([k, v]) => now[k] === v);
          });
          if (same) {
            return { ok: true, present: presentBefore, id: same.id, isNew: false };
          }
          const added = readyChart.addNativeIndicator(type, inputs ? { inputs } : undefined);
          const present = safePresent();
          return {
            ok: present.includes(type),
            error: present.includes(type) ? undefined : `Vela did not add "${type}"`,
            present,
            id: added.id,
            isNew: true,
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : `Failed to add "${type}"`,
            present: safePresent(),
          };
        }
      },
      removeIndicator(type: string) {
        try {
          const matches = readyChart.indicators().filter((h) => h.nativeType === type);
          for (const h of matches) h.remove();
          const present = safePresent();
          return { ok: !present.includes(type), removed: matches.length, present };
        } catch {
          return { ok: false, removed: 0, present: safePresent() };
        }
      },
      listIndicators: safePresent,
      async availableIndicators() {
        try {
          const list = await readyChart.availableNativeIndicators();
          return list.map((i) => ({
            type: i.type,
            title: i.title,
            supported: i.supported,
            present: i.present,
          }));
        } catch {
          return [];
        }
      },
      placeTool(type: string, anchors: ReadonlyArray<{ time: number; price: number }>) {
        try { return readyChart.drawings.add(type, { anchors: anchors.map((a) => ({ time: a.time * 1000, price: a.price })) })?.id ?? null; } catch { return null; }
      },
      armTool(type: string) {
        try { return readyChart.drawings.setTool(type).getTool() === type; } catch { return false; }
      },
      armedTool() {
        try { return readyChart.drawings.getTool(); } catch { return null; }
      },
      toolsOn() {
        try { return readyChart.drawings.all().map((d) => ({ id: d.id, type: d.type })); } catch { return []; }
      },
      removeTools(ids: readonly string[]) {
        try { readyChart.drawings.removeMany(ids); } catch { /* the chart is being taken down */ }
      },
      clearManualDrawings() {
        try {
          readyChart.drawings.clear();
          if (showDrawingToolbar && persistenceKey) {
            savePersistedDrawings(persistenceScope, persistenceKey, readyChart.drawings.toJSON());
          }
        } catch {
          // Chart may be tearing down.
        }
      },
    };
    registerVelaController(controller);
    return () => unregisterVelaController(key, controller);
  }, [readyChart, registerAssistantControl, fitKey, showDrawingToolbar, persistenceScope, persistenceKey, visit]);

  // Toggle Vela's drawing toolbar live without destroying the chart.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !showDrawingToolbar) return;
    chart.drawings.showToolbar(toolsVisible);
  }, [showDrawingToolbar, toolsVisible]);

  // Auto-collapse toolbar when viewport crosses below 640px or height drops below 300px.
  useEffect(() => {
    if (!showDrawingToolbar || typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setToolsVisible(!mq.matches && height >= 300);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [showDrawingToolbar, height]);

  // Re-apply appearance booleans when Settings -> Appearance toggles change.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const resolvedTheme = readStartOvaTheme();
    const appearance = useSettingsStore.getState().prefs.appearance;
    chart.renderer.applyConfig(
      buildVelaConfigPatch(resolvedTheme, appearance, {
        areaDirection: lastDirectionRef.current,
        timezone: 'Asia/Kolkata',
      }),
    );
  }, [chartChrome]);

  // The second instrument. Its candles are handed over first, then the line asks for them.
  useEffect(() => {
    if (compare?.candles.length) feedRef.current?.setOther(compare.symbol, candlesToVelaOhlcv(compare.candles));
  }, [readyChart, compare]);
  const compared = compare?.candles.length ? compare.symbol : null;
  useEffect(() => {
    if (!readyChart || !compared) return;
    const feed = feedRef.current;
    const line = readyChart.addNativeIndicator('compare', { inputs: { symbol: compared, color: readCssToken('--amber'), lineWidth: 2 } });
    readyChart.renderer.set('scaleMode', 'percent');
    return () => {
      feed?.setOther(compared, null);
      try { line.remove(); readyChart.renderer.set('scaleMode', 'price'); } catch { /* the chart is being taken down */ }
    };
  }, [readyChart, compared]);

  // The Magnifier shows shorter candles of the same instrument, as far back as the source has them.
  useEffect(() => {
    const feed = feedRef.current;
    if (!feed) return;
    feed.finer = sourceSymbol ? (timeframe, from) => finerCandles(sourceSymbol, timeframe, from) : async () => [];
  }, [readyChart, sourceSymbol]);

  // Live price-style switch (candles <-> area) — NO chart recreation!
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.renderer.set('priceStyle', priceStyle ?? (seriesType === 'area' ? 'area' : 'candles'));
    const resolvedTheme = readStartOvaTheme();
    const appearance = useSettingsStore.getState().prefs.appearance;
    chart.renderer.applyConfig(
      buildVelaConfigPatch(resolvedTheme, appearance, {
        areaDirection: lastDirectionRef.current,
        timezone: 'Asia/Kolkata',
      }),
    );
  }, [seriesType, priceStyle]);

  // A daily candle ends with the session, not 24 hours after it began, so it has no countdown.
  useEffect(() => { readyChart?.renderer.set('countdown', !!intervalMinutes); }, [readyChart, intervalMinutes]);

  // Sync logScale changes live.
  useEffect(() => {
    chartRef.current?.renderer.set('logScale', logScale);
  }, [logScale]);

  // Restore manual drawings when persistenceKey or scope changes across symbols/users.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !showDrawingToolbar || !persistenceKey) return;
    const fullKey = `${persistenceScope}:${persistenceKey}`;
    if (lastLoadedPersistKeyRef.current === fullKey) return;
    lastLoadedPersistKeyRef.current = fullKey;
    chart.drawings.clear();
    const saved = loadPersistedDrawings(persistenceScope, persistenceKey);
    if (saved) {
      try {
        chart.drawings.fromJSON(saved);
      } catch {
        // Ignore invalid persisted doc.
      }
    }
  }, [persistenceKey, persistenceScope, showDrawingToolbar]);

  // History series updates — reloads ONLY when structural signature or fitKey changes!
  useEffect(() => {
    const chart = chartRef.current;
    const feed = feedRef.current;
    if (!chart || !feed) return;

    const nextBars = candlesToVelaOhlcv(candles);
    const sig = historySignature(nextBars, fitKey, intervalMinutes);
    barsRef.current = nextBars;
    feed.setBars(nextBars, symbol, showVolume || hasVolume);
    feed.timeframe = tfStringFromMinutes(intervalMinutes);

    if (nextBars.length >= 2) {
      const dir = nextBars[nextBars.length - 1].close >= nextBars[0].close ? 'up' : 'down';
      if (dir !== lastDirectionRef.current) {
        lastDirectionRef.current = dir;
        if (seriesType === 'area') {
          const resolvedTheme = readStartOvaTheme();
          const appearance = useSettingsStore.getState().prefs.appearance;
          chart.renderer.applyConfig(
            buildVelaConfigPatch(resolvedTheme, appearance, {
              areaDirection: dir,
              timezone: 'Asia/Kolkata',
            }),
          );
        }
      }
    }

    if (sig !== lastSigRef.current) {
      lastSigRef.current = sig;
      void chart
        .setMarket({
          symbol,
          timeframe: tfStringFromMinutes(intervalMinutes),
        })
        .catch(() => {
          // Swallow transient cancellation when switching symbols rapidly.
        });
    }
  }, [candles, fitKey, intervalMinutes, seriesType, symbol, showVolume, hasVolume]);

  // O(1) live forming-bar patch — ZERO setMarket, ZERO zoom reset!
  useEffect(() => {
    const feed = feedRef.current;
    const bars = barsRef.current;
    if (!feed || liveLast == null || !Number.isFinite(liveLast) || liveLast <= 0 || bars.length === 0) return;
    const last = bars[bars.length - 1];
    const nextBar: OHLCV = {
      ...last,
      high: Math.max(last.high, liveLast),
      low: Math.min(last.low, liveLast),
      close: liveLast,
    };
    if (nextBar.close === last.close && nextBar.high === last.high && nextBar.low === last.low) return;
    // Update barsRef in place so subsequent ticks preserve high/low wicks.
    bars[bars.length - 1] = nextBar;
    feed.pushBar(nextBar);
  }, [liveLast, candles]);


  // Push horizontal price lines (strategy strikes, breakevens, optional PDH/PDL).
  useEffect(() => {
    rendererRef.current?.setNativeData(STARTOVA_LEVELS_LAYER_ID, levelsRef.current);
  }, [priceLines]);

  // Push timeline marks (customer M5 closed-candle event markers).
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const list = markers ?? [];
    if (list.length === 0) {
      chart.marks.clear();
      return;
    }
    chart.marks.set(chartMarkersToTimelineMarks(list));
  }, [markers]);

  const indicatorBarHeight = showIndicatorBar ? 32 : 0;
  const chartBoxHeight = Math.max(120, height - indicatorBarHeight);

  return (
    <div
      className={cn('relative flex w-full flex-col', className)}
      style={{ height }}
      onKeyDownCapture={(e) => {
        // Stop chart shortcuts when typing in Tara, search, or order ticket inputs.
        if (isEditableTarget(e.target)) {
          e.stopPropagation();
        }
      }}
    >
      {showIndicatorBar && (
        <div className="mb-1.5 shrink-0">
          <IndicatorPickerBar
            chart={readyChart}
            persistScope={persistenceScope}
            persistKey={indicatorPersistKey ?? symbol}
            showToolsToggle={showDrawingToolbar}
            toolsVisible={toolsVisible}
            onToggleTools={() => setToolsVisible((v) => !v)}
          />
        </div>
      )}
      <div
        ref={containerRef}
        className="relative w-full min-h-0 flex-1 overflow-hidden rounded-md"
        style={{ height: chartBoxHeight }}
        data-chart-engine="vela"
        {...aria}
      />
      <a
        href={VELA_ATTRIBUTION_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="sr-only"
      >
        {VELA_ATTRIBUTION_LABEL}
      </a>
    </div>
  );
}

export function VelaChartView(props: VelaChartViewProps) {
  return (
    <VelaErrorBoundary height={props.height} className={props.className}>
      <VelaChartInner {...props} />
    </VelaErrorBoundary>
  );
}
