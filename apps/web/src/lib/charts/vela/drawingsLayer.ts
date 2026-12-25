import { registerRendererLayer, type RendererLayerArgs } from '@luxalgo/vela/plugin';
import {
  layoutDrawingLabels,
  resolveDots,
  resolveLevelRay,
  resolveLineSegment,
  resolvePoint,
  resolveProfile,
  resolveRing,
  resolveZoneRect,
  type ChartDrawing,
  type DrawingDirection,
  type DrawingViewport,
} from '@/lib/charts/drawings';
import { BEAT, COMPLETE, buildTimeline, ease, progressAt, type Progress, type Timeline, type Visit } from '@/lib/charts/motion/timeline';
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

/** Tara at work: which shapes are new, which are going, and how far her clock is. */
export interface TaraPlay {
  entering: Visit[];
  leaving: ChartDrawing[];
  /** Milliseconds since she started. */
  t: number;
  /** Made at the first frame, because it needs the size of the chart. */
  timeline: Timeline | null;
  /** The name on her tag. */
  name: string;
}

/** What the layer is given: the finished drawings, and her play while there is one. */
export type DrawingsLayerData = ChartDrawing[] | { drawings: ChartDrawing[]; play: TaraPlay };

let registered = false;

/** What has no direction is grey, except what Tara points out: that is in her own colour. */
function colorOf(d: ChartDrawing): string {
  return d.direction === 'neutral' && d.tag === 'study' ? readCssToken('--accent') : directionColor(d.direction);
}

function directionColor(direction: DrawingDirection): string {
  if (direction === 'bullish') return readCssToken('--green');
  if (direction === 'bearish') return readCssToken('--red');
  return readCssToken('--muted');
}

/** The chart's own answer to "where is this bar, where is this price", for every layer of ours. */
export function viewportOf(args: RendererLayerArgs): DrawingViewport {
  const finite = (n: number) => (Number.isFinite(n) ? n : null);
  return {
    timeToX: (sec) => finite(args.coords.timeToX(sec * 1000)),
    priceToY: (price) => finite(args.coords.priceToY(price, args.scale, args.bounds)),
    paneWidth: args.coords.width,
    // The price pane only: below it are the panes of the indicators.
    paneHeight: args.bounds.top + args.bounds.height,
    paneTop: args.bounds.top,
  };
}

