/**
 * Market stage: what one stock looks like to the stage, and the pure
 * arithmetic that turns quotes and candles into it. No drawing here.
 *
 * Rules (ADR-002, CLAUDE.md): every mark is a fact. A path is the percent
 * move from the previous close at each closed 5-minute candle; a missing
 * candle is a gap, never a bridged line. Volume is split into rising and
 * falling candles, which is what the data says; it is not "buying" and
 * "selling". No structure level, zone edge or VWAP is part of this model.
 */

export const SLOT_MS = 5 * 60_000;
/** 09:15 to 15:30 IST in 5-minute candles. */
export const SESSION_SLOTS = 75;
const IST_OFFSET_MS = 330 * 60_000;
const OPEN_MIN = 9 * 60 + 15;
export const PROFILE_BINS = 14;

export interface StageBar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** A candle as the feed bridge sends it: `timestamp` is the candle's open, in epoch ms. */
export interface FeedCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Feed candles to stage bars. A candle with a missing or impossible number is dropped, not repaired. */
export function barsOf(candles: readonly FeedCandle[]): StageBar[] {
  return candles
    .map((k) => ({ t: k.timestamp, o: k.open, h: k.high, l: k.low, c: k.close, v: k.volume }))
    .filter((b) => [b.t, b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) && b.l > 0 && b.h >= b.l && b.v >= 0);
}

export interface StageProfile {
  /** Lowest price bin first. Volume of candles that closed at or above their open, and below it. */
  rising: number[];
  falling: number[];
  max: number;
}

export interface StageStock {
  symbol: string;
  name: string;
  /** Company classification, when known. */
  sector: string | null;
  ltp: number;
  previousClose: number;
  open: number | null;
  high: number | null;
  low: number | null;
  /** Percent from the previous close, from `ltp`. */
  pct: number;
  /** Closed-candle percent moves by session slot; null inside is a missing candle. Null when no history was read. */
  path: (number | null)[] | null;
  bars: StageBar[] | null;
  profile: StageProfile | null;
  /** Structure state words from the engine, when known. */
  state: string | null;
  /** Evidence checks held, when known. */
  checks: { held: number; of: number } | null;
  /** The ten marks of those checks, see checks.ts. */
  marks?: string | null;
  /** Volume so far against the usual volume to the same time; null when it is not known. */
  volumeRatio?: number | null;
}

export type StageSide = 'bull' | 'bear';

export function pctFrom(previousClose: number, price: number): number {
  return ((price - previousClose) / previousClose) * 100;
}

/** YYYY-MM-DD in IST. */
export function istDay(t: number): string {
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Session slot of a candle's open time, or null outside 09:15-15:30 IST. */
export function slotOf(t: number): number | null {
  const d = new Date(t + IST_OFFSET_MS);
  const slot = Math.floor((d.getUTCHours() * 60 + d.getUTCMinutes() - OPEN_MIN) / 5);
  return slot >= 0 && slot < SESSION_SLOTS ? slot : null;
}

/** "10:35" for the end of a slot. */
export function slotLabel(slot: number): string {
  const m = OPEN_MIN + (slot + 1) * 5;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** The session's closed bars, oldest first: right day, inside market hours, finished by `now`. */
export function sessionBars(bars: readonly StageBar[], day: string, now: number): StageBar[] {
  return bars
    .filter((b) => istDay(b.t) === day && slotOf(b.t) !== null && b.t + SLOT_MS <= now)
    .sort((a, b) => a.t - b.t);
}

/** Percent path by slot up to the newest closed bar; null when there is no bar at all. */
export function pathOf(bars: readonly StageBar[], previousClose: number): (number | null)[] | null {
  if (bars.length === 0) return null;
  const last = slotOf(bars[bars.length - 1].t)!;
  const out: (number | null)[] = new Array(last + 1).fill(null);
  for (const b of bars) out[slotOf(b.t)!] = pctFrom(previousClose, b.c);
  return out;
}

/**
 * Volume by price. A candle's volume is spread evenly over the bins its range
 * covers: the feed gives no finer split, so none is implied.
 */
export function profileOf(bars: readonly StageBar[], bins = PROFILE_BINS): StageProfile | null {
  const traded = bars.filter((b) => b.v > 0);
  if (traded.length === 0) return null;
  const lo = Math.min(...traded.map((b) => b.l));
  const hi = Math.max(...traded.map((b) => b.h));
  const size = (hi - lo) / bins;
  const rising = new Array<number>(bins).fill(0);
  const falling = new Array<number>(bins).fill(0);
  const bin = (p: number) => (size > 0 ? Math.min(bins - 1, Math.max(0, Math.floor((p - lo) / size))) : 0);
  for (const b of traded) {
    const from = bin(b.l);
    const to = bin(b.h);
    const share = b.v / (to - from + 1);
    const side = b.c >= b.o ? rising : falling;
    for (let i = from; i <= to; i++) side[i] += share;
  }
  return { rising, falling, max: Math.max(...rising.map((r, i) => r + falling[i])) };
}

export interface Ranked {
  /** Strongest first. */
  bull: StageStock[];
  /** Weakest first. */
  bear: StageStock[];
  /** Exactly at the previous close: on neither side. */
  flat: StageStock[];
}

/** Rank by percent move; ties break by symbol so the order never flickers. */
export function rank(stocks: readonly StageStock[]): Ranked {
  const tie = (a: StageStock, b: StageStock) => (a.symbol < b.symbol ? -1 : 1);
  return {
    bull: stocks.filter((s) => s.pct > 0).sort((a, b) => b.pct - a.pct || tie(a, b)),
    bear: stocks.filter((s) => s.pct < 0).sort((a, b) => a.pct - b.pct || tie(a, b)),
    flat: stocks.filter((s) => s.pct === 0).sort(tie),
  };
}
