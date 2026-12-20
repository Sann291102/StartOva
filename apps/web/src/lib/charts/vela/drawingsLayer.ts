import { registerRendererLayer, type RendererLayerArgs } from '@luxalgo/vela/plugin';
import {
  layoutDrawingLabels,
  resolveLevelRay,
  resolveLineSegment,
  resolveZoneRect,
  type ChartDrawing,
  type DrawingDirection,
  type DrawingViewport,
} from '@/lib/charts/drawings';
import { readCssToken } from './theme';

/**
 * Vela `RendererLayer` that paints StartOva's programmatic `ChartDrawing[]`
 * (Tara's Fair Value Gaps, support/resistance levels, trendlines, and dev
 * harness shapes) using the EXACT pure geometry resolvers from
 * `lib/charts/drawings.ts`.
 *
 * Notice the single time-unit boundary: `ChartDrawing` stores epoch seconds
 * (for compatibility with `drawings.test.ts` and `@startova/indicators`),
 * while Vela's `CoordinateSystem.timeToX` expects epoch milliseconds — so
 * `* 1000` happens in exactly one place here.
 */

export const STARTOVA_DRAWINGS_LAYER_ID = 'startova-drawings';

let registered = false;

function directionColor(direction: DrawingDirection): string {
  if (direction === 'bullish') return readCssToken('--green', '#26a69a');
  if (direction === 'bearish') return readCssToken('--red', '#ef5350');
  return readCssToken('--muted', '#8ea0c4');
}

function paintDrawings(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, args: RendererLayerArgs): void {
  const drawings = Array.isArray(args.data) ? (args.data as ChartDrawing[]) : [];
  const dpr = args.coords.dpr || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  // `args.coords.width` is the exact plot width (excluding the right price-axis column).
  const width = args.coords.width || canvas.clientWidth || canvas.width / dpr;
  const height = args.coords.height || canvas.clientHeight || canvas.height / dpr;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (drawings.length === 0 || width <= 0 || height <= 0) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  const view: DrawingViewport = {
    timeToX: (sec: number) => {
      const x = args.coords.timeToX(sec * 1000);
      return Number.isFinite(x) ? x : null;
    },
    priceToY: (price: number) => {
      const y = args.coords.priceToY(price, args.scale, args.bounds);
      return Number.isFinite(y) ? y : null;
    },
    paneWidth: width,
    paneHeight: height,
  };

  // Clip strictly inside the price pane so drawings never bleed into axes or sub-panes.
  ctx.beginPath();
  ctx.rect(0, args.bounds.top, width, args.bounds.height);
  ctx.clip();

  // 1. Zones (under lines and labels).
  for (const d of drawings) {
    if (d.kind !== 'zone') continue;
    const rect = resolveZoneRect(d, view);
    if (!rect) continue;
    const color = directionColor(d.direction);
    const y = Math.min(rect.y1, rect.y2);
    const h = Math.max(1, Math.abs(rect.y2 - rect.y1));
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = color;
    ctx.fillRect(rect.x1, y, Math.max(2, rect.x2 - rect.x1), h);
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x1, y, Math.max(2, rect.x2 - rect.x1), h);
  }

  // 2. Lines & horizontal levels.
  ctx.globalAlpha = 1;
  for (const d of drawings) {
    if (d.kind === 'zone') continue;
    const seg = d.kind === 'level' ? resolveLevelRay(d, view) : resolveLineSegment(d, view);
    if (!seg) continue;
    ctx.strokeStyle = directionColor(d.direction);
    ctx.lineWidth = 1.5;
    ctx.setLineDash(d.dashed ? [5, 4] : []);
    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1);
    ctx.lineTo(seg.x2, seg.y2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 3. Collision-dropped labels (input-order priority).
  const fontSize = 11;
  ctx.font = `600 ${fontSize}px ${args.theme.fontFamily || 'ui-sans-serif, system-ui, sans-serif'}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const placed = layoutDrawingLabels(drawings, view, (text) => ({
    width: ctx.measureText(text).width,
    height: fontSize,
  }));
  const plateBg = readCssToken('--card', args.theme.background);
  for (const p of placed) {
    const color = directionColor(p.drawing.direction);
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = plateBg;
    ctx.fillRect(p.box.x, p.box.y, p.box.w, p.box.h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.75;
    ctx.strokeRect(p.box.x, p.box.y, p.box.w, p.box.h);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.fillText(p.text, p.textOrigin.x, p.textOrigin.y);
  }

  ctx.restore();
}

export function ensureStartOvaDrawingsLayer(): void {
  if (registered) return;
  registered = true;
  registerRendererLayer({
    id: STARTOVA_DRAWINGS_LAYER_ID,
    placement: 'above-data',
    create: () => {
      let canvas: HTMLCanvasElement | null = null;
      let ctx: CanvasRenderingContext2D | null = null;
      return {
        mount(el: HTMLCanvasElement) {
          canvas = el;
          ctx = el.getContext('2d');
        },
        hasContent(args: RendererLayerArgs) {
          return Array.isArray(args.data) && args.data.length > 0;
        },
        render(args: RendererLayerArgs) {
          if (!canvas || !ctx) return;
          paintDrawings(ctx, canvas, args);
        },
        destroy() {
          canvas = null;
          ctx = null;
        },
      };
    },
  });
}
