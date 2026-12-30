/**
 * The moving pictures ("In motion"): the answer of `GET /workstation/motion` and the plain
 * arithmetic that turns it into places on a picture. No drawing and no clock here.
 *
 * Every mark is a closed candle of the exchange. A picture may glide between two real values;
 * the number beside it is always a real one. Nothing here says what will happen next.
 */

/** [slot, side, volume]: closed above (1), below (-1) or back inside (0); the volume is against the average candle of the day before it. */
export type Exit = [number, 1 | -1 | 0, number | null];
export interface Range { high: number; low: number; exits: Exit[] }
export type OpeningRange = Range | { missing: number } | { forming: true; high: number; low: number };
export type OpeningKey = 'm30' | 'm15';
export const OPENING_CANDLES: Record<OpeningKey, number> = { m30: 6, m15: 3 };

export type MotionReason = 'scan_off' | 'not_scanned' | 'candles_unreachable' | 'no_candles' | 'older_session' | 'unreadable';

export interface MotionStock {
  symbol: string;
  name: string;
  sector: string | null;
  previousClose: number;
  closes: (number | null)[];
  behind: boolean;
  opening: Record<OpeningKey, OpeningRange>;
  before: (Range & { day: string }) | { unavailable: 'no_day' | 'adjusted' };
}
export interface MoneySector { name: string; of: number; crore: number; parts: number[]; changePct: number; stocks: { symbol: string; crore: number; changePct: number }[] }
export interface BusyStock { symbol: string; name: string; sector: string | null; ratio: number; movePct: number; hour: [number, number, number, number | null][] }

export interface MotionOk {
  status: 'ok';
  session: string;
  sessionLive: boolean;
  marketOpen: boolean;
  stale: boolean;
  slots: number;
  /** The newest candle nearly every stock has; null before the first one. */
  asOf: number | null;
  scan: { enabled: boolean; paused: boolean; lastScanAt: string | null };
  stocks: MotionStock[];
  left: { symbol: string; reason: MotionReason }[];
  money: { crore: number; sectors: MoneySector[] };
  tide: { counts: [number, number, number][]; nifty: (number | null)[] | null };
  busy: { sessions: number | null; stocks: BusyStock[] };
}
export type MotionResponse = MotionOk | { status: 'unavailable' | 'disabled'; reason: string };

export interface CalmStock { symbol: string; name: string; sector: string | null; dayPct: number; close: number }
export type CalmResponse =
  | { status: 'ok'; enabled: boolean; days: number; day: string | null; stocks: CalmStock[]; short: { symbol: string; days: number }[] }
  | { status: 'disabled'; reason: string };

// -------------------------------------------------------------------- time

