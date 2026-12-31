/**
 * The chart drawing model — Tara's hands on the chart (AI-OPERATING-SYSTEM.md §5).
 *
 * Everything downstream ("FVG", "draw trendline", support and resistance,
 * order blocks, liquidity zones) renders through the shapes declared here, so
 * this file is deliberately the whole vocabulary: zone, line and level make a
 * claim; dots, ring and note point at the bars that claim stands on.
 *
 * Keeping the vocabulary this small is a decision, not an unfinished state.
 * Every shape has to be resolved against a viewport that can refuse to place
 * a price or a time, and every refusal needs a ruling on what to draw
 * instead — so each new shape is a new way to be confidently wrong. A shape
 * earns its place only when an indicator genuinely cannot be said in the
 * three that exist.
 *
 * ── WHY THIS IS FRAMEWORK-FREE ─────────────────────────────────────────────
 *
 * No lightweight-charts import, no React. The geometry is the part that is
 * easy to get wrong and impossible to eyeball (a zone drawn one bar to the
 * left is still a plausible-looking rectangle), so it is resolved by pure
 * functions that take injected coordinate converters and are asserted in
 * `drawings.test.ts`. `components/charts/drawingPrimitive.ts` supplies the
 * real converters from the chart and does nothing but paint.
 *
 * ── TIME IS EPOCH SECONDS, LIKE EVERY OTHER CANDLE IN THE REPO ─────────────
 *
 * `Candle.time` is epoch **seconds, UTC** (see the Dhan REST/WS split in
 * `Gotchas/2026-08-11 - Dhan WebSocket LTT is an IST-based epoch`). Drawings
 * are derived from candles, so they carry the same convention and the cast to
 * lightweight-charts' `UTCTimestamp` happens once, at the paint boundary.
 */

/**
 * The one conversion from a `Candle` to a chart time.
 *
 * Shared with `TradeChart` rather than duplicated, because a drawing time that
 * disagrees with the series' bar time by even one second is not a *visible*
 * failure: `timeToCoordinate` simply returns null for a time that is not a bar,
 * and `resolveZoneRect` then clamps the zone to the left edge. The result is a
 * confident rectangle in the wrong place. One function, used by both, makes
 * that class of drift impossible.
 */
export function candleTime(candle: { timestamp: Date }): number {
  return Math.floor(candle.timestamp.getTime() / 1000);
}

/**
 * Which producer put this drawing on the chart.
 *
 * Load-bearing rather than cosmetic: it is the unit of erasure. Re-running FVG
 * detection must replace *only* the FVG zones and leave a trendline the user
 * drew by hand untouched — so every write is scoped by tag, and there is no
 * "clear the chart" that a detector can reach.
 */
export type DrawingTag =
  | 'fvg'
  | 'swing'
  | 'trendline'
  | 'order-block'
  | 'liquidity'
  | 'indicator'
  /** What Tara found and drew when asked (`lib/charts/studies`). */
  | 'study'
  | 'user';

/** Bullish/bearish drive the color; `neutral` renders in the muted token. */
export type DrawingDirection = 'bullish' | 'bearish' | 'neutral';

interface DrawingBase {
  /** Stable within a tag — a redraw of the same feature reuses its id. */
  id: string;
  tag: DrawingTag;
  /**
   * The instance that owns this drawing — the FINE unit of erasure.
   *
   * `tag` says what kind of thing a drawing is and is the coarse unit: "clear
   * the fair value gaps" is a tag operation. That is not enough once one tag
   * can hold several independent instances. Support and resistance fitted at
   * 0.25 ATR and the same indicator at 0.4 ATR are both `indicator`, and
   * redrawing one must not erase the other — nor should either disturb a
   * moving average that happens to share the tag.
   *
   * So an indicator sets `source` to its instance key and writes with
   * `replaceDrawingsBySource`. Detectors and user drawings leave it unset and
   * keep using the tag, which stays correct for them: there is only ever one
   * run of FVG detection on a chart.
   */
  source?: string;
  direction: DrawingDirection;
  /**
   * Short text naming what this drawing is — "Resistance 44,520", "FVG".
   *
   * Placement is per kind and is decided by `labelBoxFor`, not here. It is
   * dropped rather than moved when it would collide with another label; see
   * `layoutDrawingLabels` for why. Keep it to a few words: there is no
   * wrapping, and a long label is clamped to the pane and overlaps nothing
   * only by pushing other labels out.
   */
  label?: string;
  /** Its name is placed before every other one, wherever it stands in the list: what the picture is about must not lose it. */
  nameFirst?: true;
}

