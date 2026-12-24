import { registerChartType, registerRendererLayer, type RendererLayerArgs } from '@luxalgo/vela/plugin';
import { autoSteps, buildCells, compact, signed, type Cells, type FootprintSeriesBar } from '@/lib/intelligence/footprint/rows';

/**
 * The footprint as a Vela chart type: the volume sold (left) and bought (right) at
 * each price, a thin candle between them, and delta and total under each candle.
 * It paints the whole price series itself, so candles from before the recording are
 * ordinary ones beside it, and all of them are when there is no room for numbers.
 */
export const FOOTPRINT_STYLE = 'startova-footprint';

export interface FootprintColors { text: string; muted: string; card: string; line: string; up: string; down: string; accent: string; font: string }
export interface FootprintLayerData {
  bars: ReadonlyMap<number, FootprintSeriesBar>;
  /** The smallest price step of the stock, in rupees. */
  tick: number;
  /** Price steps per row, or null for automatic. */
  steps: number | null;
  ratio: number;
  colors: FootprintColors;
  /** The one candle whose footprint is open while the others are normal candles; its start, or null. */
  open?: number | null;
  /** Told where the open candle stands, in pixels from the left, each time it is drawn. */
  onPlace?: (x: number) => void;
  /** Told when the chart changes between rows and normal candles. */
  onMode?: (rows: boolean) => void;
}

/** Narrower candles have no room for two numbers. */
const MIN_CANDLE_PX = 54;
const MIN_ROW_PX = 13;
/** Rows of a chosen height may get lower than readable: they stay as colour down to this. */
const MIN_CELL_PX = 3;
/** Under the candles: delta and total. */
export const FOOT_PX = 36;

let registered = false;

/** Before a chart is created: a chart only knows the types that exist by then. */
export function ensureFootprintStyle(): void {
  if (registered) return;
  registered = true;
  registerChartType({ id: FOOTPRINT_STYLE, label: 'Footprint', basePainting: 'none', tickerModifier: false });
  registerRendererLayer({ id: FOOTPRINT_STYLE, placement: 'above-data', create: createLayer });
}