/** A session has 75 five-minute candles. A moment is a number of closed ones: 0 is 09:15, 75 is 15:30. */
export const CANDLES = 75;
export function clockOf(closed: number): string {
  const m = 9 * 60 + 15 + closed * 5;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// ------------------------------------------------------------------ ranges

export type Group = 'up' | 'down' | 'back' | 'in';
export const GROUPS: readonly Group[] = ['up', 'down', 'back', 'in'];

/** Where a stock stands after `closed` candles: the last change of side by then decides. */
export function groupAt(exits: readonly Exit[], closed: number): Group {
  let side: Exit | null = null;
  for (const e of exits) { if (e[0] >= closed) break; side = e; }
  return side === null ? 'in' : side[1] === 1 ? 'up' : side[1] === -1 ? 'down' : 'back';
}

/** The change of side a stock stands on after `closed` candles. */
export function lastExit(exits: readonly Exit[], closed: number): Exit | null {
  let at: Exit | null = null;
  for (const e of exits) { if (e[0] >= closed) break; at = e; }
  return at;
}

/** A price in the measure of its range: 0 is its low, 1 its high, 2 one whole range above. */
export const inRange = (price: number, r: { high: number; low: number }) => (r.high > r.low ? (price - r.low) / (r.high - r.low) : price > r.high ? 1.5 : price < r.low ? -0.5 : 0.5);

const EDGE = { low: 0.32, high: 0.68 };
/** From that measure to a height of the picture, 0 to 1: the range is its middle, what is further away is pressed together. */
export function heightOf(u: number): number {
  if (u > 1) return EDGE.high + (1 - EDGE.high) * (1 - Math.exp(-(u - 1) / 1.1));
  if (u < 0) return EDGE.low * Math.exp(u / 1.1);
  return EDGE.low + (EDGE.high - EDGE.low) * u;
}

/** One stock of the opening picture: its range, and where it stood after every candle (null where one is missing). */
export interface Lane {
  symbol: string;
  name: string;
  sector: string;
  high: number;
  low: number;
  forming: boolean;
  exits: readonly Exit[];
  u: (number | null)[];
  behind: boolean;
}

/** While the range is being measured a stock stands in the range so far, which has no edge to cross yet. */
export function lanesOf(stocks: readonly MotionStock[], key: OpeningKey): { lanes: Lane[]; missing: { symbol: string; at: string }[] } {
  const lanes: Lane[] = [];
  const missing: { symbol: string; at: string }[] = [];
  for (const s of stocks) {
    const o = s.opening[key];
    if ('missing' in o) { missing.push({ symbol: s.symbol, at: clockOf(o.missing) }); continue; }
    const u = s.closes.map((c) => (c === null ? null : inRange(c, o)));
    lanes.push({ symbol: s.symbol, name: s.name, sector: s.sector ?? OTHER, high: o.high, low: o.low, forming: 'forming' in o, exits: 'forming' in o ? [] : o.exits, u, behind: s.behind });
  }
  return { lanes, missing };
}

/** The last known value at or before a moment; null before the first. */
export function known<T>(values: readonly (T | null)[], closed: number): T | null {
  for (let i = Math.min(closed, values.length) - 1; i >= 0; i--) if (values[i] !== null) return values[i]!;
  return null;
}

export const OTHER = 'Other';
/** Lanes side by side, by sector: the largest sectors first, small ones and unknown ones together at the end. */
export function sectorsOf(lanes: readonly Lane[], least = 5): { name: string; lanes: Lane[] }[] {
  const by = new Map<string, Lane[]>();
  for (const l of lanes) by.set(l.sector, [...(by.get(l.sector) ?? []), l]);
  const rest = by.get(OTHER) ?? [];
  by.delete(OTHER);
  const named = Array.from(by, ([name, of]) => ({ name, lanes: of })).sort((a, b) => b.lanes.length - a.lanes.length || (a.name < b.name ? -1 : 1));
  while (named.length && named[named.length - 1]!.lanes.length < least) rest.push(...named.pop()!.lanes);
  for (const g of named) g.lanes.sort((a, b) => (a.symbol < b.symbol ? -1 : 1));
  if (rest.length) named.push({ name: OTHER, lanes: rest.sort((a, b) => (a.symbol < b.symbol ? -1 : 1)) });
  return named;
}

/** The newest changes of side first, of the stocks that `of` keeps. */
export function eventsAt<T extends { symbol: string; exits: readonly Exit[] }>(stocks: readonly T[], closed: number, most: number, of: (s: T) => boolean = () => true): { stock: T; exit: Exit }[] {
  return stocks.filter(of).flatMap((stock) => stock.exits.filter((e) => e[0] < closed).map((exit) => ({ stock, exit })))
    .sort((a, b) => b.exit[0] - a.exit[0] || (a.stock.symbol < b.stock.symbol ? -1 : 1)).slice(0, most);
}

export function countGroups(stocks: readonly { exits: readonly Exit[] }[], closed: number): Record<Group, number> {
  const n: Record<Group, number> = { up: 0, down: 0, back: 0, in: 0 };
  for (const s of stocks) n[groupAt(s.exits, closed)] += 1;
  return n;
}

const REASONS: Record<MotionReason, string> = {
  scan_off: 'the structure scan is switched off',
  not_scanned: 'not read yet today',
  candles_unreachable: 'the price feed did not answer',
  no_candles: 'no candles from the price feed',
  older_session: 'not read yet today',
  unreadable: 'the stored candles could not be read',
};
/** Who is not in the picture, and why, in one sentence; null when everybody is. */
export function leftOut(left: MotionOk['left']): string | null {
  if (left.length === 0) return null;
  const by = new Map<string, string[]>();
  for (const l of left) { const why = REASONS[l.reason]; by.set(why, [...(by.get(why) ?? []), l.symbol]); }
  const names = (list: string[]) => (list.length <= 4 ? list.join(', ') : `${list.length} stocks`);
  return `Left out: ${Array.from(by, ([why, list]) => `${names(list)}, ${why}`).join('; ')}.`;
}

// ------------------------------------------------------------------- money

/** Rupees in crore, whole from ten on. */
export const crore = (n: number) => `₹${n >= 10 ? Math.round(n).toLocaleString('en-IN') : n.toFixed(1)} Cr`;

export interface Stream { name: string; index: number; path: string; middle: [number, number][]; end: number; label: number; height: number }

/**
 * The streams of money: one under the other, as wide as the rupees of each 15 minutes, around
 * one middle line. The largest are in the middle of the picture. The newest 15 minutes may still
 * be running: their width is what traded so far, drawn as such.
 */
export function streamsOf(sectors: readonly MoneySector[], box: { w: number; h: number }, parts: number, labelGap: number): Stream[] {
  const n = Math.max(0, ...sectors.map((s) => s.parts.length));
  if (n === 0) return [];
  const order = sectors.map((s, index) => ({ s, index })).filter((x) => x.s.crore > 0).sort((a, b) => b.s.crore - a.s.crore);
  const placed: typeof order = [];
  order.forEach((x, i) => (i % 2 ? placed.push(x) : placed.unshift(x)));
  const totals = Array.from({ length: n }, (_, k) => placed.reduce((t, x) => t + (x.s.parts[k] ?? 0), 0));
  const scale = box.h / Math.max(...totals, 1e-9);
  const x = (k: number) => (parts > 1 ? (k * box.w) / (parts - 1) : 0);
  const top = totals.map((t) => box.h / 2 - (t * scale) / 2);
  const streams = placed.map(({ s, index }): Stream => {
    const up = top.map((y, k): [number, number] => [x(k), y]);
    s.parts.forEach((v, k) => { top[k]! += v * scale; });
    const low = top.map((y, k): [number, number] => [x(k), y]);
    const last = n - 1;
    return { name: s.name, index, path: `${smooth(up, 'M')}${smooth([...low].reverse(), 'L')}z`, middle: up.map(([px, y], k) => [px, (y + low[k]![1]) / 2]), end: (up[last]![1] + low[last]![1]) / 2, label: 0, height: low[last]![1] - up[last]![1] };
  });
  const at = spread(streams.map((s) => s.end), labelGap);
  return streams.map((s, i) => ({ ...s, label: at[i]! }));
}

function smooth(points: readonly [number, number][], first: 'M' | 'L'): string {
  return points.map(([x, y], i) => {
    if (i === 0) return `${first}${x.toFixed(1)} ${y.toFixed(1)}`;
    const [a, b] = points[i - 1]!;
    const m = ((a + x) / 2).toFixed(1);
    return `C${m} ${b.toFixed(1)} ${m} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join('');
}

/** Labels at least `gap` apart, each as near to its own place as that allows. */
export function spread(places: readonly number[], gap: number): number[] {
  const out = [...places];
  for (let round = 0; round < 80; round++) for (let i = 1; i < out.length; i++) {
    const short = gap - (out[i]! - out[i - 1]!);
    if (short > 0) { out[i - 1]! -= short / 2; out[i]! += short / 2; }
  }
  return out;
}

/** Money is known in parts of 15 minutes: the last moment before `closed` at which a part was whole. */
export const wholeParts = (closed: number) => Math.floor(closed / 3);
/** Rupees of the whole parts up to a moment. A part that was still running then is not counted. */
export const moneyUntil = (parts: readonly number[], closed: number) => parts.slice(0, wholeParts(closed)).reduce((a, b) => a + b, 0);

// -------------------------------------------------------------------- dial

/** Many stocks open outside the range of the day before, so the first candle has a wide place of its own on the dial. */
export const OPEN_ARC = 50;
/** The dial of the breakout clock: the day runs from lower left over the top to lower right. */
export const angleOf = (closed: number) => (closed <= 1 ? -165 + OPEN_ARC * closed : -165 + OPEN_ARC + ((330 - OPEN_ARC) * (closed - 1)) / (CANDLES - 1));
export function polar(r: number, angle: number): [number, number] {
  const a = (angle * Math.PI) / 180;
  return [r * Math.sin(a), -r * Math.cos(a)];
}

// -------------------------------------------------------------------- tide

/** Share of the stocks above yesterday's close, 0 to 100; null when none had that candle. */
export const shareUp = (c: readonly [number, number, number] | undefined) => (c && c[0] + c[1] + c[2] > 0 ? (c[0] / (c[0] + c[1] + c[2])) * 100 : null);

// -------------------------------------------------------------------- calm

/** Three parts of the list, from calm to restless, each a third of the stocks. */
export function thirds(stocks: readonly CalmStock[]): [CalmStock[], CalmStock[], CalmStock[]] {
  const all = [...stocks].sort((a, b) => a.dayPct - b.dayPct || (a.symbol < b.symbol ? -1 : 1));
  const [one, two] = [Math.round(all.length / 3), Math.round((all.length * 2) / 3)];
  return [all.slice(0, one), all.slice(one, two), all.slice(two)];
}
/** `most` of a list, evenly from its first to its last. */
export function sample<T>(list: readonly T[], most: number): T[] {
  if (list.length <= most) return [...list];
  return Array.from({ length: most }, (_, i) => list[Math.round((i * (list.length - 1)) / (most - 1))]!);
}