/**
 * A price band across a time range — fair value gaps, order blocks, supply and
 * demand zones. One shape covers all of them; only the tag and color differ.
 */
export interface ZoneDrawing extends DrawingBase {
  kind: 'zone';
  /** Upper price bound. `normalizeZone` guarantees top >= bottom. */
  top: number;
  bottom: number;
  /** Epoch seconds. Must be an actual bar time on the series being drawn. */
  startTime: number;
  /**
   * `null` means **open to the right edge** — the zone has not been resolved
   * and should keep extending as new bars print. This is the normal state of
   * an unmitigated fair value gap, and modelling it as null rather than as
   * "some time far in the future" is what keeps the renderer from having to
   * guess whether a far-future timestamp was intentional.
   */
  endTime: number | null;
  /** How much stands behind it: a strong zone is fuller, a weak one is pale with a dashed edge. */
  weight?: 'strong' | 'medium' | 'weak';
}

/** A two-point segment — trendlines, and the swing structure they connect. */
export interface LineDrawing extends DrawingBase {
  kind: 'line';
  from: { time: number; price: number };
  to: { time: number; price: number };
  /** Continue past `to` to the right edge, the way a drawn trendline does. */
  extendRight?: boolean;
  dashed?: boolean;
}

/**
 * A horizontal ray at one price — support, resistance, pivots, CPR, POC.
 *
 * ── WHY THIS IS NOT JUST A `LineDrawing` WITH TWO EQUAL PRICES ─────────────
 *
 * Two reasons, and the second is the load-bearing one.
 *
 * It reads differently: a level's claim is "this price matters", so it is
 * drawn across everything to the right of the evidence that established it and
 * carries its value at the right edge where the price scale is. A trendline's
 * claim is a slope between two specific points.
 *
 * And it RESOLVES differently. `resolveLineSegment` returns null the moment an
 * endpoint cannot be placed, because clamping one end of a sloped line changes
 * its angle — and the angle is the whole claim. A horizontal ray has no angle
 * to corrupt: clamping its start to the left edge moves where the drawing
 * begins and changes nothing it asserts. So a level whose first touch has
 * scrolled out of the loaded series is still perfectly truthful, and must keep
 * being drawn rather than silently vanishing the moment a user pans right.
 * Expressing it as a line would inherit the strict rule and lose the level.
 */
export interface LevelDrawing extends DrawingBase {
  kind: 'level';
  price: number;
  /**
   * The time of the earliest evidence for this level — its first touch.
   * The ray is drawn from here to the right edge, so the drawing covers
   * exactly the span over which the claim has held and no more. Drawing it
   * across the whole pane would assert the level before anything established
   * it.
   */
  fromTime: number;
  dashed?: boolean;
}

/** Bars that prove something: the touches of a level, the swings of a line. */
export interface DotsDrawing extends DrawingBase {
  kind: 'dots';
  points: ReadonlyArray<{ time: number; price: number }>;
}

/** A ring around one candle, or a few beside each other. */
export interface RingDrawing extends DrawingBase {
  kind: 'ring';
  fromTime: number;
  toTime: number;
  top: number;
  bottom: number;
}

/** A few words tied to one price of one bar by a short dotted line. */
export interface NoteDrawing extends DrawingBase {
  kind: 'note';
  time: number;
  price: number;
  /** Which side of the price has room: over a high, under a low. */
  side: 'above' | 'below';
}

/** A moment: an upright line through the whole pane at one bar. */
export interface MarkDrawing extends DrawingBase {
  kind: 'mark';
  time: number;
}

