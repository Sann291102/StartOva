import {
  resolveDots,
  resolveLevelRay,
  resolveLineSegment,
  resolvePoint,
  resolveProfile,
  resolveRing,
  resolveZoneRect,
  type ChartDrawing,
  type CurveDrawing,
  type DrawingViewport,
} from '../drawings';

/**
 * When Tara draws what, and where her star is meanwhile. Drawings and a clock in,
 * progress and pixels out: nothing here knows about a canvas or the browser.
 *
 * The finished drawing is already on the chart's list when this starts. Motion only
 * uncovers it, so whatever happens to the clock, the drawing itself is complete.
 */

/** Milliseconds, slowed a little from the product videos so a person can follow. */
export const BEAT = { arrive: 200, travelMin: 220, travelMax: 560, pause: 170, label: 200, extend: 260, leave: 500, fade: 450 } as const;
const SHAPE_MS: Record<Visit['kind'], number> = { line: 520, level: 480, zone: 520, ring: 460, note: 240, dots: 210, mark: 320, curve: 1100, profile: 800, trace: 1100 };

/** The star visits this many. What comes after them appears together, or a long list would never end. */
export const MAX_VISITS = 12;
/** A longer performance is played faster, to fit. */
export const MAX_MS = 8000;

interface Point { x: number; y: number }

/**
 * A line that is on the chart already, which the star only follows: the curve of an
 * indicator. It is never stored and never painted by us; `toY` asks the chart where a
 * value is, also in a pane below the price.
 */
export interface Trace {
  kind: 'trace';
  id: string;
  points: ReadonlyArray<{ time: number; value: number }>;
  toY: (value: number) => number | null;
}
export type Visit = ChartDrawing | Trace;

/** One drawing's turn: the star leaves for it at `goAt`, draws from `drawAt` and is done at `doneAt`. */
export interface Beat { id: string; goAt: number; drawAt: number; doneAt: number }

export interface Timeline {
  beats: Beat[];
  /** Every shape and label is complete. Her words may start. */
  done: number;
  /** The star has left too. */
  end: number;
}

/** How much of one drawing is uncovered, each from 0 to 1. */
export interface Progress { shape: number; label: number; extend: number }
export const COMPLETE: Progress = { shape: 1, label: 1, extend: 1 };
const HIDDEN: Progress = { shape: 0, label: 0, extend: 0 };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const mix = (a: number, b: number, p: number) => a + (b - a) * p;
export const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2);

/** Where the pen is after `p` of a drawing, or null when the drawing is not in sight. */
export function penAt(drawing: Visit, p: number, view: DrawingViewport): Point | null {
  const at = pen(drawing, p, view);
  if (!at) return null;
  return { x: clamp(at.x, 0, view.paneWidth), y: at.y };
}

/** The part of a curve inside the view: she does not run along what nobody sees. */
function onScreen(trace: Trace | CurveDrawing, view: DrawingViewport): Point[] {
  if (trace.kind === 'curve') return resolveDots(trace, view).filter((p) => p.x >= 0 && p.x <= view.paneWidth);
  return trace.points.flatMap((p) => {
    const x = view.timeToX(p.time);
    if (x === null || x < 0 || x > view.paneWidth) return [];
    const y = trace.toY(p.value);
    return y === null ? [] : [{ x, y }];
  });
}

function pen(d: Visit, p: number, view: DrawingViewport): Point | null {
  switch (d.kind) {
    case 'zone': {
      const r = resolveZoneRect(d, view);
      return r && { x: mix(Math.max(0, r.x1), Math.min(view.paneWidth, r.x2), ease(p)), y: r.y1 };
    }
    case 'level': {
      const s = resolveLevelRay(d, view);
      return s && { x: mix(Math.max(0, s.x1), s.x2, ease(p)), y: s.y1 };
    }
    case 'line': {
      // Its own two points. The part that runs on to the edge follows by itself.
      const s = resolveLineSegment({ ...d, extendRight: false }, view);
      return s && { x: mix(s.x1, s.x2, ease(p)), y: mix(s.y1, s.y2, ease(p)) };
    }
    case 'ring': {
      const r = resolveRing(d, view);
      if (!r) return null;
      const angle = -Math.PI / 2 + ease(p) * Math.PI * 2;
      return { x: r.cx + r.rx * Math.cos(angle), y: r.cy + r.ry * Math.sin(angle) };
    }
    case 'profile': {
      const rows = resolveProfile(d, view), first = rows?.[0], last = rows?.at(-1);
      return first && last ? { x: first.x + 20, y: mix(first.y, last.y + last.h, p) } : null;
    }
    case 'curve':
    case 'trace': {
      const points = onScreen(d, view);
      if (!points.length) return null;
      const at = ease(p) * (points.length - 1), k = Math.floor(at);
      const from = points[k]!, to = points[Math.min(points.length - 1, k + 1)]!;
      return { x: mix(from.x, to.x, at - k), y: mix(from.y, to.y, at - k) };
    }
    case 'mark': {
      const x = view.timeToX(d.time), top = view.paneTop ?? 0;
      return x === null ? null : { x, y: mix(top, view.paneHeight, ease(p)) };
    }
    case 'note':
      return resolvePoint(d, view);
    case 'dots': {
      const points = resolveDots(d, view);
      if (!points.length) return null;
      const reached = p * points.length;
      const k = Math.min(points.length - 1, Math.floor(reached));
      const from = points[Math.max(0, k - 1)]!, to = points[k]!;
      const f = k === 0 ? 1 : ease(clamp((reached - k) * 1.6, 0, 1));
      return { x: mix(from.x, to.x, f), y: mix(from.y, to.y, f) };
    }
  }
}