function createLayer() {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let mode: boolean | null = null;
  // A candle's rows change only when its data, the row height or the ratio does; panning reuses them.
  let cache = new WeakMap<FootprintSeriesBar, Cells | null>();
  let cacheKey = '';

  return {
    mount(el: HTMLCanvasElement) { canvas = el; ctx = el.getContext('2d'); },
    destroy() { canvas = null; ctx = null; },
    render(args: RendererLayerArgs) {
      if (!canvas || !ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const data = args.data as FootprintLayerData | undefined;
      if (args.priceStyle !== FOOTPRINT_STYLE || !data || !canvas.clientWidth || !canvas.clientHeight) return;
      const { coords, scale, bounds, bars } = args;
      // The canvas covers more than the plot, so its own size gives the scale; the plot's would shift every cell.
      ctx.setTransform(canvas.width / canvas.clientWidth, 0, 0, canvas.height / canvas.clientHeight, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, bounds.top, coords.width, bounds.height);
      ctx.clip();

      const y = (price: number) => coords.priceToY(price, scale, bounds);
      const pitch = coords.pxPerBar();
      const perRupee = Math.abs(y(scale.min) - y(scale.max)) / (scale.max - scale.min || 1);
      const steps = data.steps ?? autoSteps(data.tick, perRupee, MIN_ROW_PX);
      const rowPx = steps * data.tick * perRupee;
      const rows = pitch >= MIN_CANDLE_PX && rowPx >= MIN_CELL_PX;
      const key = `${data.tick}|${steps}|${data.ratio}`;
      if (key !== cacheKey) { cache = new WeakMap(); cacheKey = key; }
      const cellsOf = (b: FootprintSeriesBar) => {
        let c = cache.get(b);
        if (c === undefined) { c = buildCells(b, { tick: data.tick, steps, ratio: data.ratio }); cache.set(b, c); }
        return c;
      };

      const range = coords.visibleLogicalRange();
      const from = Math.max(0, Math.floor(range.from) - 1), to = Math.min(bars.length - 1, Math.ceil(range.to) + 1);
      const seen: { x: number; bar: FootprintSeriesBar; cells: Cells | null }[] = [];
      for (let i = from; i <= to; i++) {
        const own = data.bars.get(bars[i]!.time) ?? { ...bars[i]!, rows: [] };
        seen.push({ x: coords.logicalToX(i), bar: own, cells: rows ? cellsOf(own) : null });
      }
      const foot = bounds.top + bounds.height - FOOT_PX;
      const most = Math.max(1, ...seen.map((s) => s.cells?.most ?? 0));

      const open = data.open == null ? undefined : seen.find((s) => s.bar.time === data.open && !s.cells);
      if (open) {
        const w = Math.max(9, pitch);
        ctx.fillStyle = data.colors.accent;
        ctx.globalAlpha = 0.2;
        ctx.fillRect(open.x - w / 2, bounds.top, w, bounds.height);
        ctx.globalAlpha = 1;
        data.onPlace?.(open.x);
      }
      if (rows) recordingStart(ctx, seen, pitch, bounds.top, foot, data.colors);
      for (const s of seen) {
        candle(ctx, s.bar, s.x, y, s.cells ? 3 : Math.max(1, Math.min(18, pitch * 0.62)), data.colors);
        if (s.cells) cells(ctx, s.cells, s.x, y, pitch, rowPx, most, data.colors);
      }
      if (seen.some((s) => s.cells)) footer(ctx, seen, foot, coords.width, pitch, data.colors);
      ctx.restore();

      if (mode !== rows) { mode = rows; const tell = data.onMode; if (tell) queueMicrotask(() => tell(rows)); }
    },
  };
}

function candle(ctx: CanvasRenderingContext2D, b: FootprintSeriesBar, x: number, y: (p: number) => number, width: number, c: FootprintColors) {
  ctx.fillStyle = b.close >= b.open ? c.up : c.down;
  const cx = Math.round(x), top = y(Math.max(b.open, b.close)), bottom = y(Math.min(b.open, b.close));
  ctx.fillRect(cx - 0.5, y(b.high), 1, Math.max(1, y(b.low) - y(b.high)));
  ctx.fillRect(cx - width / 2, top, width, Math.max(1, bottom - top));
}

function cells(ctx: CanvasRenderingContext2D, all: Cells, x: number, y: (p: number) => number, pitch: number, rowPx: number, most: number, c: FootprintColors) {
  const gap = 4, w = (pitch - 8) / 2 - gap, size = Math.min(12, Math.max(9, rowPx * 0.74)), text = rowPx >= 9;
  ctx.textBaseline = 'middle';
  for (const cell of all.cells) {
    const top = y(cell.to), h = y(cell.from) - top;
    for (const side of [0, 1] as const) {
      const volume = side ? cell.buy : cell.sell, left = side ? x + gap : x - gap - w;
      // The square root keeps small volumes visible beside a very large one.
      ctx.globalAlpha = 0.06 + 0.58 * Math.sqrt(volume / most);
      ctx.fillStyle = side ? c.up : c.down;
      ctx.fillRect(left, top + 0.5, w, Math.max(1, h - 1));
      ctx.globalAlpha = 1;
      const outlined = side ? cell.buyImbalance : cell.sellImbalance;
      if (outlined && h >= 5) {
        ctx.strokeStyle = side ? c.up : c.down;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(left + 0.8, top + 1.3, w - 1.6, h - 2.6);
      }
      if (!text) continue;
      ctx.font = `${outlined || cell.poc ? 700 : 400} ${size}px ${c.font}`;
      const label = compact(volume);
      if (ctx.measureText(label).width > w - 5) continue;
      ctx.fillStyle = c.text;
      ctx.textAlign = side ? 'left' : 'right';
      ctx.fillText(label, side ? left + 4 : left + w - 4, top + h / 2 + 0.5);
    }
    if (cell.poc) {
      ctx.fillStyle = c.accent;
      ctx.fillRect(x - gap - w - 3, top, 3, h);
      ctx.fillRect(x + gap + w, top, 3, h);
    }
  }
}

function footer(ctx: CanvasRenderingContext2D, seen: { x: number; cells: Cells | null }[], top: number, width: number, pitch: number, c: FootprintColors) {
  ctx.fillStyle = c.card;
  ctx.fillRect(0, top, width, FOOT_PX);
  ctx.fillStyle = c.line;
  ctx.fillRect(0, top, width, 1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { x, cells: s } of seen) {
    if (!s) continue;
    ctx.font = `700 ${pitch < 62 ? 11 : 12}px ${c.font}`;
    ctx.fillStyle = s.delta < 0 ? c.down : c.up;
    ctx.fillText(signed(s.delta), x, top + 11);
    ctx.font = `400 ${pitch < 62 ? 11 : 12}px ${c.font}`;
    ctx.fillStyle = c.muted;
    ctx.fillText(compact(s.total), x, top + 26);
  }
}

/** Where normal candles end and the recorded ones begin. */
function recordingStart(ctx: CanvasRenderingContext2D, seen: { x: number; cells: Cells | null }[], pitch: number, top: number, bottom: number, c: FootprintColors) {
  const at = seen.findIndex((s, i) => s.cells && i > 0 && seen.slice(0, i).every((b) => !b.cells));
  if (at < 0) return;
  const x = Math.round(seen[at]!.x - pitch / 2);
  ctx.strokeStyle = c.muted;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, bottom);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = `400 12px ${c.font}`;
  ctx.fillStyle = c.muted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('Recording starts', x - 6, bottom - 10);
}