/** A line through one value per bar that no indicator of the chart draws: VWAP from a chosen bar, the round of a cup. */
export interface CurveDrawing extends DrawingBase {
  kind: 'curve';
  points: ReadonlyArray<{ time: number; price: number }>;
}

/** Volume at each price, as bars that lie on their side from `fromTime` to the right. */
export interface ProfileDrawing extends DrawingBase {
  kind: 'profile';
  fromTime: number;
  rows: ReadonlyArray<{ low: number; high: number; /** Of the busiest row, 0 to 1. */ share: number; /** Part of the value area. */ inside: boolean }>;
}

export type ChartDrawing = ZoneDrawing | LineDrawing | LevelDrawing | DotsDrawing | RingDrawing | NoteDrawing | MarkDrawing | CurveDrawing | ProfileDrawing;

// ---------------------------------------------------------------------------
// Tag-scoped collection edits
// ---------------------------------------------------------------------------

/** Everything except the given tag. Backs `CHART_CLEAR_DRAWINGS`. */
export function clearDrawingsByTag(drawings: readonly ChartDrawing[], tag: DrawingTag): ChartDrawing[] {
  return drawings.filter((d) => d.tag !== tag);
}

export function drawingsWithTag(drawings: readonly ChartDrawing[], tag: DrawingTag): ChartDrawing[] {
  return drawings.filter((d) => d.tag === tag);
}

/**
 * Replace every drawing carrying `tag` with `next`, preserving all other tags
 * and their relative order.
 *
 * This is the only write a detector performs. It is a wholesale replace rather
 * than a merge because a detector's output is a complete statement about the
 * visible range — an FVG that was mitigated since the last run must *vanish*,
 * and a merge would leave it on the chart forever.
 */
export function replaceDrawingsByTag(
  drawings: readonly ChartDrawing[],
  tag: DrawingTag,
  next: readonly ChartDrawing[],
): ChartDrawing[] {
  if (next.some((d) => d.tag !== tag)) {
    throw new Error(`replaceDrawingsByTag: every replacement must carry tag "${tag}"`);
  }
  return [...clearDrawingsByTag(drawings, tag), ...next];
}

export function clearDrawingsBySource(drawings: readonly ChartDrawing[], source: string): ChartDrawing[] {
  return drawings.filter((d) => d.source !== source);
}

/**
 * Replace every drawing from one indicator instance, leaving every other
 * instance — and every tag — alone.
 *
 * Wholesale replace, and throws on a foreign source, for the same two reasons
 * as `replaceDrawingsByTag`: an indicator's output is a complete statement
 * about the bars it was given, so a level that no longer clusters must vanish
 * rather than linger; and writing under a source you do not own is how one
 * indicator silently erases another.
 */
export function replaceDrawingsBySource(
  drawings: readonly ChartDrawing[],
  source: string,
  next: readonly ChartDrawing[],
): ChartDrawing[] {
  if (next.some((d) => d.source !== source)) {
    throw new Error(`replaceDrawingsBySource: every replacement must carry source "${source}"`);
  }
  return [...clearDrawingsBySource(drawings, source), ...next];
}

