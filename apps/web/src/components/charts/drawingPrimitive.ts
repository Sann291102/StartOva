'use client';

import type { IChartApi, ISeriesApi, SeriesType, Time } from 'lightweight-charts';
import {
  layoutDrawingLabels,
  resolveLevelRay,
  resolveLineSegment,
  resolveZoneRect,
  type ChartDrawing,
  type DrawingDirection,
  type DrawingViewport,
} from '@/lib/charts/drawings';

/**
 * Paints `ChartDrawing[]` onto a lightweight-charts pane.
 *
 * ── WHY A SERIES PRIMITIVE AND NOT AN ABSOLUTE-POSITIONED OVERLAY ──────────
 *
 * The obvious implementation is a second canvas on top of the chart with its
 * own `ResizeObserver` and a subscription to the visible-range event. That
 * approach re-implements — and then has to keep in sync with — coordinate
 * conversion, device-pixel-ratio scaling, clipping and repaint scheduling, and
 * it lags by a frame on every pan because it repaints *after* the chart does.
 *
 * lightweight-charts 4.1 introduced Series Primitives, and 4.2.3 (the version
 * pinned in `apps/web/package.json`) exposes `series.attachPrimitive()`. A
 * primitive is drawn inside the chart's own render pass, so pan and zoom stay
 * pixel-locked to the candles with no synchronisation code at all.
 *
 * This matters for the version pin: **dropping below 4.1 removes the API this
 * file is built on.** It is not a soft dependency.
 *
 * ── ZONES PAINT UNDER THE CANDLES ──────────────────────────────────────────
 *
 * Zones return `zOrder: 'bottom'`, lines `'normal'`. A translucent band drawn
 * *over* a candlestick mutes the body colour that tells a trader whether the
 * bar closed up or down — the drawing would be degrading the data it exists to
 * annotate. Lines are thin enough to sit on top, and need to, or a trendline
 * disappears behind every bar it touches.
 */

/**
 * The structural shape of fancy-canvas' `CanvasRenderingTarget2D`.
 *
 * Declared here rather than imported from `fancy-canvas` because that package
 * is a *transitive* dependency (lightweight-charts pulls it in) and importing
 * it directly would make `apps/web` depend on a package it never declared —
 * which works right up until a hoisting change removes it.
 */
interface BitmapScope {
  context: CanvasRenderingContext2D;
  bitmapSize: { width: number; height: number };
  mediaSize: { width: number; height: number };
  horizontalPixelRatio: number;
  verticalPixelRatio: number;
}
interface RenderTarget {
  useBitmapCoordinateSpace(fn: (scope: BitmapScope) => void): void;
}

type AnySeries = ISeriesApi<SeriesType>;

