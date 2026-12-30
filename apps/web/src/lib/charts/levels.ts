import type { Candle } from '@startova/types';
import { candleTime } from './drawings';
import type { VisibleRange } from './fvg';
import { swings, usualRange, type Swing } from './studies/bars';

/**
 * Support and resistance on the part of the chart a person sees.
 *
 * Support stands on swing lows, resistance on swing highs, and there is one calculation for
 * both: it looks for resistance, and for support it gets the same bars upside down. So the
 * two sides cannot be held to different standards.
 *
 * Every distance is in usual bars (the average true range on screen), so one set of numbers
 * serves every instrument and every candle time.
 */
export type Side = 'support' | 'resistance';
export const SIDES: readonly Side[] = ['resistance', 'support'];
export type Strength = 'strong' | 'medium' | 'weak';

/** Price came to the zone and left it again. */
export interface Turn {
  /** The bar that went furthest into it, as an index of the bars given. */
  bar: number;
  price: number;
  /** How far price then went away, in usual bars. */
  away: number;
  /** It went `FAST` away within `FAST_BARS`: what people call supply or demand. */
  fast: boolean;
}

export interface LevelZone {
  side: Side;
  top: number;
  bottom: number;
  /** The first bar that came to it. */
  from: number;
  /** Separate visits that ended with price going away, oldest first. For a broken zone: those before the break. */
  turns: Turn[];
  strength: Strength;
  /** It holds the highest, or the lowest, price on screen. */
  outermost: boolean;
  /** The bar of the close beyond it that was not taken back, while price is still beyond. */
  brokenAt: number | null;
  /** After the break price came back to it and left again on the new side. */
  retestAt: number | null;
  /** Closes beyond it that were taken back within `FALSE_BARS`. */
  falseBreaks: number;
  /** It was the other side before price closed through it. */
  was?: Side;
}

export interface LevelsRead {
  /** Outermost first on each side, then by turns. */
  zones: LevelZone[];
  /** Closed through and not won back, the newest first. */
  broken: LevelZone[];
  /** First and last bar on screen. */
  from: number;
  to: number;
  /** One usual bar. */
  unit: number;
}

/** Fewer bars than this on screen say nothing about levels. */
export const LEAST_BARS = 20;
/** A swing has this many bars on both sides that do not go beyond it. */
export const SWING_BARS = 3;
/** Price has to leave a swing by this much, and to have come from this far, before it is an important one. */
export const LEAVES = 1.5;
const COMES = 1;
/** It is measured on this many bars at most. */
const WAY_BARS = 20;
/** Highs this close to each other are one zone. */
export const TOGETHER = 0.8;
const LEAST_HEIGHT = 0.35;
/** Between two visits price has to be this far away. */
const APART = 1;
const FAST = 3;
const FAST_BARS = 3;
export const FALSE_BARS = 3;
/** Two zones of one side stand at least this far apart: in usual bars, and as a part of the screen. */
const GAP = 0.5;
const GAP_OF_SCREEN = 0.04;
/** The screen has to be this many usual bars high, or there is no room for two zones. */
const LEAST_RANGE = 2;

/** Drawn for a plain request, on each side. */
export const LEVELS_MAIN = 2;
/** The most that is ever drawn on a side. */
export const LEVELS_MOST = 4;

const upsideDown = (candles: readonly Candle[]): Candle[] => candles.map((c) => ({ ...c, open: -c.open, high: -c.low, low: -c.high, close: -c.close }));
export const strengthOf = (turns: number): Strength => (turns >= 3 ? 'strong' : turns === 2 ? 'medium' : 'weak');

function barsInView(candles: readonly Candle[], view?: VisibleRange | null): [from: number, to: number] {
  if (!view) return [0, candles.length - 1];
  return [candles.findIndex((c) => candleTime(c) >= view.from), candles.findLastIndex((c) => candleTime(c) <= view.to)];
}

/** How far price went down from a high before it went over it, forwards or backwards. */
function way(candles: readonly Candle[], bar: number, step: 1 | -1, last: number, most = WAY_BARS): number {
  const { high } = candles[bar]!;
  let low = high;
  for (let i = bar + step, n = 0; n < most && (step > 0 ? i <= last : i >= 0); i += step, n++) {
    if (candles[i]!.high > high) break;
    low = Math.min(low, candles[i]!.low);
  }
  return high - low;
}

const important = (candles: readonly Candle[], bar: number, to: number, unit: number) =>
  way(candles, bar, 1, to) >= LEAVES * unit && way(candles, bar, -1, to) >= COMES * unit;