/** Guarantee `top >= bottom` so the renderer never produces a negative height. */
export function normalizeZone(zone: ZoneDrawing): ZoneDrawing {
  if (zone.top >= zone.bottom) return zone;
  return { ...zone, top: zone.bottom, bottom: zone.top };
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/**
 * The chart's coordinate converters, injected so the geometry can be tested
 * without a canvas.
 *
 * Both converters return `null` for values the chart cannot place — a price
 * outside the visible scale, or a time that is not a bar in the loaded series.
 * That null is information, not an error, and each call site below decides
 * what it means rather than treating them all the same.
 */
export interface DrawingViewport {
  /** Media-space x for a bar time, or null if the time is not in the series. */
  timeToX(time: number): number | null;
  /** Media-space y for a price, or null if it is off the price scale. */
  priceToY(price: number): number | null;
  /** Pane width in media pixels — the right edge an open zone extends to. */
  paneWidth: number;
  /**
   * Pane height in media pixels. Used only by label layout, which has to
   * keep text inside the pane: a label is the one part of a drawing that
   * occupies space of its own rather than marking a price, so it is the one
   * part that can be pushed off the canvas by its own size.
   */
  paneHeight: number;
  /** Where the price pane begins, 0 when it starts at the top. */
  paneTop?: number;
}

export interface ResolvedRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Place a zone in pane coordinates, or null if it should not be painted.
 *
 * Three rules, each of which was a bug waiting to happen:
 *
 *  1. **A missing price is fatal, a missing time is not.** If either edge of
 *     the band cannot be placed the zone's height is unknown and drawing it
 *     would state a price level that is not the one detected. But a start time
 *     that has scrolled off the left of the loaded series is perfectly
 *     ordinary — the zone is simply clipped to the left edge.
 *  2. **An open zone runs to the right edge**, and so does one whose
 *     `endTime` is not a bar in the current series (a 15m zone shown on a 1D
 *     chart). Falling back to the edge keeps it visible and correct-looking;
 *     falling back to `x1` would collapse it to an invisible sliver and read
 *     as "detection found nothing".
 *  3. **Fully off-screen returns null** rather than being painted outside the
 *     clip, so the renderer's work stays proportional to what is visible.
 */
export function resolveZoneRect(zone: ZoneDrawing, view: DrawingViewport): ResolvedRect | null {
  const z = normalizeZone(zone);

  const y1 = view.priceToY(z.top);
  const y2 = view.priceToY(z.bottom);
  if (y1 === null || y2 === null) return null;

  const x1 = view.timeToX(z.startTime) ?? 0;
  const x2 = z.endTime === null ? view.paneWidth : view.timeToX(z.endTime) ?? view.paneWidth;

  if (x2 < x1) return null;
  if (x2 < 0 || x1 > view.paneWidth) return null;

  return { x1, y1, x2, y2 };
}

export interface ResolvedSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Place a line segment in pane coordinates, or null if it cannot be drawn.
 *
 * Stricter than a zone on purpose: a trendline's meaning is entirely in its
 * slope, so clamping an unplaceable endpoint to the pane edge would silently
 * change the angle of the line. Either both endpoints resolve or nothing is
 * drawn. `extendRight` is applied afterwards, along the slope the two real
 * points define — never as a guess.
 */
export function resolveLineSegment(line: LineDrawing, view: DrawingViewport): ResolvedSegment | null {
  const x1 = view.timeToX(line.from.time);
  const y1 = view.priceToY(line.from.price);
  const x2 = view.timeToX(line.to.time);
  const y2 = view.priceToY(line.to.price);
  if (x1 === null || y1 === null || x2 === null || y2 === null) return null;

  if (!line.extendRight || x2 <= x1) return { x1, y1, x2, y2 };

  // Extend along the real slope to the pane's right edge.
  const slope = (y2 - y1) / (x2 - x1);
  const xEnd = view.paneWidth;
  if (xEnd <= x2) return { x1, y1, x2, y2 };
  return { x1, y1, x2: xEnd, y2: y2 + slope * (xEnd - x2) };
}

/**
 * Place a horizontal level in pane coordinates, or null if it cannot be drawn.
 *
 * Between the two rules above: as strict as a zone about price (an off-scale
 * price has no truthful y, so there is nothing to draw), as forgiving as a zone
 * about time (see `LevelDrawing` — clamping the start of a horizontal ray costs
 * nothing, because a horizontal ray makes no claim about slope).
 *
 * Always terminates at the right edge. A level is a standing claim about a
 * price, not a finished observation, so it has no end time to resolve.
 */
export function resolveLevelRay(level: LevelDrawing, view: DrawingViewport): ResolvedSegment | null {
  const y = view.priceToY(level.price);
  if (y === null) return null;

  const x1 = view.timeToX(level.fromTime) ?? 0;
  if (x1 > view.paneWidth) return null;

  return { x1, y1: y, x2: view.paneWidth, y2: y };
}

/** A bar and its price as a pixel, or null when the chart cannot place one of them. */
export function resolvePoint(point: { time: number; price: number }, view: DrawingViewport): { x: number; y: number } | null {
  const x = view.timeToX(point.time);
  const y = view.priceToY(point.price);
  return x === null || y === null ? null : { x, y };
}

/** The dots, or the points of a curve, that the chart can place. One that is not on this series is left out: it has no bar to sit on. */
export function resolveDots(dots: DotsDrawing | CurveDrawing, view: DrawingViewport): Array<{ x: number; y: number }> {
  return dots.points.map((p) => resolvePoint(p, view)).filter((p): p is { x: number; y: number } => p !== null);
}

const RING_PAD_X = 12;
const RING_PAD_Y = 8;

/**
 * Place a ring, or null. As strict as a line: a ring says "these bars", so one
 * that cannot find both of its bars would circle the wrong ones.
 */
export function resolveRing(ring: RingDrawing, view: DrawingViewport): { cx: number; cy: number; rx: number; ry: number } | null {
  const a = resolvePoint({ time: ring.fromTime, price: ring.top }, view);
  const b = resolvePoint({ time: ring.toTime, price: ring.bottom }, view);
  if (!a || !b) return null;
  return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, rx: Math.abs(b.x - a.x) / 2 + RING_PAD_X, ry: Math.abs(b.y - a.y) / 2 + RING_PAD_Y };
}

