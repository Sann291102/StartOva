'use client';

import type { IChartApi, ISeriesApi, SeriesType, Time } from 'lightweight-charts';
import type { ChartBox, ChartSegment } from '@/lib/intelligenceChart';

/**
 * Paints zone / gap boxes and level segments (breaks of structure, paper
 * entry / stop / target) inside the chart's own render pass, through a series
 * primitive (lightweight-charts >= 4.1), so they stay locked to the candles on
 * pan and zoom. The same approach as apps/web's drawingPrimitive.
 *
 * Boxes paint under the candles; segments over them; labels on top.
 */

interface BitmapScope {
  context: CanvasRenderingContext2D;
  horizontalPixelRatio: number;
  verticalPixelRatio: number;
}
interface RenderTarget {
  useBitmapCoordinateSpace(fn: (scope: BitmapScope) => void): void;
}

type Layer = 'boxes' | 'segments' | 'labels';
const Z: Record<Layer, 'bottom' | 'normal' | 'top'> = { boxes: 'bottom', segments: 'normal', labels: 'top' };

class View {
  constructor(private readonly host: StructurePrimitive, private readonly layer: Layer) {}

  zOrder() {
    return Z[this.layer];
  }

  renderer() {
    const conv = this.host.converters();
    if (!conv) return null;
    const { boxes, segments } = this.host.shapes();
    const layer = this.layer;
    return {
      draw(target: RenderTarget) {
        target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
          ctx.save();
          const labels: Array<{ x: number; y: number; text: string; color: string }> = [];
          for (const b of boxes) {
            const x1 = conv.x(b.t1);
            const x2 = conv.x(b.t2);
            const y1 = conv.y(b.top);
            const y2 = conv.y(b.bottom);
            if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
            const w = Math.max(x2 - x1, conv.barWidth);
            if (layer === 'boxes') {
              ctx.globalAlpha = b.faded ? 0.07 : 0.16;
              ctx.fillStyle = b.color;
              ctx.fillRect(x1 * hr, y1 * vr, w * hr, (y2 - y1) * vr);
              ctx.globalAlpha = b.faded ? 0.35 : 0.7;
              ctx.strokeStyle = b.color;
              ctx.lineWidth = Math.max(1, Math.floor(hr));
              ctx.setLineDash(b.faded ? [4 * hr, 3 * hr] : []);
              ctx.strokeRect(x1 * hr, y1 * vr, w * hr, (y2 - y1) * vr);
              ctx.setLineDash([]);
            }
            labels.push({ x: x1, y: y1 - 7, text: b.label, color: b.color });
          }
          for (const s of segments) {
            const x1 = conv.x(s.t1);
            const x2 = conv.x(s.t2);
            const y = conv.y(s.price);
            if (x1 === null || x2 === null || y === null) continue;
            if (layer === 'segments') {
              ctx.globalAlpha = 1;
              ctx.strokeStyle = s.color;
              ctx.lineWidth = Math.max(1, Math.floor(1.5 * hr));
              ctx.setLineDash(s.dashed ? [5 * hr, 4 * hr] : []);
              ctx.beginPath();
              ctx.moveTo(x1 * hr, y * vr);
              ctx.lineTo(Math.max(x2, x1 + conv.barWidth) * hr, y * vr);
              ctx.stroke();
              ctx.setLineDash([]);
            }
            labels.push({ x: x1, y: y - 7, text: s.label, color: s.color });
          }
          if (layer === 'labels' && conv.showLabels) {
            ctx.font = `${11 * vr}px ui-sans-serif, system-ui, sans-serif`;
            ctx.textBaseline = 'middle';
            // Newest first; a label that would overlap one already drawn is skipped
            // (stacked zones otherwise print over each other). The tables list every price.
            const drawn: Array<{ x: number; y: number; w: number }> = [];
            for (const l of [...labels].reverse()) {
              const w = ctx.measureText(l.text).width;
              const wm = w / hr + 6;
              if (drawn.some((d) => l.x < d.x + d.w && d.x < l.x + wm && Math.abs(l.y - d.y) < 14)) continue;
              drawn.push({ x: l.x, y: l.y, w: wm });
              ctx.globalAlpha = 0.9;
              ctx.fillStyle = '#0b0e11';
              ctx.fillRect(l.x * hr, (l.y - 7) * vr, w + 6 * hr, 14 * vr);
              ctx.globalAlpha = 1;
              ctx.fillStyle = l.color;
              ctx.fillText(l.text, l.x * hr + 3 * hr, l.y * vr);
            }
          }
          ctx.restore();
        });
      },
    };
  }
}

export class StructurePrimitive {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;
  private data: { boxes: ChartBox[]; segments: ChartSegment[] } = { boxes: [], segments: [] };
  private labels = true;
  private readonly views = (['boxes', 'segments', 'labels'] as const).map((l) => new View(this, l));

  attached(p: { chart: IChartApi; series: ISeriesApi<SeriesType>; requestUpdate: () => void }) {
    this.chart = p.chart;
    this.series = p.series;
    this.requestUpdate = p.requestUpdate;
  }

  detached() {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  paneViews() {
    return this.views;
  }

  shapes() {
    return this.data;
  }

  set(boxes: ChartBox[], segments: ChartSegment[], labels: boolean) {
    this.data = { boxes, segments };
    this.labels = labels;
    this.requestUpdate?.();
  }

  converters() {
    const chart = this.chart;
    const series = this.series;
    if (!chart) return null;
    if (!series) return null;
    const ts = chart.timeScale();
    return {
      x: (t: number) => ts.timeToCoordinate(t as Time) as number | null,
      y: (p: number) => series.priceToCoordinate(p) as number | null,
      barWidth: Math.max(2, ts.options().barSpacing),
      showLabels: this.labels,
    };
  }
}