/** Follow a zone of highs bar by bar: what turned at it, and what closed through it. */
function follow(candles: readonly Candle[], top: number, bottom: number, from: number, to: number, unit: number) {
  let turns: Turn[] = [], before: Turn[] = [], falseBreaks = 0, brokenAt: number | null = null, retestAt: number | null = null;
  // Price is clear of the zone and may visit it; `peak` is the furthest bar of the visit it is on.
  let clear = true, peak = -1, touched = -1;
  for (let i = from; i <= to; i++) {
    const c = candles[i]!;
    if (brokenAt !== null) {
      // Above it now. Back under it, everything starts anew.
      if (c.close < bottom) { brokenAt = null; retestAt = null; clear = false; peak = -1; touched = -1; } else {
        if (i > brokenAt && c.low <= top && candles.slice(brokenAt, i).some((x) => x.high >= top + APART * unit)) touched = i;
        if (touched >= 0 && retestAt === null && c.high >= top + APART * unit && i > touched) retestAt = touched;
        continue;
      }
    }
    if (c.close > top) {
      const soon = candles.slice(i + 1, Math.min(to, i + FALSE_BARS) + 1);
      if (soon.some((x) => x.close <= top)) falseBreaks++;
      else { before = turns; turns = []; brokenAt = i; clear = false; peak = -1; touched = -1; continue; }
      // The bars until it is taken back belong to the same visit.
      const back = i + 1 + soon.findIndex((x) => x.close <= top);
      for (let j = i; j < back; j++) if (clear || (peak >= 0 && candles[j]!.high > candles[peak]!.high)) { peak = j; clear = false; }
      i = back - 1;
      continue;
    }
    if (c.high >= bottom) {
      if (clear || (peak >= 0 && c.high > candles[peak]!.high)) { peak = i; clear = false; }
    }
    if (c.low <= bottom - APART * unit && (peak < 0 || i > peak || c.close < c.open)) {
      if (peak >= 0) {
        const last = turns.at(-1), turn: Turn = { bar: peak, price: candles[peak]!.high, away: way(candles, peak, 1, to) / unit, fast: way(candles, peak, 1, to, FAST_BARS) >= FAST * unit };
        // Bars beside each other are one visit, however far each of them swung: the furthest one stands for it.
        if (!last || peak - last.bar > SWING_BARS) turns.push(turn);
        else if (turn.price > last.price) turns[turns.length - 1] = turn;
      }
      peak = -1;
      clear = true;
    }
  }
  return { turns: brokenAt === null ? turns : before, brokenAt, retestAt, falseBreaks };
}

type Found = Omit<LevelZone, 'side'>;

/** All zones of swing highs, the highest first and then by how often price turned there. */
function resistances(candles: readonly Candle[], from: number, to: number, unit: number): { zones: Found[]; broken: Found[] } {
  let peak = from, low = Infinity;
  for (let i = from; i <= to; i++) { if (candles[i]!.high > candles[peak]!.high) peak = i; low = Math.min(low, candles[i]!.low); }
  const highs = swings(candles.slice(0, to + 1), SWING_BARS).filter((s) => s.kind === 'high' && s.index >= from && important(candles, s.index, to, unit));
  // The highest price on screen counts, also while nothing has confirmed it yet.
  if (!highs.some((s) => s.index === peak)) highs.push({ index: peak, price: candles[peak]!.high, kind: 'high' });

  const group = (top: Swing) => {
    const members = highs.filter((s) => s.price <= top.price && s.price >= top.price - TOGETHER * unit);
    const bottom = Math.min(top.price - LEAST_HEIGHT * unit, ...members.map((s) => s.price));
    const first = Math.min(...members.map((s) => s.index));
    const read = follow(candles, top.price, bottom, first, to, unit);
    return { top: top.price, bottom, from: read.turns[0]?.bar ?? first, ...read, strength: strengthOf(read.turns.length), outermost: top.index === peak } satisfies Found;
  };
  const gap = Math.max(GAP * unit, GAP_OF_SCREEN * (candles[peak]!.high - low));
  const best = highs.map(group).sort((a, b) => Number(b.outermost) - Number(a.outermost) || b.turns.length - a.turns.length || b.from - a.from || b.top - a.top);
  const apart = (kept: Found[], z: Found) => kept.every((k) => z.bottom >= k.top + gap || z.top <= k.bottom - gap);
  const zones: Found[] = [], broken: Found[] = [];
  // A zone nobody turned at is no zone, except the edge of the screen.
  for (const z of best) if (z.brokenAt === null && (z.outermost || z.turns.length) && apart(zones, z)) zones.push(z);
  for (const z of best.sort((a, b) => (b.brokenAt ?? 0) - (a.brokenAt ?? 0))) if (z.brokenAt !== null && z.turns.length && apart(broken, z)) broken.push(z);
  return { zones, broken };
}