/** The longest row of a profile takes this part of the pane. */
const PROFILE_WIDTH = 0.22;

/** Rows of a profile from the top price to the lowest, or null when its first bar is not on this chart. */
export function resolveProfile(profile: ProfileDrawing, view: DrawingViewport): Array<{ x: number; y: number; w: number; h: number; inside: boolean }> | null {
  const x = view.timeToX(profile.fromTime);
  if (x === null) return null;
  const left = Math.max(0, x);
  return [...profile.rows].reverse().flatMap((r) => {
    const y = view.priceToY(r.high), end = view.priceToY(r.low);
    return y === null || end === null ? [] : [{ x: left, y, w: r.share * view.paneWidth * PROFILE_WIDTH, h: end - y, inside: r.inside }];
  });
}

// ---------------------------------------------------------------------------
// Label layout
// ---------------------------------------------------------------------------

/**
 * Where a drawing's label goes, in media pixels, as a top-left box.
 *
 * ── WHY LAYOUT IS HERE AND NOT IN THE PAINTER ──────────────────────────────
 *
 * `label` has been on `DrawingBase` since the first version of this file and
 * has never been painted, so "mention that it is a support" was not something
 * the chart could express. Adding the text is three lines of canvas work; the
 * part that is easy to get wrong — and invisible when wrong, because a label
 * nudged ten pixels still looks deliberate — is deciding *where*. So the
 * deciding happens here, as pure functions over injected measurements, under
 * the same rule as the rest of the file.
 *
 * Text width cannot be computed without a font, and a font cannot be had
 * without a canvas. So it is passed in: the painter measures, this module
 * places. That keeps `measureText` on one side of the boundary and all the
 * arithmetic on the other, where it is asserted.
 */
export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedLabel {
  drawing: ChartDrawing;
  text: string;
  box: LabelBox;
  /**
   * Where to start drawing the glyphs, for `textAlign: 'left'` and
   * `textBaseline: 'middle'`.
   *
   * Returned rather than left to the painter so that the padding constants
   * never have to leave this module. A painter that re-derives the text
   * position from the box has its own copy of the padding, and the day one
   * of them changes the text drifts out of its own plate.
   */
  textOrigin: { x: number; y: number };
}

