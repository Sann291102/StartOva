/**
 * Market stage geometry: pure functions from a size and two counts to
 * rectangles and scales, so it can be tested without a canvas.
 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'card' | 'tile';
}

export interface StageLayout {
  w: number;
  h: number;
  /** The fan: previous close at `x0`, newest closed candle at `x1`, live tip at `tipX`. */
  fan: { x0: number; x1: number; tipX: number; top: number; bottom: number; zeroY: number };
  rail: { x: number; w: number };
  hist: { x: number; y: number; w: number; h: number };
  /** The line between green and red across the panels; null when a filter leaves one side only. */
  midY: number | null;
  panelsX: number;
  /** Slots in rank order: three cards first, then tiles, widest column first. */
  slots: { bull: Box[]; bear: Box[] };
}

export const CARDS_PER_SIDE = 3;
/** Below this height three cards could not show their setup state and day range, so there are two. */
const THREE_CARDS_FROM = 330;
/** Which sides the panels show: both, or all of the height for the only one a filter left. */
export type StageSplit = 'both' | 'bull' | 'bear';
const PAD = 10;
const GAP = 5;
/** Between columns, wide enough to see a connector pass behind the tiles. */
export const COL_GAP = 12;

/** Tiles per column, nearest the cards first, by available height. */
function columns(sideHeight: number, width: number): number[] {
  // Two wider columns on a laptop, so a symbol and its move both fit.
  if (width < 1800) return sideHeight >= 260 ? [4, 5] : [3, 4];
  if (sideHeight >= 380) return [4, 5, 7];
  if (sideHeight >= 260) return [3, 4, 5];
  return [2, 3, 4];
}

export function stageLayout(w: number, h: number, bull: number, bear: number, split: StageSplit = 'both'): StageLayout {
  const top = 98;
  const bottom = h - 24;
  const total = Math.max(1, bull + bear);
  // The split follows the market in 2% steps, so one stock crossing zero does not
  // move the whole picture, and neither side is ever squeezed out.
  const share = Math.min(0.75, Math.max(0.25, Math.round((bull / total) * 50) / 50));
  const zeroY = top + (bottom - top) * share;
  const x0 = 44;
  const tipX = Math.round(w * 0.335);
  const x1 = tipX - 26;
  const railX = tipX + Math.round(w * 0.022);
  const panelsX = Math.round(w * 0.435);
  const cardsX = Math.round(w * 0.655);
  const midY = split === 'both' ? h / 2 : null;

  const side = (y0: number, y1: number): Box[] => {
    const height = y1 - y0;
    const out: Box[] = [];
    const cards = split !== 'both' ? CARDS_PER_SIDE + 1 : height < THREE_CARDS_FROM ? CARDS_PER_SIDE - 1 : CARDS_PER_SIDE;
    const ch = (height - GAP * (cards - 1)) / cards;
    for (let i = 0; i < cards; i++) out.push({ x: cardsX, y: y0 + i * (ch + GAP), w: w - PAD - cardsX, h: ch, kind: 'card' });
    const cols = columns(height, w);
    const cw = (cardsX - panelsX - COL_GAP * cols.length) / cols.length;
    cols.forEach((n, j) => {
      const x = cardsX - (j + 1) * (cw + COL_GAP);
      const th = (height - GAP * (n - 1)) / n;
      for (let i = 0; i < n; i++) out.push({ x, y: y0 + i * (th + GAP), w: cw, h: th, kind: 'tile' });
    });
    return out;
  };

  return {
    w,
    h,
    fan: { x0, x1, tipX, top, bottom, zeroY },
    rail: { x: railX, w: 6 },
    hist: { x: x0, y: 30, w: tipX - x0 - 120, h: 54 },
    midY,
    panelsX,
    slots:
      midY === null
        ? { bull: split === 'bull' ? side(PAD, h - PAD) : [], bear: split === 'bear' ? side(PAD, h - PAD) : [] }
        : { bull: side(PAD, midY - 6), bear: side(midY + 6, h - PAD) },
  };
}

/**
 * Percent to y. Each side has its own reach and a gentle power curve, so the
 * crowd near zero stays readable beside one large mover. The axis prints real
 * percentages at their curved positions, so nothing is hidden by the curve.
 */
export const CURVE = 0.7;
export function yScale(layout: StageLayout, maxUp: number, maxDown: number): (pct: number) => number {
  const { top, bottom, zeroY } = layout.fan;
  const up = Math.max(0.25, maxUp);
  const down = Math.max(0.25, maxDown);
  return (pct) =>
    pct >= 0
      ? zeroY - Math.pow(Math.min(1, pct / up), CURVE) * (zeroY - top)
      : zeroY + Math.pow(Math.min(1, -pct / down), CURVE) * (bottom - zeroY);
}

/** Axis values for one side: at most five, on round steps, inside `max`. */
export function ticks(max: number): number[] {
  const step = [0.25, 0.5, 1, 2, 5, 10, 20].find((s) => max / s <= 5) ?? 50;
  const out: number[] = [];
  for (let v = step; v <= max + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/** Evenly spaced y for rank `i` of `n` between two edges. */
export function railY(from: number, to: number, i: number, n: number): number {
  return from + ((to - from) * (i + 0.5)) / Math.max(1, n);
}

/** Keeps a rank window inside its list. */
export function clampOffset(offset: number, count: number, slots: number): number {
  return Math.max(0, Math.min(Math.max(0, count - slots), Math.round(offset)));
}
