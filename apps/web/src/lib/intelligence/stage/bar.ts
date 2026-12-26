import { middleOf, type StageDay } from './day';
import { barY, type Frame } from './draw';

/**
 * The bar between the lines and the panels. On a desk it has a block for every sector: the
 * more stocks, the taller, with those above yesterday's close at the top and those below at
 * the bottom. The blocks keep their place and their height all day; only the split between
 * green and red moves. Pure.
 */
export interface Block {
  /** The sector; "Other" for small ones and for stocks without a known one; "All stocks" when there is one block. */
  name: string;
  y: number;
  h: number;
  /** Its stocks, and how many of them are above and below yesterday's close now. */
  of: number;
  up: number;
  down: number;
}
export interface Bar {
  blocks: readonly Block[];
  /** Height on the bar and block of every stock; null and -1 for one without a value at this moment. */
  y: ReadonlyArray<number | null>;
  block: readonly number[];
}

export const OTHER = 'Other';
export const ALL = 'All stocks';
const GAP = 4;
/** A lower block has no room for its name: its stocks go to "Other". */
export const LEAST = 15;

interface Group { name: string; of: number[]; h: number }
const groups = new WeakMap<StageDay, Group[]>();

/** The sectors of a day with a block of their own, the best first and "Other" last. */
function groupsOf(day: StageDay, room: number): Group[] {
  const kept = groups.get(day);
  if (kept) return kept;
  const by = new Map<string, number[]>();
  day.stocks.forEach((s, i) => { const name = s.sector ?? OTHER; by.set(name, [...(by.get(name) ?? []), i]); });
  let rest = by.get(OTHER) ?? [];
  by.delete(OTHER);
  const named = Array.from(by, ([name, of]) => ({ name, of })).sort((a, b) => b.of.length - a.of.length || (a.name < b.name ? -1 : 1));
  // The height of one stock; "Other" is never too low for its name.
  const unit = () => {
    const free = room - GAP * Math.max(0, named.length - (rest.length ? 0 : 1));
    const each = free / Math.max(1, day.stocks.length);
    const low = named.length > 0 && rest.length > 0 && rest.length * each < LEAST;
    return { each: low ? (free - LEAST) / (day.stocks.length - rest.length) : each, low };
  };
  while (named.length > 0 && named[named.length - 1]!.of.length * unit().each < LEAST) rest = [...rest, ...named.pop()!.of];
  const { each, low } = unit();
  // While the market is open the last finished candle decides the order, so that blocks do not change places with every price.
  const at = day.live ? day.last - 1 : day.last;
  const middle = new Map(named.map((g) => [g.name, middleOf(g.of.map((i) => day.at(i, at) ?? day.stocks[i]!.pct))!]));
  named.sort((a, b) => middle.get(b.name)! - middle.get(a.name)! || (a.name < b.name ? -1 : 1));
  const out = named.map((g) => ({ ...g, h: g.of.length * each }));
  if (rest.length) out.push({ name: named.length ? OTHER : ALL, of: rest, h: low ? LEAST : rest.length * each });
  groups.set(day, out);
  return out;
}

const bars = new WeakMap<StageDay, Map<string, Bar>>();

/** The bar at moment `k`. The same moment is worked out once, however many parts of the picture ask. */
export function barOf(day: StageDay, k: number, f: Frame): Bar {
  const id = `${f.w}:${k}`;
  const kept = bars.get(day) ?? new Map<string, Bar>();
  bars.set(day, kept);
  let bar = kept.get(id);
  if (!bar) kept.set(id, (bar = f.sectors ? bySector(day, k, f) : byPlace(day, k, f)));
  return bar;
}

function byPlace(day: StageDay, k: number, f: Frame): Bar {
  const now = day.moment(k);
  const of = now.order.length;
  return {
    blocks: [{ name: ALL, y: f.top, h: f.bottom - f.top, of, up: now.up, down: now.down }],
    y: now.place.map((n) => (n < 0 ? null : barY(f, n, of))),
    block: now.place.map((n) => (n < 0 ? -1 : 0)),
  };
}

function bySector(day: StageDay, k: number, f: Frame): Bar {
  const { place } = day.moment(k);
  const y = new Array<number | null>(day.stocks.length).fill(null);
  const block = new Array<number>(day.stocks.length).fill(-1);
  let top = f.top;
  const blocks = groupsOf(day, f.bottom - f.top).map((g, n): Block => {
    const each = g.h / g.of.length;
    // The strongest at the top. The falling ones end at the bottom: what is not known yet is left open between the two.
    const known = g.of.filter((i) => place[i]! >= 0).sort((a, b) => place[a]! - place[b]!);
    const down = known.filter((i) => day.at(i, k)! < 0).length;
    known.forEach((i, m) => {
      const at = m < known.length - down ? m : g.of.length - known.length + m;
      y[i] = top + (at + 0.5) * each;
      block[i] = n;
    });
    const out = { name: g.name, y: top, h: g.h, of: g.of.length, up: known.filter((i) => day.at(i, k)! > 0).length, down };
    top += g.h + GAP;
    return out;
  });
  return { blocks, y, block };
}

/** The stock and the block at a height of the bar. */
export function atHeight(bar: Bar, y: number): { index: number; block: Block | null } {
  const n = bar.blocks.findIndex((b) => y <= b.y + b.h + GAP / 2);
  const block = bar.blocks[n < 0 ? bar.blocks.length - 1 : n] ?? null;
  let index = -1;
  let near = Infinity;
  bar.y.forEach((at, i) => {
    if (at === null || bar.blocks[bar.block[i]!] !== block) return;
    const d = Math.abs(at - y);
    if (d < near) { near = d; index = i; }
  });
  return { index, block };
}

/** A name that fits: whole words where it can be, with a sign that there is more. */
export function shortName(name: string, most: number): string {
  if (name.length <= most) return name;
  let out = '';
  for (const word of name.split(' ')) {
    if (`${out}${word}`.length > most - 1) break;
    out += `${word} `;
  }
  out = out.replace(/[\s,&]+$/, '');
  return `${out || name.slice(0, most - 1)}…`;
}