/** Is any of it inside the pane? A shape nobody can see is not worth a journey. */
function inSight(d: Visit, view: DrawingViewport): boolean {
  if (d.kind === 'trace' || d.kind === 'curve') return onScreen(d, view).length > 0;
  const a = pen(d, 0, view), b = pen(d, 1, view);
  if (!a || !b) return false;
  const high = Math.min(a.y, b.y), low = Math.max(a.y, b.y), left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
  return right >= 0 && left <= view.paneWidth && low >= (view.paneTop ?? 0) && high <= view.paneHeight;
}

const lengthOf = (d: Visit) => (d.kind === 'dots' ? Math.max(1, d.points.length) * SHAPE_MS.dots : SHAPE_MS[d.kind]);

/** She comes from the corner next to her panel. */
const homeOf = (view: DrawingViewport): Point => ({ x: view.paneWidth - 14, y: view.paneHeight - 14 });

export function buildTimeline(drawings: readonly Visit[], view: DrawingViewport): Timeline {
  const visits = drawings.filter((d) => inSight(d, view)).slice(0, MAX_VISITS);
  if (!visits.length) return { beats: [], done: BEAT.fade, end: BEAT.fade };

  const beats: Beat[] = [];
  let clock = BEAT.arrive;
  let from = homeOf(view);
  for (const d of visits) {
    const start = penAt(d, 0, view)!;
    const travel = clamp(200 + Math.hypot(start.x - from.x, start.y - from.y) * 0.75, BEAT.travelMin, BEAT.travelMax);
    const drawAt = clock + travel, doneAt = drawAt + lengthOf(d);
    beats.push({ id: d.id, goAt: clock, drawAt, doneAt });
    clock = doneAt + BEAT.pause;
    from = penAt(d, 1, view)!;
  }

  const drawn = beats.at(-1)!.doneAt;
  const rate = Math.min(1, (MAX_MS - BEAT.extend) / drawn);
  const quick = rate === 1 ? beats : beats.map((b) => ({ id: b.id, goAt: b.goAt * rate, drawAt: b.drawAt * rate, doneAt: b.doneAt * rate }));
  const done = drawn * rate + BEAT.extend;
  return { beats: quick, done, end: done + BEAT.leave };
}

const part = (t: number, from: number, ms: number) => clamp((t - from) / ms, 0, 1);

/** Progress of one drawing. What the star does not visit fades in with the last label. */
export function progressAt(timeline: Timeline, id: string, t: number): Progress {
  if (t >= timeline.done) return COMPLETE;
  const beat = timeline.beats.find((b) => b.id === id);
  if (!beat) {
    const p = part(t, timeline.done - BEAT.extend, BEAT.extend);
    return p === 0 ? HIDDEN : { shape: p === 0 ? 0 : 1, label: p, extend: 1 };
  }
  if (t < beat.drawAt) return HIDDEN;
  return {
    shape: part(t, beat.drawAt, beat.doneAt - beat.drawAt),
    label: part(t, beat.doneAt, BEAT.label),
    extend: part(t, beat.doneAt, BEAT.extend),
  };
}

/** Where the star's dot is, and how solid she is. Null before she comes and after she left. */
export function starAt(timeline: Timeline, drawings: readonly Visit[], t: number, view: DrawingViewport): (Point & { alpha: number }) | null {
  if (!timeline.beats.length || t < 0 || t >= timeline.end) return null;
  const find = (id: string) => drawings.find((d) => d.id === id);
  let at = homeOf(view);
  let last: Point = at;
  for (const beat of timeline.beats) {
    const d = find(beat.id);
    if (!d || t < beat.goAt) break;
    if (t < beat.drawAt) {
      const to = penAt(d, 0, view);
      if (!to) break;
      const p = ease(part(t, beat.goAt, beat.drawAt - beat.goAt));
      // A slight curve, so she flies rather than slides.
      const lift = Math.sin(p * Math.PI) * Math.min(26, Math.hypot(to.x - last.x, to.y - last.y) * 0.12);
      at = { x: mix(last.x, to.x, p), y: mix(last.y, to.y, p) - lift };
      break;
    }
    const here = penAt(d, part(t, beat.drawAt, beat.doneAt - beat.drawAt), view);
    if (here) at = last = here;
  }
  const leaving = ease(part(t, timeline.done, BEAT.leave));
  return { x: at.x + 34 * leaving, y: at.y + 26 * leaving, alpha: part(t, 0, BEAT.arrive) * (1 - leaving) };
}

/** Which drawing she is at, counted from 1, for "Working on the chart, 2 of 6". */
export function stepAt(timeline: Timeline, t: number): { step: number; of: number } {
  const of = timeline.beats.length;
  return { step: clamp(timeline.beats.filter((b) => t >= b.goAt).length, Math.min(1, of), of), of };
}
