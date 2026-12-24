import { registerRendererLayer, type RendererLayerArgs } from '@luxalgo/vela/plugin';
import { TARA_BODY, TARA_COLORS, TARA_INK } from '@startova/ui';
import { buildTimeline, starAt } from '@/lib/charts/motion/timeline';
import { viewportOf, type TaraPlay } from './drawingsLayer';
import { readCssToken } from './theme';

/**
 * Tara's star, over the chart while she draws. A small dot sits on the exact bar and
 * price; the star follows beside it, so she never covers what she points at. She only
 * goes where a drawing is: no other part of the app can send her somewhere.
 */
export const STARTOVA_STAR_LAYER_ID = 'startova-tara-star';

/** How far back her trail reaches. */
const TRAIL_STEPS = 9;
const TRAIL_MS = 14;

/** The live coordinates of each chart, by the element it stands in. */
const views = new WeakMap<Element, RendererLayerArgs['coords']>();

/**
 * The view of a chart exactly as it is, in milliseconds: with parts of bars, and with the
 * empty space after the newest one. The chart's own answer is cut to whole bars, so a view
 * given back from it would be another one.
 */
export function exactView(box: Element): { from: number; to: number } | null {
  const coords = views.get(box);
  if (!coords?.barCount) return null;
  const { from, to } = coords.visibleLogicalRange();
  return { from: coords.logicalToTime(from), to: coords.logicalToTime(to) };
}

let registered = false;
let body: Path2D | null = null;

function paintStar(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, args: RendererLayerArgs): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const play = args.data as TaraPlay | null | undefined;
  if (!play) return;
  const view = viewportOf(args);
  play.timeline ??= buildTimeline(play.entering, view);
  const timeline = play.timeline;
  const where = (t: number) => starAt(timeline, play.entering, t, view);
  const now = where(play.t);
  if (!now || now.alpha <= 0.01) return;

  const fill = readCssToken('--fill'), onFill = readCssToken('--on-fill');
  const dpr = args.coords.dpr || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';

  ctx.strokeStyle = TARA_COLORS[1]!;
  for (let k = TRAIL_STEPS; k > 0; k--) {
    const a = where(play.t - k * TRAIL_MS), b = where(play.t - (k - 1) * TRAIL_MS);
    if (!a || !b) continue;
    ctx.globalAlpha = now.alpha * 0.34 * (1 - k / (TRAIL_STEPS + 1));
    ctx.lineWidth = 7 * (1 - k / (TRAIL_STEPS + 2));
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  ctx.globalAlpha = now.alpha;
  ctx.fillStyle = onFill;
  ctx.strokeStyle = fill;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(now.x, now.y, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Smaller on a phone, where the chart is.
  const size = args.coords.width < 480 ? 0.4 : 0.52;
  const r = 29.5 * size;
  // Beside the dot, on the side that has room.
  const low = now.y + r * 2 + 12 > args.coords.height;
  ctx.font = `600 12px ${args.theme.fontFamily || 'ui-sans-serif, system-ui, sans-serif'}`;
  const tag = ctx.measureText(play.name).width + 16;
  const left = now.x + r * 2 + tag + 8 > args.coords.width;
  ctx.translate(now.x + (left ? -1 : 1) * (r + 5), now.y + (low ? -1 : 1) * (r + 5));

  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 2);
  glow.addColorStop(0, TARA_COLORS[1]!);
  // The same blue, seen through: two more digits of a hex colour are its strength.
  glow.addColorStop(1, `${TARA_COLORS[1]}00`);
  ctx.globalAlpha = now.alpha * 0.42;
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = now.alpha;
  ctx.save();
  ctx.scale(size, size);
  ctx.translate(-32, -32);
  const skin = ctx.createLinearGradient(36, 2, 28, 62);
  TARA_COLORS.forEach((c, i) => skin.addColorStop(i / (TARA_COLORS.length - 1), c));
  body ??= new Path2D(TARA_BODY);
  ctx.fillStyle = skin;
  ctx.fill(body);
  ctx.lineWidth = 2;
  ctx.strokeStyle = onFill;
  ctx.stroke(body);
  ctx.fillStyle = TARA_INK;
  for (const x of [25, 39]) {
    ctx.beginPath();
    ctx.ellipse(x, 31, 3.8, 6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const at = left ? -r - tag + 1 : r - 1;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(at, 3, tag, 21, 10.5);
  ctx.fill();
  ctx.fillStyle = onFill;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(play.name, at + 8, 14);
}

export function ensureTaraStarLayer(): void {
  if (registered) return;
  registered = true;
  registerRendererLayer({
    id: STARTOVA_STAR_LAYER_ID,
    placement: 'top',
    create: () => {
      let canvas: HTMLCanvasElement | null = null;
      let ctx: CanvasRenderingContext2D | null = null;
      return {
        mount(el: HTMLCanvasElement) { canvas = el; ctx = el.getContext('2d'); },
        // Asked on every frame, also when there is nothing to paint.
        hasContent(args: RendererLayerArgs) {
          const box = canvas?.closest('[data-chart-engine]');
          if (box) views.set(box, args.coords);
          return !!args.data;
        },
        render(args: RendererLayerArgs) { if (canvas && ctx) paintStar(ctx, canvas, args); },
        destroy() { canvas = null; ctx = null; },
      };
    },
  });
}
