import type { AppearancePreferences } from '@/lib/settings/preferences';
import type { StageDay } from './day';
import { barOf } from './bar';
import { curveTo, gather, type Frame, type Scale, type Slot } from './draw';
import type { StageStock } from './model';

/**
 * The dots that travel on the lines of the stage. A dot retraces what the price of its
 * stock has done today, from yesterday's close to the moment on the screen, and goes on
 * through the bar into the panel of the stock where it has one. So it moves in an open and
 * in a closed market. It does not say that a price has arrived: `LineLight` says that. Pure.
 */

/** Units of the picture a dot travels in a second. */
const SPEED = 95;
/** Over this distance a dot comes up at the start of its way and goes out at the end. */
const FADE = 14;
const CURVE_STEPS = 10;

/** The way of one stock: x, y and the distance walked, for every point. */
export interface Way {
  symbol: string;
  points: number[];
  length: number;
  /** Where the line of the day ends: a dot stands here when less motion is asked for. */
  end: number;
  /** Where the curve to the bar begins, and the side it is on. */
  turn: number;
  up: boolean;
  zero: number;
  /** Where the curve to the panel leaves the bar; nowhere for a stock without a panel. */
  out: number;
}
export interface Dot { x: number; y: number; up: boolean; light: number }

/** The points of a curve of the picture: M, H and C, absolute. */
function follow(path: string, to: (x: number, y: number) => void) {
  let [x, y] = [0, 0];
  const go = (nx: number, ny: number) => { to(nx, ny); [x, y] = [nx, ny]; };
  for (const part of path.match(/[MHC][^MHC]*/g) ?? []) {
    const n = (part.slice(1).match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (part[0] === 'M') go(n[0]!, n[1]!);
    else if (part[0] === 'H') go(n[0]!, y);
    else {
      const [x0, y0] = [x, y];
      for (let k = 1; k <= CURVE_STEPS; k += 1) {
        const t = k / CURVE_STEPS;
        const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
        go(a * x0 + b * n[0]! + c * n[2]! + d * n[4]!, a * y0 + b * n[1]! + c * n[3]! + d * n[5]!);
      }
    }
  }
}

/** Whether a stock has a line of the day at moment `k`: without one it is only on the bar. */
export const hasLine = (q: StageStock, k: number) => !!q.path && q.path.some((v, j) => v !== null && j <= k);

/** The way of every stock that has a place at moment `k`. `panels` says which stocks have a panel, and where. */
export function waysOf(day: StageDay, k: number, s: Scale, f: Frame, panels: ReadonlyMap<string, Slot>): Way[] {
  const bar = barOf(day, k, f);
  return day.stocks.flatMap((q, i) => {
    const v = day.at(i, k);
    const place = bar.y[i] ?? null;
    if (v === null || place === null) return [];
    const points: number[] = [];
    let length = 0;
    const to = (x: number, y: number) => {
      const n = points.length;
      if (n > 0) length += Math.hypot(x - points[n - 3]!, y - points[n - 2]!);
      points.push(x, y, length);
    };
    if (q.path && hasLine(q, k)) {
      to(f.left, s.zero);
      // A missing candle is a gap in the line. The dot passes over it; nothing is drawn there.
      for (let j = 0; j <= Math.min(k, day.slots - 1); j += 1) {
        const at = j === day.last ? q.pct : (q.path[j] ?? null);
        if (at !== null) to(s.x(j), s.y(at));
      }
      if (day.live && k === day.last) to(s.x(k), s.y(v));
    }
    const end = length;
    // From the end of the line straight on to where the curves begin.
    to(f.x1, s.y(v));
    const turn = length;
    follow(gather(f, s.y(v), place), to);
    const slot = panels.get(q.symbol);
    const out = slot ? length + f.barW : Infinity;
    if (slot) follow(curveTo(place, slot), to);
    return [{ symbol: q.symbol, points, length, end, turn, up: v >= 0, zero: s.zero, out }];
  });
}

/** The distance between two dots of one line: less than the shortest line, so that none is ever empty. */
export const gapOf = (f: Frame) => (f.barX - f.left) * 0.95 - 2 * FADE;
/** The curves to the panels are short. Between two dots that come through the bar, this many more leave it; on the shortest ones enough that there is always one. */
const MORE = 3;
const MORE_ON_SHORT = 9;

/** Where in its turn a line is, from 0 to 1: always the same for the same name, so the dots do not walk in a row. */
function phaseOf(symbol: string): number {
  let n = 7;
  for (let i = 0; i < symbol.length; i += 1) n = (n * 31 + symbol.charCodeAt(i)) % 100_003;
  // Names that differ in one letter are far apart.
  return (n * 0.618034) % 1;
}

/** The point at a distance along a way, in the colour of the line under it: above yesterday's close or below. */
export function dotAt(w: Way, way: number): Dot {
  const p = w.points;
  let [lo, hi] = [0, p.length / 3 - 1];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (p[mid * 3 + 2]! <= way) lo = mid; else hi = mid; }
  const [a, b] = [lo * 3, hi * 3];
  const t = Math.max(0, Math.min(1, (way - p[a + 2]!) / (p[b + 2]! - p[a + 2]! || 1)));
  const y = p[a + 1]! + (p[b + 1]! - p[a + 1]!) * t;
  return {
    x: p[a]! + (p[b]! - p[a]!) * t,
    y,
    up: way >= w.turn || y === w.zero ? w.up : y < w.zero,
    light: Math.max(0, Math.min(1, way / FADE, (w.length - way) / FADE)),
  };
}

/** The dots of one line at a time. They keep their distance when a new price makes the line longer. */
export function dotsOn(w: Way, ms: number, gap: number): Dot[] {
  const dots: Dot[] = [];
  const first = ((ms * SPEED) / 1000 + phaseOf(w.symbol) * gap) % gap;
  const more = w.length - w.out < gap / (MORE + 1) ? MORE_ON_SHORT : MORE;
  for (let n = -more; ; n += 1) {
    const way = first + (n * gap) / (more + 1);
    if (way > w.length) return dots;
    const through = n % (more + 1) === 0;
    if (way < (through ? 0 : w.out)) continue;
    const dot = dotAt(w, way);
    if (!through) dot.light = Math.min(dot.light, (way - w.out) / FADE);
    dots.push(dot);
  }
}

/** The rising and the falling colour, as a value or as the name of one of the stage; null for no dots. */
export function dotColours(p: Pick<AppearancePreferences, 'stageDots' | 'dotUp' | 'dotDown' | 'candleUp' | 'candleDown'>): readonly [string, string] | null {
  if (p.stageDots === 'off') return null;
  if (p.stageDots === 'own') return [p.dotUp, p.dotDown];
  return p.stageDots === 'candles' ? [p.candleUp, p.candleDown] : ['--green', '--red'];
}