/** Breathing room inside the label's plate, and between it and its drawing. */
const LABEL_PAD_X = 5;
const LABEL_PAD_Y = 3;
const LABEL_GAP = 4;
/** A note keeps this far from its bar, so the wick stays visible. */
const NOTE_GAP = 14;

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Pull a label back inside the pane.
 *
 * ── WHAT CLAMPING IS AND IS NOT FOR ────────────────────────────────────────
 *
 * It rescues a label pushed out by its OWN SIZE — a level near the top of the
 * price scale wants to sit above itself and finds nothing there. It must never
 * be used to drag a label back from a drawing that is off-screen: that paints
 * a name at the pane edge for something nobody can see, and the reader has no
 * way to tell it apart from a label belonging to what IS on screen. Callers
 * check visibility before clamping, never after.
 */
function clampBox(box: LabelBox, view: DrawingViewport): LabelBox {
  // Math.max after Math.min, so a label wider than the pane lands at x = 0
  // rather than at a negative x. Being clipped on the right is recoverable by
  // widening the pane; being clipped on the left hides the start of the word.
  return {
    ...box,
    x: Math.max(0, Math.min(box.x, view.paneWidth - box.w)),
    y: Math.max(0, Math.min(box.y, view.paneHeight - box.h)),
  };
}

/**
 * The box a single drawing's label wants, before collisions are considered.
 *
 * Each kind is anchored to the part of itself a reader looks at:
 *
 *  · **zone** — top-left corner, label sitting just above the band. Anchored
 *    to `max(x1, 0)` so a zone clipped at the left edge keeps its label: the
 *    zone itself is still visible there, and a label that vanished with the
 *    start bar would make a visible drawing anonymous.
 *  · **line** — the far end, right-aligned so the text ends where the line
 *    does and reads as belonging to it. The far end rather than the near one
 *    because that is where the eye finishes travelling.
 *  · **level** — the right edge, beside the price scale, which is where every
 *    charting tool in the world puts a level's name.
 *  · **ring, note, dots** — over or under the bar they point at.
 *
 * Returns null when the drawing itself does not resolve, so a label can never
 * be painted for something that was not drawn.
 */
export function labelBoxFor(
  drawing: ChartDrawing,
  view: DrawingViewport,
  text: { width: number; height: number },
): LabelBox | null {
  const w = text.width + LABEL_PAD_X * 2;
  const h = text.height + LABEL_PAD_Y * 2;

  if (drawing.kind === 'zone') {
    const rect = resolveZoneRect(drawing, view);
    if (!rect) return null;
    return clampBox({ x: Math.max(rect.x1, 0), y: rect.y1 - LABEL_GAP - h, w, h }, view);
  }

  if (drawing.kind === 'level') {
    const seg = resolveLevelRay(drawing, view);
    if (!seg) return null;
    return clampBox({ x: seg.x2 - w, y: seg.y2 - LABEL_GAP - h, w, h }, view);
  }

  const inside = (x: number) => x >= 0 && x <= view.paneWidth;

  if (drawing.kind === 'ring') {
    const ring = resolveRing(drawing, view);
    if (!ring || !inside(ring.cx)) return null;
    // Under a ring at a low, over one at a high: away from the bars beside it.
    const y = drawing.direction === 'bullish' ? ring.cy + ring.ry + LABEL_GAP : ring.cy - ring.ry - LABEL_GAP - h;
    return clampBox({ x: ring.cx - w / 2, y, w, h }, view);
  }

  if (drawing.kind === 'mark') {
    const x = view.timeToX(drawing.time);
    if (x === null || !inside(x)) return null;
    return clampBox({ x: x + LABEL_GAP, y: (view.paneTop ?? 0) + LABEL_GAP, w, h }, view);
  }

  if (drawing.kind === 'profile') {
    const first = resolveProfile(drawing, view)?.[0];
    return first ? clampBox({ x: first.x, y: first.y - LABEL_GAP - h, w, h }, view) : null;
  }

  if (drawing.kind === 'curve') {
    // At its newest point in sight, under it: over it is mostly where the price is.
    const end = resolveDots(drawing, view).filter((p) => inside(p.x)).at(-1);
    return end ? clampBox({ x: end.x - w, y: end.y + LABEL_GAP, w, h }, view) : null;
  }

  if (drawing.kind === 'note' || drawing.kind === 'dots') {
    const last = drawing.kind === 'note' ? resolvePoint(drawing, view) : resolveDots(drawing, view).at(-1);
    if (!last || !inside(last.x)) return null;
    const below = drawing.kind === 'note' ? drawing.side === 'below' : drawing.direction === 'bullish';
    return clampBox({ x: last.x - w / 2, y: below ? last.y + NOTE_GAP : last.y - NOTE_GAP - h, w, h }, view);
  }

  const seg = resolveLineSegment(drawing, view);
  if (!seg) return null;

  // A line, unlike a zone, is not rejected for being off-screen: its
  // endpoints are real bars and `resolveLineSegment` places them faithfully
  // at negative or past-the-edge coordinates, which the canvas then clips.
  // That is right for the stroke and wrong for the label, because clamping
  // would park the name at the pane edge while the line it belongs to is
  // nowhere in sight. Caught by panning the dev harness until a trendline
  // left the view and its label stayed behind.
  if (Math.max(seg.x1, seg.x2) < 0 || Math.min(seg.x1, seg.x2) > view.paneWidth) return null;

  // Right-align on whichever end is further right; a line drawn right-to-left
  // would otherwise put its label behind its own start. The end is pulled into
  // the pane first, so a line running off the right edge is still named at the
  // point where it leaves.
  const right = seg.x2 >= seg.x1 ? { x: seg.x2, y: seg.y2 } : { x: seg.x1, y: seg.y1 };
  const x = Math.min(right.x, view.paneWidth);
  return clampBox({ x: x - w, y: right.y - LABEL_GAP - h, w, h }, view);
}

