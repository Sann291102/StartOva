import { describe, expect, it } from 'vitest';
import {
  clearDrawingsByTag,
  drawingsWithTag,
  labelBoxFor,
  layoutDrawingLabels,
  normalizeZone,
  replaceDrawingsByTag,
  resolveLevelRay,
  resolveLineSegment,
  resolveZoneRect,
  type ChartDrawing,
  type DrawingViewport,
  type LevelDrawing,
  type LineDrawing,
  type ZoneDrawing,
} from './drawings';

/**
 * The geometry is asserted rather than eyeballed because every failure mode
 * here produces a *plausible* picture. A zone clamped to the wrong edge, a
 * trendline whose extension quietly changed slope, an off-screen rectangle
 * painted at x=0 — all of them render as a confident annotation stating a
 * price level that was never detected. On a chart a trader reads before
 * risking money, "looks about right" is not a check.
 */

const PANE_WIDTH = 1000;
const PANE_HEIGHT = 400;

/** A viewport with 1 bar = 10px starting at t=100, and price 100 at y=0
 *  falling 1px per unit (so higher price = smaller y, as on a real chart). */
function view(overrides: Partial<DrawingViewport> = {}): DrawingViewport {
  return {
    timeToX: (t) => (t >= 100 && t <= 200 ? (t - 100) * 10 : null),
    priceToY: (p) => (p >= 0 && p <= 100 ? 100 - p : null),
    paneWidth: PANE_WIDTH,
    paneHeight: PANE_HEIGHT,
    ...overrides,
  };
}

function zone(over: Partial<ZoneDrawing> = {}): ZoneDrawing {
  return {
    kind: 'zone',
    id: 'z1',
    tag: 'fvg',
    direction: 'bullish',
    top: 60,
    bottom: 40,
    startTime: 110,
    endTime: 150,
    ...over,
  };
}

function level(over: Partial<LevelDrawing> = {}): LevelDrawing {
  return {
    kind: 'level',
    id: 'v1',
    tag: 'user',
    direction: 'bearish',
    price: 70,
    fromTime: 120,
    ...over,
  };
}

function line(over: Partial<LineDrawing> = {}): LineDrawing {
  return {
    kind: 'line',
    id: 'l1',
    tag: 'trendline',
    direction: 'neutral',
    from: { time: 110, price: 40 },
    to: { time: 130, price: 60 },
    ...over,
  };
}

describe('tag-scoped edits', () => {
  const mixed: ChartDrawing[] = [zone({ id: 'a', tag: 'fvg' }), line({ id: 'b', tag: 'trendline' }), zone({ id: 'c', tag: 'fvg' })];

  it('clears only the named tag', () => {
    expect(clearDrawingsByTag(mixed, 'fvg').map((d) => d.id)).toEqual(['b']);
  });

  it('selects only the named tag', () => {
    expect(drawingsWithTag(mixed, 'fvg').map((d) => d.id)).toEqual(['a', 'c']);
  });

  it('replaces a tag wholesale, leaving a hand-drawn trendline untouched', () => {
    const next = replaceDrawingsByTag(mixed, 'fvg', [zone({ id: 'd', tag: 'fvg' })]);
    expect(next.map((d) => d.id)).toEqual(['b', 'd']);
  });

  it('drops a zone that was mitigated since the last detection run', () => {
    // The reason replace is not a merge: 'a' and 'c' must be able to vanish.
    expect(replaceDrawingsByTag(mixed, 'fvg', [])).toHaveLength(1);
  });

  it('refuses replacements carrying a foreign tag', () => {
    expect(() => replaceDrawingsByTag(mixed, 'fvg', [zone({ tag: 'user' })])).toThrow(/must carry tag/);
  });
});

describe('normalizeZone', () => {
  it('swaps inverted bounds so height is never negative', () => {
    const n = normalizeZone(zone({ top: 40, bottom: 60 }));
    expect(n.top).toBe(60);
    expect(n.bottom).toBe(40);
  });

  it('leaves a well-formed zone identical', () => {
    const z = zone();
    expect(normalizeZone(z)).toBe(z);
  });
});

