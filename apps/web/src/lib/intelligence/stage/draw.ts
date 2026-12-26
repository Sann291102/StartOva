import { SESSION_SLOTS, type StageBar, type StageProfile } from './model';
import type { StageDay } from './day';

/**
 * The geometry of the stage, in the units of the board (1452 by 650 on a desk,
 * 358 by 300 on a phone). Pure: figures in, SVG paths out.
 */
export interface Frame {
  w: number;
  h: number;
  /** Yesterday's close; the first and the last candle. */
  left: number;
  x0: number;
  x1: number;
  /** The bar that counts. */
  barX: number;
  barW: number;
  top: number;
  bottom: number;
  /** The strip of moments under the lines. */
  stripY: number;
  stripH: number;
  /** The bar has a block for every sector; without, it is one block of all stocks by place. */
  sectors?: boolean;
}
export const DESK: Frame = { w: 1452, h: 650, left: 46, x0: 52, x1: 472, barX: 510, barW: 88, top: 54, bottom: 595, stripY: 602, stripH: 16, sectors: true };
export const PHONE: Frame = { w: 358, h: 296, left: 34, x0: 42, x1: 262, barX: 312, barW: 46, top: 24, bottom: 254, stripY: 264, stripH: 18, sectors: false };

export interface Slot {
  side: 'bull' | 'bear';
  kind: 'card' | 'tile';
  x: number;
  y: number;
  w: number;
  h: number;
  /** Where its curve arrives at the edge of the panels, and the way on between the columns. */
  arrive: number;
  tail: string;
}
export const PER_SIDE = 19;
const PANEL_X = 640;
const COLUMNS = [{ x: 1030, w: 422, n: 3 }, { x: 896, w: 122, n: 4 }, { x: 768, w: 122, n: 5 }, { x: 640, w: 122, n: 7 }] as const;
const HALF = 297;
const GAP = 6;

/** Three cards, then tiles, on each side; the strongest first. */
export const SLOTS: readonly Slot[] = (['bull', 'bear'] as const).flatMap((side) => {
  const top = side === 'bull' ? 20 : 333;
  const rowsOf = (n: number) => { const h = (HALF - GAP * (n - 1)) / n; return Array.from({ length: n }, (_, i) => ({ y: top + i * (h + GAP), h })); };
  const grid = COLUMNS.map((c) => rowsOf(c.n));
  /** The free lane between two rows of a column that is nearest to `y`: a curve passes there, not through a tile. */
  const lane = (col: number, y: number) => {
    const rows = grid[col]!;
    const lanes = rows.slice(1).map((r) => r.y - GAP / 2);
    return lanes.reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a), lanes[0]!);
  };
  return COLUMNS.flatMap((c, col) =>
    grid[col]!.map((r): Slot => {
      const goal = r.y + r.h / 2;
      // From the panel back to the edge: one lane in every column it has to pass.
      let y = goal;
      let way = '';
      for (let between = col + 1; between < COLUMNS.length; between += 1) {
        const at = lane(between, y);
        const right = COLUMNS[between]!.x + COLUMNS[between]!.w;
        way = `H${right}C${right + 4} ${at.toFixed(1)} ${right + 2} ${y.toFixed(1)} ${right + 6} ${y.toFixed(1)}${way}`;
        y = at;
      }
      return { side, kind: c.n === 3 ? 'card' : 'tile', x: c.x, y: r.y, w: c.w, h: r.h, arrive: y, tail: way };
    }),
  );
});

/** Percent to height, the same on both sides, with the crowd near zero spread a little. */
const bend = (v: number) => Math.sign(v) * Math.abs(v) ** 0.8;
export interface Scale { x: (k: number) => number; y: (pct: number) => number; zero: number; up: number; down: number }
export function scaleOf(day: StageDay, f: Frame): Scale {
  let up = 0.5;
  let down = 0.5;
  for (const s of day.stocks) for (const v of [s.pct, ...(s.path ?? [])]) if (v !== null) { up = Math.max(up, v); down = Math.max(down, -v); }
  // In half percents, so that one tick at the edge does not move the whole picture.
  up = Math.ceil(up * 2.06) / 2;
  down = Math.ceil(down * 2.06) / 2;
  const all = bend(up) + bend(down);
  const zero = f.top + ((f.bottom - f.top) * bend(up)) / all;
  const wide = SESSION_SLOTS - 1 + (day.live ? 1 : 0);
  return { x: (k) => f.x0 + ((f.x1 - f.x0) * Math.min(k, wide)) / wide, y: (v) => zero - (bend(v) / all) * (f.bottom - f.top), zero, up, down };
}