/**
 * A note may step further out when its place is taken: its dotted line still ties it to its bar.
 * So may the name of a moment, along its own upright line.
 */
function stepOut(box: LabelBox, side: NoteDrawing['side'], placed: readonly PlacedLabel[], view: DrawingViewport): LabelBox {
  const step = (side === 'below' ? 1 : -1) * (box.h + 2);
  for (let i = 0, at = box; i < 4; i++, at = { ...at, y: at.y + step }) {
    if (at.y < 0 || at.y + at.h > view.paneHeight) break;
    if (!placed.some((p) => overlaps(p.box, at))) return at;
  }
  return box;
}

/**
 * Place every label that has one, dropping any that would overlap a label
 * already placed.
 *
 * ── DROPPING, NOT NUDGING ──────────────────────────────────────────────────
 *
 * The tempting alternative is to push a colliding label down until it fits.
 * That moves a label away from the thing it names, and on a chart where three
 * zones stack within forty pixels it ends with labels sitting beside drawings
 * they do not describe — which is worse than silence, because it is confidently
 * wrong. A dropped label costs the reader a name they can still get by
 * hovering; a misplaced one tells them the wrong price is support.
 *
 * Priority is input order. Callers put the drawings they most want named first;
 * detectors emit oldest-first, so on a crowded chart the older structure keeps
 * its name and the newest loses it. That is a real trade-off and it is the
 * caller's to make by ordering the array, not this function's to guess. Where the
 * order is that of a story, `nameFirst` says which names come before it.
 */
export function layoutDrawingLabels(
  drawings: readonly ChartDrawing[],
  view: DrawingViewport,
  measure: (text: string) => { width: number; height: number },
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];

  for (const drawing of [...drawings.filter((d) => d.nameFirst), ...drawings.filter((d) => !d.nameFirst)]) {
    const text = drawing.label?.trim();
    if (!text) continue;

    const wanted = labelBoxFor(drawing, view, measure(text));
    if (!wanted) continue;
    const box = drawing.kind === 'note' ? stepOut(wanted, drawing.side, placed, view) : drawing.kind === 'mark' ? stepOut(wanted, 'below', placed, view) : wanted;
    if (placed.some((p) => overlaps(p.box, box))) continue;

    placed.push({
      drawing,
      text,
      box,
      textOrigin: { x: box.x + LABEL_PAD_X, y: box.y + box.h / 2 },
    });
  }

  return placed;
}