const turned = (side: Side) => (z: Found): LevelZone => (side === 'resistance' ? { side, ...z } : { ...z, side, top: -z.bottom, bottom: -z.top, turns: z.turns.map((t) => ({ ...t, price: -t.price })) });

/** Every level on the visible bars, or why there can be none. */
export function readLevels(candles: readonly Candle[], view?: VisibleRange | null): LevelsRead | { tooFew: number } | { flat: true } {
  const [from, to] = barsInView(candles, view), count = from < 0 || to < from ? 0 : to - from + 1;
  if (count < LEAST_BARS) return { tooFew: count };
  const seen = candles.slice(from, to + 1), unit = usualRange(seen);
  const range = Math.max(...seen.map((c) => c.high)) - Math.min(...seen.map((c) => c.low));
  if (!(unit > 0) || range < LEAST_RANGE * unit) return { flat: true };

  const above = resistances(candles, from, to, unit), below = resistances(upsideDown(candles), from, to, unit);
  const up = above.zones.map(turned('resistance')), down = below.zones.map(turned('support'));
  const broken = [...above.broken.map(turned('resistance')), ...below.broken.map(turned('support'))].sort((a, b) => b.brokenAt! - a.brokenAt!);
  const meet = (a: LevelZone, b: LevelZone) => a.bottom <= b.top && b.bottom <= a.top;
  // One place cannot be both: the one with more turns stays, and the edge of the screen always does.
  const weight = (z: LevelZone) => (z.outermost ? 1000 : 0) + z.turns.length + (z.turns.at(-1)?.bar ?? 0) / candles.length;
  const zones = [...up.filter((z) => !down.some((d) => meet(z, d) && weight(d) > weight(z))), ...down.filter((z) => !up.some((u) => meet(z, u) && weight(u) >= weight(z)))];
  for (const z of zones) if (broken.some((b) => b.side !== z.side && meet(b, z))) z.was = z.side === 'support' ? 'resistance' : 'support';
  return { zones, broken, from, to, unit };
}

/** A zone that is drawn already, read again on the bars of now. */
export function judgeZone(candles: readonly Candle[], side: Side, top: number, bottom: number, { from, to, unit }: Pick<LevelsRead, 'from' | 'to' | 'unit'>): LevelZone {
  const bars = side === 'support' ? upsideDown(candles) : candles, [high, low] = side === 'support' ? [-bottom, -top] : [top, bottom];
  const first = Math.max(from, bars.findIndex((c, i) => i >= from && c.high >= low));
  const read = follow(bars, high, low, first, to, unit);
  const outermost = Math.max(...bars.slice(from, to + 1).map((c) => c.high)) === high;
  return turned(side)({ top: high, bottom: low, from: read.turns[0]?.bar ?? first, ...read, strength: strengthOf(read.turns.length), outermost });
}

export interface LevelRequest {
  /** `main`: the edge and the best other one. `major`: price turned there twice or more. `all`: also those that turned it once, and the newest broken one. */
  scope: 'main' | 'major' | 'all';
  /** Named by the person: then exactly so many, if there are that many. */
  count?: number;
}

/** The zones to draw for a request: the edge of the screen first, then those with the most turns. */
export function chooseLevels(read: LevelsRead, side: Side, { scope, count }: LevelRequest): LevelZone[] {
  const zones = read.zones.filter((z) => z.side === side);
  if (count) return zones.slice(0, Math.min(count, LEVELS_MOST));
  if (scope === 'all') return zones.slice(0, LEVELS_MOST);
  return zones.filter((z) => z.outermost || z.turns.length > 1).slice(0, scope === 'major' ? LEVELS_MOST : LEVELS_MAIN);
}

/** Swing highs and lows that price really left, oldest first. `up` tells if one is higher than the one before it on its side. */
export function importantSwings(candles: readonly Candle[], view?: VisibleRange | null): Array<Swing & { up: boolean | null }> {
  const [from, to] = barsInView(candles, view);
  if (from < 0 || to < from) return [];
  const unit = usualRange(candles.slice(from, to + 1)), over = upsideDown(candles);
  if (!(unit > 0)) return [];
  const all = swings(candles.slice(0, to + 1), SWING_BARS).filter((s) => s.index >= from && important(s.kind === 'high' ? candles : over, s.index, to, unit));
  return all.map((s, i) => { const before = all.slice(0, i).findLast((p) => p.kind === s.kind); return { ...s, up: before ? s.price > before.price : null }; });
}