function paintDrawings(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, args: RendererLayerArgs): void {
  const data = args.data as DrawingsLayerData | undefined;
  const finished = Array.isArray(data) ? data : (data?.drawings ?? []);
  const play = data && !Array.isArray(data) ? data.play : null;
  const drawings = play ? [...finished, ...play.leaving] : finished;
  const dpr = args.coords.dpr || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  // `args.coords.width` is the exact plot width (excluding the right price-axis column).
  const width = args.coords.width || canvas.clientWidth || canvas.width / dpr;
  const height = args.coords.height || canvas.clientHeight || canvas.height / dpr;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (drawings.length === 0 || width <= 0 || height <= 0) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  const view = viewportOf(args);

  // While she draws, each new shape is uncovered as far as her clock says, and what goes fades.
  const entering = new Set(play?.entering.map((d) => d.id));
  const leaving = new Set(play?.leaving);
  if (play) play.timeline ??= buildTimeline(play.entering, view);
  const gone = play ? Math.max(0, 1 - play.t / BEAT.fade) : 1;
  const shown = (d: ChartDrawing): Progress => (play?.timeline && !leaving.has(d) && entering.has(d.id) ? progressAt(play.timeline, d.id, play.t) : COMPLETE);
  const strength = (d: ChartDrawing) => (leaving.has(d) ? gone : 1);

  // Clip strictly inside the price pane so drawings never bleed into axes or sub-panes.
  ctx.beginPath();
  ctx.rect(0, args.bounds.top, width, args.bounds.height);
  ctx.clip();

  // 1. Zones (under lines and labels).
  for (const d of drawings) {
    if (d.kind !== 'zone') continue;
    const rect = resolveZoneRect(d, view);
    if (!rect) continue;
    const color = colorOf(d);
    const { shape } = shown(d);
    if (shape === 0) continue;
    const y = Math.min(rect.y1, rect.y2);
    const h = Math.max(1, Math.abs(rect.y2 - rect.y1));
    // It opens from the first bar in sight, where the star is.
    const seen = Math.max(0, rect.x1);
    const x2 = shape === 1 ? rect.x2 : seen + (rect.x2 - seen) * ease(shape);
    const w = Math.max(2, x2 - rect.x1);
    ctx.globalAlpha = (d.weight === 'strong' ? 0.24 : d.weight === 'weak' ? 0.07 : 0.14) * strength(d);
    ctx.fillStyle = color;
    ctx.fillRect(rect.x1, y, w, h);
    ctx.globalAlpha = 0.72 * strength(d);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash(d.weight === 'weak' ? [5, 4] : []);
    ctx.strokeRect(rect.x1, y, w, h);
    ctx.setLineDash([]);
  }

  // Volume by price lies under the lines as well.
  for (const d of drawings) {
    if (d.kind !== 'profile') continue;
    const rows = resolveProfile(d, view), { shape } = shown(d);
    if (!rows || shape === 0) continue;
    ctx.fillStyle = readCssToken('--accent');
    rows.forEach((r, i) => {
      // Row after row from the top, each growing to its length.
      const grown = Math.max(0, Math.min(1, shape * rows.length - i));
      ctx.globalAlpha = (r.inside ? 0.4 : 0.18) * strength(d);
      ctx.fillRect(r.x, r.y + 0.5, r.w * grown, Math.max(1, r.h - 1));
    });
  }

  // 2. Lines & horizontal levels.
  for (const d of drawings) {
    if (d.kind !== 'line' && d.kind !== 'level') continue;
    const seg = d.kind === 'level' ? resolveLevelRay(d, view) : resolveLineSegment(d, view);
    if (!seg) continue;
    const { shape, extend } = shown(d);
    if (shape === 0) continue;
    let { x1, x2, y2 } = seg;
    const { y1 } = seg;
    if (d.kind === 'level' && shape < 1) {
      x1 = Math.max(0, x1);
      x2 = x1 + (x2 - x1) * ease(shape);
    } else if (d.kind === 'line' && (shape < 1 || extend < 1)) {
      // First its own two points, then the part that runs on by itself.
      const own = resolveLineSegment({ ...d, extendRight: false }, view)!;
      const to = shape < 1 ? { x: own.x1, y: own.y1, ex: own.x2, ey: own.y2, p: ease(shape) } : { x: own.x2, y: own.y2, ex: seg.x2, ey: seg.y2, p: ease(extend) };
      x2 = to.x + (to.ex - to.x) * to.p;
      y2 = to.y + (to.ey - to.y) * to.p;
    }
    ctx.globalAlpha = strength(d);
    ctx.strokeStyle = colorOf(d);
    ctx.lineWidth = 1.5;
    ctx.setLineDash(d.dashed ? [5, 4] : []);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  paintPointers(ctx, drawings, view, shown, strength);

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
    const visible = shown(p.drawing).label * strength(p.drawing);
    if (visible === 0) continue;
    const color = colorOf(p.drawing);
    if (p.drawing.kind === 'note') {
      // The dotted line that ties the words to their bar.
      const at = resolvePoint(p.drawing, view);
      const edge = p.drawing.side === 'below' ? p.box.y : p.box.y + p.box.h;
      if (at) {
        ctx.globalAlpha = visible;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(at.x, at.y);
        ctx.lineTo(at.x, edge);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 0.92 * visible;
    ctx.fillStyle = plateBg;
    ctx.fillRect(p.box.x, p.box.y, p.box.w, p.box.h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.75;
    ctx.strokeRect(p.box.x, p.box.y, p.box.w, p.box.h);
    ctx.globalAlpha = visible;
    ctx.fillStyle = color;
    ctx.fillText(p.text, p.textOrigin.x, p.textOrigin.y);
  }

  ctx.restore();
}

/** Rings, dots and the points of notes: what a claim stands on, over the lines. */
function paintPointers(ctx: CanvasRenderingContext2D, drawings: readonly ChartDrawing[], view: DrawingViewport, shown: (d: ChartDrawing) => Progress, strength: (d: ChartDrawing) => number): void {
  const dot = (x: number, y: number, r: number) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
  for (const d of drawings) {
    const { shape } = shown(d);
    if (shape === 0) continue;
    const solid = strength(d);
    ctx.strokeStyle = ctx.fillStyle = colorOf(d);
    ctx.globalAlpha = solid;
    if (d.kind === 'curve') {
      const points = resolveDots(d, view), seen = points.filter((p) => p.x >= 0 && p.x <= view.paneWidth);
      // The same way along the bars in sight as the star goes.
      const along = ease(shape) * (seen.length - 1), k = Math.floor(along), from = seen[k], to = seen[Math.min(seen.length - 1, k + 1)];
      if (!from || !to) continue;
      const end = shape === 1 ? Infinity : from.x + (to.x - from.x) * (along - k);
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.filter((p) => p.x <= end).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      if (shape < 1) ctx.lineTo(end, from.y + (to.y - from.y) * (along - k));
      ctx.stroke();
    } else if (d.kind === 'ring') {
      const r = resolveRing(d, view);
      if (!r) continue;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(r.cx, r.cy, r.rx, r.ry, 0, -Math.PI / 2, -Math.PI / 2 + ease(shape) * Math.PI * 2);
      ctx.stroke();
    } else if (d.kind === 'mark') {
      const x = view.timeToX(d.time), top = view.paneTop ?? 0;
      if (x === null) continue;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + (view.paneHeight - top) * ease(shape));
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (d.kind === 'note') {
      const at = resolvePoint(d, view);
      if (at) dot(at.x, at.y, 8 - 4.5 * ease(shape));
    } else if (d.kind === 'dots') {
      const points = resolveDots(d, view);
      const reached = shape === 1 ? points.length : Math.floor(shape * points.length + 0.4);
      for (const p of points.slice(0, reached)) {
        ctx.globalAlpha = solid;
        dot(p.x, p.y, 3.5);
        ctx.globalAlpha = 0.22 * solid;
        dot(p.x, p.y, 7.5);
      }
    }
  }
  ctx.globalAlpha = 1;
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
          const data = args.data as DrawingsLayerData | undefined;
          return !!data && (Array.isArray(data) ? data.length > 0 : true);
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