describe('resolveZoneRect', () => {
  it('places a fully visible zone', () => {
    expect(resolveZoneRect(zone(), view())).toEqual({ x1: 100, y1: 40, x2: 500, y2: 60 });
  });

  it('extends an open zone (endTime null) to the right edge', () => {
    const r = resolveZoneRect(zone({ endTime: null }), view());
    expect(r?.x2).toBe(PANE_WIDTH);
  });

  it('extends to the right edge when endTime is not a bar in this series', () => {
    // A 15m zone shown on a 1D chart. Collapsing it to a sliver would read as
    // "detection found nothing" rather than "this bound is off this series".
    const r = resolveZoneRect(zone({ endTime: 9_999 }), view());
    expect(r?.x2).toBe(PANE_WIDTH);
  });

  it('clips to the left edge when the start has scrolled out of the series', () => {
    const r = resolveZoneRect(zone({ startTime: 1 }), view());
    expect(r?.x1).toBe(0);
  });

  it('refuses to draw when a price bound is off the scale', () => {
    // Fatal, unlike a missing time: the band would state a level nobody found.
    expect(resolveZoneRect(zone({ top: 500 }), view())).toBeNull();
    expect(resolveZoneRect(zone({ bottom: -5 }), view())).toBeNull();
  });

  it('skips a zone entirely to the left of the pane', () => {
    const shifted = view({ timeToX: (t) => (t - 100) * 10 - 600 });
    expect(resolveZoneRect(zone(), shifted)).toBeNull();
  });

  it('skips a zone entirely to the right of the pane', () => {
    const shifted = view({ timeToX: (t) => (t - 100) * 10 + 1200 });
    expect(resolveZoneRect(zone(), shifted)).toBeNull();
  });

  it('normalizes inverted bounds before placing them', () => {
    expect(resolveZoneRect(zone({ top: 40, bottom: 60 }), view())).toEqual(
      resolveZoneRect(zone({ top: 60, bottom: 40 }), view()),
    );
  });
});

describe('resolveLineSegment', () => {
  it('places a two-point segment', () => {
    expect(resolveLineSegment(line(), view())).toEqual({ x1: 100, y1: 60, x2: 300, y2: 40 });
  });

  it('refuses to draw when either endpoint is unplaceable', () => {
    // Stricter than a zone on purpose — clamping an endpoint would change the
    // slope, and a trendline's whole claim is its slope.
    expect(resolveLineSegment(line({ from: { time: 1, price: 40 } }), view())).toBeNull();
    expect(resolveLineSegment(line({ to: { time: 130, price: 900 } }), view())).toBeNull();
  });

  it('extends right along the real slope, not toward a guessed price', () => {
    // Slope is -0.1 y per x (price rising). From x=300,y=40 to x=1000 that is
    // 700 * -0.1 = -70, so y=-30. The extension must follow the measured line.
    const r = resolveLineSegment(line({ extendRight: true }), view());
    expect(r).toEqual({ x1: 100, y1: 60, x2: 1000, y2: -30 });
  });

  it('does not extend a segment that already reaches past the right edge', () => {
    const wide = view({ timeToX: (t) => (t - 100) * 60 });
    const r = resolveLineSegment(line({ extendRight: true }), wide);
    expect(r?.x2).toBe(1800);
  });
});

describe('resolveLevelRay', () => {
  it('runs from its first evidence to the right edge', () => {
    const r = resolveLevelRay(level({ price: 70, fromTime: 120 }), view());
    expect(r).toEqual({ x1: 200, y1: 30, x2: PANE_WIDTH, y2: 30 });
  });

  it('is perfectly horizontal', () => {
    const r = resolveLevelRay(level(), view());
    expect(r?.y1).toBe(r?.y2);
  });

  /**
   * The difference from `resolveLineSegment` that justifies `LevelDrawing`
   * existing at all. A trendline with an unplaceable endpoint is dropped
   * because clamping would change its slope; a level has no slope to change,
   * so clamping its start costs nothing and dropping it would lose a claim
   * that is still entirely true.
   */
  it('clips to the left edge when its first touch has scrolled out of range', () => {
    const r = resolveLevelRay(level({ fromTime: 50 }), view());
    expect(r).toEqual({ x1: 0, y1: 30, x2: PANE_WIDTH, y2: 30 });
  });

  it('is dropped when its price is off the scale, never clamped to one', () => {
    expect(resolveLevelRay(level({ price: 500 }), view())).toBeNull();
    expect(resolveLevelRay(level({ price: -10 }), view())).toBeNull();
  });

  it('is dropped when it starts past the right edge', () => {
    const narrow = view({ timeToX: () => PANE_WIDTH + 1 });
    expect(resolveLevelRay(level(), narrow)).toBeNull();
  });
});