/** The line of one stock from yesterday's close. A missing candle is a gap and is never bridged. */
export function linePath(day: StageDay, i: number, s: Scale, f: Frame): string {
  const stock = day.stocks[i]!;
  let d = `M${f.left} ${s.zero.toFixed(1)}`;
  let pen = true;
  for (let k = 0; k < day.slots; k += 1) {
    // After the close the last candle and the last price are the same moment.
    const v = k === day.last ? stock.pct : (stock.path?.[k] ?? null);
    if (v === null) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${s.x(k).toFixed(1)} ${s.y(v).toFixed(1)}`;
    pen = true;
  }
  if (day.live && stock.path && stock.path.length >= day.slots - 1) d += `${pen ? 'L' : 'M'}${s.x(day.last).toFixed(1)} ${s.y(stock.pct).toFixed(1)}`;
  return d;
}

export const pathThrough = (line: ReadonlyArray<number | null>, s: Scale, f: Frame) =>
  `M${f.left} ${s.zero.toFixed(1)}${line.map((v, k) => (v === null ? '' : `L${s.x(k).toFixed(1)} ${s.y(v).toFixed(1)}`)).join('')}`;

export function bandPath(day: StageDay, s: Scale, f: Frame): string {
  const all = Array.from({ length: day.last + 1 }, (_, k) => day.moment(k));
  const back = all.map((m, k) => (m.q1 === null ? '' : `L${s.x(k).toFixed(1)} ${s.y(m.q1).toFixed(1)}`)).reverse().join('');
  return `${pathThrough(all.map((m) => m.q3), s, f)}${back}z`;
}

/** How many stood above and below at each moment. */
export function stripPaths(day: StageDay, s: Scale, f: Frame): { up: string; down: string } {
  let up = '';
  let down = '';
  const w = Math.max(1, (f.x1 - f.x0) / SESSION_SLOTS - 1);
  for (let k = 0; k <= day.last; k += 1) {
    const m = day.moment(k);
    const n = m.order.length || 1;
    const x = (s.x(k) - w / 2).toFixed(1);
    const u = (f.stripH * m.up) / n;
    const d = (f.stripH * m.down) / n;
    up += `M${x} ${f.stripY + f.stripH}v-${u.toFixed(1)}h${w.toFixed(1)}v${u.toFixed(1)}z`;
    down += `M${x} ${f.stripY}v${d.toFixed(1)}h${w.toFixed(1)}v-${d.toFixed(1)}z`;
  }
  return { up, down };
}

/** Place `n` of `of` on the bar. */
export const barY = (f: Frame, n: number, of: number) => f.top + ((f.bottom - f.top) * (n + 0.5)) / Math.max(1, of);

export function gather(f: Frame, from: number, to: number): string {
  const reach = f.barX - f.x1;
  return `M${f.x1} ${from.toFixed(1)}C${f.x1 + reach * 0.52} ${from.toFixed(1)} ${f.barX - reach * 0.52} ${to.toFixed(1)} ${f.barX} ${to.toFixed(1)}`;
}
export const curveTo = (from: number, slot: Slot): string => {
  const x = DESK.barX + DESK.barW;
  const reach = (PANEL_X - x) * 0.52;
  return `M${x} ${from.toFixed(1)}C${(x + reach).toFixed(1)} ${from.toFixed(1)} ${(PANEL_X - reach).toFixed(1)} ${slot.arrive.toFixed(1)} ${PANEL_X} ${slot.arrive.toFixed(1)}${slot.tail}`;
};
/** Yesterday's close under the lines, and the line between the rising and the falling panels. */
export const zeroPath = (zero: number) => `M${DESK.left} ${zero.toFixed(1)}H${DESK.x1}M${PANEL_X} 325H${DESK.w}`;

/** Candles inside a box, up to slot `until`. The scale is that of the whole day, so nothing jumps while it plays. */
export function candlePaths(bars: readonly StageBar[], slotOf: (t: number) => number | null, until: number, box: { x: number; y: number; w: number; h: number }, low: number, high: number, slots = SESSION_SLOTS): { up: string; down: string } {
  const step = box.w / slots;
  const body = Math.max(1, step * 0.68);
  const y = (v: number) => box.y + ((high - v) / (high - low || 1)) * box.h;
  let up = '';
  let down = '';
  for (const b of bars) {
    const k = slotOf(b.t);
    if (k === null || k > until) continue;
    const x = box.x + k * step;
    const t = y(Math.max(b.o, b.c));
    const h = Math.max(0.8, y(Math.min(b.o, b.c)) - t);
    const d = `M${(x + step / 2).toFixed(1)} ${y(b.h).toFixed(1)}V${y(b.l).toFixed(1)}M${(x + (step - body) / 2).toFixed(1)} ${t.toFixed(1)}h${body.toFixed(1)}v${h.toFixed(1)}h-${body.toFixed(1)}z`;
    if (b.c >= b.o) up += d; else down += d;
  }
  return { up, down };
}

/** Where in the range it traded, lowest price at the bottom. */
export function profilePaths(p: StageProfile, box: { x: number; y: number; w: number; h: number }): { up: string; down: string } {
  const n = p.rising.length;
  const row = box.h / n;
  const t = Math.max(1, row - 1).toFixed(1);
  let up = '';
  let down = '';
  for (let j = 0; j < n; j += 1) {
    const y = (box.y + box.h - (j + 1) * row).toFixed(1);
    const a = (p.rising[j]! / p.max) * box.w;
    const c = (p.falling[j]! / p.max) * box.w;
    if (a > 0.3) up += `M${box.x} ${y}h${a.toFixed(1)}v${t}h-${a.toFixed(1)}z`;
    if (c > 0.3) down += `M${(box.x + a).toFixed(1)} ${y}h${c.toFixed(1)}v${t}h-${c.toFixed(1)}z`;
  }
  return { up, down };
}

/** Whole and half percents for the axis, at most five on a side. */
export function gridSteps(max: number): number[] {
  const step = [0.25, 0.5, 1, 2, 5, 10, 20].find((s) => max / s <= 5) ?? 50;
  return Array.from({ length: Math.floor(max / step + 1e-9) }, (_, i) => (i + 1) * step);
}