function readToken(name: string): string {
  if (typeof document === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Resolve a direction to a live design token, so drawings re-theme with the
 * rest of the chart instead of carrying hardcoded hex.
 *
 * Note these are read at paint time, not cached: `TradeChart` already watches
 * `data-theme` and repaints, and a cached colour would survive a theme switch.
 */
function colorFor(direction: DrawingDirection): string {
  switch (direction) {
    case 'bullish':
      return readToken('--green') || '#16a34a';
    case 'bearish':
      return readToken('--red') || '#dc2626';
    default:
      return readToken('--muted') || '#888888';
  }
}

/**
 * Translucency is applied with `globalAlpha`, never by appending an alpha
 * channel to the token's value.
 *
 * The tokens are authored in several formats across themes, and string-editing
 * a colour you did not parse is how `bg-up/15` became a silent no-op elsewhere
 * in this repo (see `Patterns/2026-08-05 - Sentinel workspace premium
 * redesign`). `globalAlpha` is format-agnostic and cannot fail quietly.
 */
const ZONE_FILL_ALPHA = 0.14;
const ZONE_BORDER_ALPHA = 0.55;

/**
 * The plate behind label text is opaque, not translucent.
 *
 * A translucent chip over candles leaves the wicks showing through the
 * glyphs, and small text over a busy chart stops being readable long before
 * it stops being visible. The whole point of a label is to be read.
 */
const LABEL_PLATE_ALPHA = 0.95;

/**
 * The three layers, and why the order is what it is.
 *
 * `'labels'` is a view of its own at `'top'` rather than text painted inside
 * the zone and line branches. Two reasons:
 *
 *  · A zone label painted in the zones view inherits its `'bottom'` zOrder
 *    and ends up under the candles — invisible exactly where the chart is
 *    busiest.
 *  · Collision avoidance has to see every label at once. Painted per-layer,
 *    a level label and a zone label at the same height cannot know about
 *    each other, and overlapping text is unreadable for both.
 */
const LAYERS = ['zones', 'lines', 'labels'] as const;
type Layer = (typeof LAYERS)[number];
const Z_ORDER: Record<Layer, 'bottom' | 'normal' | 'top'> = {
  zones: 'bottom',
  lines: 'normal',
  labels: 'top',
};

/** Font metrics in MEDIA pixels, as the chart itself reports them. */
interface ChartFont {
  size: number;
  family: string;
}

/**
 * Paint every label that fits, using `layoutDrawingLabels` for the 'where'.
 *
 * ── THE DEVICE-PIXEL TRAP ──────────────────────────────────────────────────
 *
 * This runs in BITMAP space, so a font set to the chart's media-pixel size
 * renders at half scale on a 2x display — legible in review on a laptop,
 * unreadably small on the machine the trader actually uses. The font is set
 * at `size * vr`, and the width `measureText` then returns is divided back by
 * `hr` so the layout module keeps working in the one unit it understands.
 *
 * Family and size come from the chart rather than from a stack declared here,
 * so a label and the price-scale text beside it are the same type.
 */
function paintLabels(
  ctx: CanvasRenderingContext2D,
  drawings: readonly ChartDrawing[],
  view: DrawingViewport,
  hr: number,
  vr: number,
  font: ChartFont,
): void {
  ctx.font = `${font.size * vr}px ${font.family}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const labels = layoutDrawingLabels(drawings, view, (text) => ({
    width: ctx.measureText(text).width / hr,
    height: font.size,
  }));
  if (labels.length === 0) return;

  const plate = readToken('--card') || '#111111';

  for (const label of labels) {
    const { box, textOrigin } = label;
    const color = colorFor(label.drawing.direction);

    ctx.globalAlpha = LABEL_PLATE_ALPHA;
    ctx.fillStyle = plate;
    ctx.fillRect(box.x * hr, box.y * vr, box.w * hr, box.h * vr);

    // The border carries the hue, which is what ties the chip to the drawing
    // it names when several sit near each other.
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, Math.floor(hr));
    ctx.strokeRect(box.x * hr, box.y * vr, box.w * hr, box.h * vr);

    ctx.fillStyle = color;
    ctx.fillText(label.text, textOrigin.x * hr, textOrigin.y * vr);
  }
}

class DrawingsPaneView {
  constructor(
    private readonly host: ChartDrawingsPrimitive,
    private readonly layer: Layer,
  ) {}

  zOrder(): 'bottom' | 'normal' | 'top' {
    return Z_ORDER[this.layer];
  }

  renderer() {
    const drawings = this.host.currentDrawings();
    const view = this.host.viewport();
    if (!view || drawings.length === 0) return null;
    const layer = this.layer;
    const font = this.host.font();

    return {
      draw(target: RenderTarget) {
        target.useBitmapCoordinateSpace((scope) => {
          const { context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr } = scope;
          ctx.save();

          for (const d of drawings) {
            if (layer === 'zones' && d.kind === 'zone') {
              const rect = resolveZoneRect(d, view);
              if (!rect) continue;
              const color = colorFor(d.direction);
              const x = rect.x1 * hr;
              const y = rect.y1 * vr;
              const w = (rect.x2 - rect.x1) * hr;
              const h = (rect.y2 - rect.y1) * vr;

              ctx.globalAlpha = ZONE_FILL_ALPHA;
              ctx.fillStyle = color;
              ctx.fillRect(x, y, w, h);

              // A 1px edge at a higher alpha: the fill alone is too faint to
              // locate the exact gap boundary, which is the number the trader
              // is actually reading off the zone.
              ctx.globalAlpha = ZONE_BORDER_ALPHA;
              ctx.strokeStyle = color;
              ctx.lineWidth = Math.max(1, Math.floor(hr));
              ctx.strokeRect(x, y, w, h);
            } else if (layer === 'lines' && (d.kind === 'line' || d.kind === 'level')) {
              // One stroke for both: once resolved they are the same two
              // points. They differ only in how those points were derived, and
              // that difference is already settled inside the two resolvers.
              const seg = d.kind === 'line' ? resolveLineSegment(d, view) : resolveLevelRay(d, view);
              if (!seg) continue;
              ctx.globalAlpha = 1;
              ctx.strokeStyle = colorFor(d.direction);
              ctx.lineWidth = Math.max(1, Math.floor(1.5 * hr));
              ctx.setLineDash(d.dashed ? [4 * hr, 4 * hr] : []);
              ctx.beginPath();
              ctx.moveTo(seg.x1 * hr, seg.y1 * vr);
              ctx.lineTo(seg.x2 * hr, seg.y2 * vr);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }

          if (layer === 'labels') paintLabels(ctx, drawings, view, hr, vr, font);

          ctx.restore();
        });
      },
    };
  }
}

/**
 * Attach one of these per series. `setDrawings` is the only mutator; it
 * requests a redraw rather than painting, so the chart stays the single
 * scheduler of its own frames.
 */
export class ChartDrawingsPrimitive {
  private drawings: ChartDrawing[] = [];
  private chart: IChartApi | null = null;
  private series: AnySeries | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly views = LAYERS.map((layer) => new DrawingsPaneView(this, layer));

  attached(param: { chart: IChartApi; series: AnySeries; requestUpdate: () => void }): void {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  paneViews() {
    return this.views;
  }

  currentDrawings(): readonly ChartDrawing[] {
    return this.drawings;
  }

  setDrawings(next: readonly ChartDrawing[]): void {
    this.drawings = [...next];
    this.requestUpdate?.();
  }

  /**
   * Repaint without changing the data. Needed on a theme switch: colours are
   * resolved from tokens at paint time, so the drawings keep the old theme's
   * palette until something asks for a new frame.
   */
  requestRedraw(): void {
    this.requestUpdate?.();
  }

  /**
   * Build the converters the geometry needs, or null before the primitive is
   * attached. `timeToCoordinate` returns null for any time that is not a bar
   * in the loaded series — the geometry treats that as information (see
   * `resolveZoneRect`), so it is passed through rather than defaulted here.
   */
  /**
   * The chart's own layout font, so labels match the axis text instead of
   * guessing at a stack. Canvas cannot resolve a Tailwind theme value, so
   * asking the chart is the only way to stay in step with it.
   */
  font(): ChartFont {
    const layout = this.chart?.options().layout;
    return {
      size: layout?.fontSize ?? 12,
      family: layout?.fontFamily ?? 'sans-serif',
    };
  }

  viewport(): DrawingViewport | null {
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series) return null;
    const timeScale = chart.timeScale();
    const size = chart.paneSize();
    return {
      timeToX: (time: number) => timeScale.timeToCoordinate(time as Time) as number | null,
      priceToY: (price: number) => series.priceToCoordinate(price) as number | null,
      paneWidth: size.width,
      paneHeight: size.height,
    };
  }
}