describe('label layout', () => {
  /** 6px per character, 12px tall — close enough to a real font to test with. */
  const measure = (text: string) => ({ width: text.length * 6, height: 12 });

  it('puts a zone label above its top-left corner', () => {
    const box = labelBoxFor(zone({ startTime: 110, top: 60 }), view(), measure('FVG'));
    // Zone starts at x=100, its top price 60 sits at y=40.
    expect(box?.x).toBe(100);
    expect(box && box.y + box.h).toBeLessThanOrEqual(40);
  });

  it('keeps the label of a zone clipped at the left edge', () => {
    // startTime is before the loaded range, so the zone itself clips to x=0.
    const box = labelBoxFor(zone({ startTime: 50 }), view(), measure('FVG'));
    expect(box?.x).toBe(0);
  });

  it('right-aligns a level label at the price scale', () => {
    const box = labelBoxFor(level({ price: 70 }), view(), measure('Resistance'));
    expect(box && box.x + box.w).toBe(PANE_WIDTH);
  });

  it('puts a line label at the far end, whichever end that is', () => {
    const forward = labelBoxFor(line({ from: { time: 110, price: 40 }, to: { time: 130, price: 60 } }), view(), measure('leg'));
    const backward = labelBoxFor(line({ from: { time: 130, price: 60 }, to: { time: 110, price: 40 } }), view(), measure('leg'));
    expect(forward && forward.x + forward.w).toBe(300);
    expect(backward && backward.x + backward.w).toBe(300);
  });

  /**
   * Found by panning the dev harness, not by reading the code: the trendline
   * scrolled out of view and its label stayed pinned to the left edge, naming
   * something that was not on the chart. Clamping is for a label pushed out by
   * its own size, never for relocating one whose drawing has left.
   */
  it('drops the label of a line that has scrolled entirely out of view', () => {
    const offLeft = view({ timeToX: (t) => (t - 100) * 10 - 2000 });
    expect(labelBoxFor(line({ label: 'leg' }), offLeft, measure('leg'))).toBeNull();

    const offRight = view({ timeToX: (t) => (t - 100) * 10 + 5000 });
    expect(labelBoxFor(line({ label: 'leg' }), offRight, measure('leg'))).toBeNull();
  });

  it('still names a line that crosses the pane but ends beyond it', () => {
    // From far left to far right: the stroke is visible across the whole pane,
    // so the label belongs at the edge where the line leaves.
    const crossing = view({ timeToX: (t) => (t === 110 ? -400 : 1400) });
    const box = labelBoxFor(line({ label: 'leg' }), crossing, measure('leg'));
    expect(box && box.x + box.w).toBe(PANE_WIDTH);
  });
  it('never places a label outside the pane', () => {
    // A level at the very top of the scale wants to sit above itself, which is
    // off-canvas; it has to come back inside rather than paint into nothing.
    const box = labelBoxFor(level({ price: 100 }), view(), measure('Resistance'));
    expect(box?.y).toBe(0);
    expect(box && box.x + box.w).toBeLessThanOrEqual(PANE_WIDTH);
  });

  it('reports a text origin inside its own plate', () => {
    const [placed] = layoutDrawingLabels([level({ label: 'Resistance' })], view(), measure);
    expect(placed.textOrigin.x).toBeGreaterThan(placed.box.x);
    expect(placed.textOrigin.y).toBeGreaterThan(placed.box.y);
    expect(placed.textOrigin.y).toBeLessThan(placed.box.y + placed.box.h);
  });

  it('ignores drawings with no label, and labels that are only whitespace', () => {
    const out = layoutDrawingLabels([zone(), level({ label: '   ' })], view(), measure);
    expect(out).toEqual([]);
  });

  it('never labels a drawing that was not drawn', () => {
    // Off-scale price: the level itself resolves to null, so its label must go
    // with it rather than naming a line nobody can see.
    const out = layoutDrawingLabels([level({ price: 500, label: 'Resistance' })], view(), measure);
    expect(out).toEqual([]);
  });

  it('drops the later of two labels that would overlap, and keeps the first', () => {
    const a = level({ id: 'a', price: 70, label: 'First' });
    const b = level({ id: 'b', price: 70.5, label: 'Second' });
    const out = layoutDrawingLabels([a, b], view(), measure);
    expect(out.map((p) => p.drawing.id)).toEqual(['a']);
  });

  it('keeps both labels when they are far enough apart', () => {
    const a = level({ id: 'a', price: 70, label: 'First' });
    const b = level({ id: 'b', price: 20, label: 'Second' });
    const out = layoutDrawingLabels([a, b], view(), measure);
    expect(out.map((p) => p.drawing.id)).toEqual(['a', 'b']);
  });

  it('gives priority by input order, not by price', () => {
    const a = level({ id: 'a', price: 70, label: 'First' });
    const b = level({ id: 'b', price: 70.5, label: 'Second' });
    expect(layoutDrawingLabels([b, a], view(), measure).map((p) => p.drawing.id)).toEqual(['b']);
  });
});
