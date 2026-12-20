'use client';

import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from 'react';
import { NativeRenderer, Vela, type OHLCV, type VelaTheme } from '@luxalgo/vela';
import { COLOR, chartShapes, type ChartLayer } from '@/lib/intelligenceChart';
import type { IntelligenceChartOk } from '@/lib/api';
import {
  ADMIN_STRUCTURE_LAYER_ID,
  ensureAdminStructureLayer,
  type AdminStructurePayload,
} from './structureLayer';

function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function readAdminTheme(): VelaTheme {
  return {
    background: cssVar('--card', '#0b0e11'),
    textColor: cssVar('--muted', '#c9ccd1'),
    gridColor: cssVar('--border', 'rgba(255,255,255,0.06)'),
    borderColor: cssVar('--border2', 'rgba(255,255,255,0.12)'),
    upColor: cssVar('--candle-up', COLOR.bull),
    downColor: cssVar('--candle-down', COLOR.bear),
    fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
  };
}

/**
 * Admin Intelligence chart on Vela (owner & admins only).
 * Closed 5-minute candles, per-IST-session VWAP, structure overlays with
 * prices, and zone-agent paper trades. Toggling layers updates the native
 * overlay channel without refetching or recreating the chart.
 */
class AdminChartErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Admin chart failed to initialize.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('[AdminVelaChart]', error, info);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="flex h-[520px] w-full flex-col items-center justify-center rounded-lg border border-white/10 bg-card px-4 text-center">
          <p className="text-[12px] font-semibold text-muted">Chart renderer unavailable</p>
          <p className="mt-1 text-[11px] text-faint">{this.state.message}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

function AdminVelaChartInner({
  chart: data,
  layers,
  labels,
}: {
  chart: IntelligenceChartOk;
  layers: ReadonlySet<ChartLayer>;
  labels: boolean;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const velaRef = useRef<Vela | null>(null);
  const rendererRef = useRef<NativeRenderer | null>(null);

  // One Vela instance per loaded symbol snapshot.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    ensureAdminStructureLayer();

    const ohlcv: OHLCV[] = data.candles.map((c) => ({
      time: c.t,
      open: c.o,
      high: c.h,
      low: c.l,
      close: c.c,
      volume: c.v ?? 0,
    }));
    const theme = readAdminTheme();
    const renderer = new NativeRenderer();
    rendererRef.current = renderer;

    const chart = new Vela(
      el,
      {
        symbol: data.symbol,
        timeframe: '5',
        data: ohlcv,
        theme,
        priceStyle: 'candles',
        currentPriceLine: true,
        nativeBackend: 'auto',
        animations: false,
        drawings: false,
        height: 520,
      },
      { renderer },
    );
    velaRef.current = chart;

    chart.renderer.set('attribution', true);
    chart.renderer.applyConfig({
      timeScale: { timezone: 'Asia/Kolkata' },
      layout: {
        background: theme.background,
        textColor: theme.textColor,
        fontFamily: theme.fontFamily,
        fontSize: 11,
      },
      candles: {
        upColor: theme.upColor,
        downColor: theme.downColor,
        bodyVisible: true,
        borderVisible: false,
        borderUpColor: theme.upColor,
        borderDownColor: theme.downColor,
        wickVisible: true,
        wickUpColor: theme.upColor,
        wickDownColor: theme.downColor,
      },
    });

    const shapes = chartShapes(data, layers);
    const payload: AdminStructurePayload = {
      vwap: shapes.vwap,
      boxes: shapes.boxes,
      segments: shapes.segments,
      markers: shapes.markers,
      vwapColor: COLOR.vwap,
      showLabels: labels,
    };
    renderer.setNativeData(ADMIN_STRUCTURE_LAYER_ID, payload);

    const themeObserver = new MutationObserver(() => {
      const next = readAdminTheme();
      velaRef.current?.setTheme(next);
      velaRef.current?.renderer.applyConfig({
        layout: {
          background: next.background,
          textColor: next.textColor,
          fontFamily: next.fontFamily,
          fontSize: 11,
        },
        candles: {
          upColor: next.upColor,
          downColor: next.downColor,
          bodyVisible: true,
          borderVisible: false,
          borderUpColor: next.upColor,
          borderDownColor: next.downColor,
          wickVisible: true,
          wickUpColor: next.upColor,
          wickDownColor: next.downColor,
        },
      });
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-candle-up', 'data-candle-down'],
    });

    return () => {
      themeObserver.disconnect();
      velaRef.current = null;
      rendererRef.current = null;
      chart.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.symbol, data.at]);

  // Update overlays & labels without recreating the chart or refetching data.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const shapes = chartShapes(data, layers);
    const payload: AdminStructurePayload = {
      vwap: shapes.vwap,
      boxes: shapes.boxes,
      segments: shapes.segments,
      markers: shapes.markers,
      vwapColor: COLOR.vwap,
      showLabels: labels,
    };
    renderer.setNativeData(ADMIN_STRUCTURE_LAYER_ID, payload);
  }, [data, layers, labels]);

  return (
    <div
      ref={hostRef}
      data-testid="intel-admin-chart"
      data-chart-engine="vela"
      className="w-full overflow-hidden rounded-lg border border-white/10"
      style={{ height: 520 }}
    />
  );
}

export function AdminVelaChart(props: {
  chart: IntelligenceChartOk;
  layers: ReadonlySet<ChartLayer>;
  labels: boolean;
}) {
  return (
    <AdminChartErrorBoundary>
      <AdminVelaChartInner {...props} />
    </AdminChartErrorBoundary>
  );
}
