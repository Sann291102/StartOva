/**
 * The institutional rulebook: ONE definition of each step of the setup, used by
 * the institutional watcher, its paper agents, the measurement, Tara and the
 * lesson. Pure functions over CLOSED candles; nothing here fetches, stores or
 * orders.
 *
 * The steps, for a long (a short is the same market upside down, and is found
 * by mirroring the candles, so the two sides can never drift apart):
 *
 *   1. liquidity     two or more confirmed swing lows within 0.25 ATR, or the
 *                    low of the day before
 *   2. sweep         a candle trades more than 0.25 ATR below, and closes back above
 *   3. strong move   price leaves by at least 1.5 ATR within 6 candles
 *   4. structure     a closed candle ends above the last confirmed swing high
 *   5. gap           the move left a fair value gap (recorded, never required)
 *   6. order block   the last down candle before the move, high to low
 *   7. return        the first return into the block
 *
 * ORDER IS THE POINT. The older `agent-smc-structure-shift` setup evaluates its
 * rules on one candle, so the breakout candle itself satisfies it. Here a step
 * can only follow the one before it, and the breakout candle is never an entry.
 *
 * NOTHING REPAINTS. The walk visits each candle once and reads only candles at
 * or before it; a swing counts once two later candles have closed. Running it
 * on a prefix gives the prefix of the answer (asserted in the spec).
 *
 * These are shapes in price. They do not show who traded.
 */

export const INSTITUTIONAL_RULES_VERSION = 'institutional-v1';

export const RULEBOOK = {
  atrPeriod: 14,
  /** Candles on each side of a swing. */
  swingBars: 2,
  /** Lows this close together, in ATR, are one pool. */
  poolAtr: 0.25,
  /** How far beyond the pool a sweep has to trade, in ATR. */
  sweepAtr: 0.25,
  /** Swings older than this many candles are no pool. Two NSE sessions of 5 minutes. */
  poolBars: 150,
  moveAtr: 1.5,
  moveBars: 6,
  /** The strong move has to come within this many candles of the sweep, and the break within as many of the move. */
  waitBars: 12,
  /** The opposite candle is looked for this many candles before the move. */
  blockBars: 4,
  /** Stop beyond the sweep, in ATR. */
  stopAtr: 0.25,
  minRiskAtr: 0.4,
  maxRiskAtr: 2.5,
  rewardR: 3,
  /** The range whose lower half is cheap for a long. */
  rangeBars: 100,
} as const;

/** One closed candle. `t` is its OPEN time in epoch ms. */
export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export type SetupSide = 'long' | 'short';
export type SetupState = 'swept' | 'moved' | 'waiting_return' | 'returned' | 'ended';
export type SetupEnd =
  | 'sweep_low_broken'
  | 'no_strong_move'
  | 'no_order_block'
  | 'no_structure_break'
  | 'returned_before_break'
  | 'block_broken'
  | 'session_over'
  | 'newer_sweep';

export interface InstitutionalSetupRead {
  side: SetupSide;
  state: SetupState;
  /** ATR when the sweep closed; every threshold of this setup uses it. */
  atr: number;
  pool: { kind: 'equal' | 'previous-day'; price: number; at: number[] };
  sweep: { at: number; extreme: number };
  move: { from: number; to: number; fromPrice: number; toPrice: number } | null;
  structure: { price: number; swingAt: number; at: number } | null;
  gap: { top: number; bottom: number; at: number } | null;
  block: { top: number; bottom: number; at: number } | null;
  /** Open time of the first candle that came back into the block. */
  returnedAt: number | null;
  ended: { at: number; reason: SetupEnd } | null;
}

export interface FindOptions {
  /** 'long', 'short' or both (default). */
  side?: SetupSide;
  /** A setup ends with its trading day. Off for daily and weekly candles. */
  sameSession?: boolean;
  /** Measurement only: which required step is left out, to see whether it earns its place. */
  without?: 'structure';
}

const IST_MS = 330 * 60_000;
/** The trading day in India an instant belongs to. */
export const indiaDay = (t: number): string => new Date(t + IST_MS).toISOString().slice(0, 10);

/** The same market upside down. Highs become lows, so one set of rules reads both sides. */
const flipped = (bars: readonly Bar[]): Bar[] => bars.map((b) => ({ t: b.t, o: -b.o, h: -b.l, l: -b.h, c: -b.c, v: b.v }));

/** Mean true range of the `atrPeriod` candles BEFORE each candle; null while there are too few. */
export function atrBefore(bars: readonly Bar[]): Array<number | null> {
  const n = RULEBOOK.atrPeriod;
  const out: Array<number | null> = [];
  let sum = 0;
  const range = (i: number) => Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c));
  for (let i = 0; i < bars.length; i++) {
    // Ranges exist from candle 1 on; the window for i is [i - n, i - 1].
    out.push(i - n >= 1 ? sum / n : null);
    if (i >= 1) sum += range(i);
    if (i - n >= 1) sum -= range(i - n);
  }
  return out;
}

/** A strict swing among the first `known` candles. */
const isLow = (b: readonly Bar[], i: number, known = b.length): boolean => {
  const w = RULEBOOK.swingBars;
  if (i < w || i + w >= known) return false;
  for (let j = 1; j <= w; j++) if (!(b[i].l < b[i - j].l && b[i].l < b[i + j].l)) return false;
  return true;
};
const isHigh = (b: readonly Bar[], i: number, known = b.length): boolean => {
  const w = RULEBOOK.swingBars;
  if (i < w || i + w >= known) return false;
  for (let j = 1; j <= w; j++) if (!(b[i].h > b[i - j].h && b[i].h > b[i + j].h)) return false;
  return true;
};

/** Where a strong move that is complete at candle `end` began, or null. Closes have to rise candle by candle. */
function moveStart(b: readonly Bar[], end: number, first: number, atr: number): number | null {
  let start: number | null = null;
  for (let s = end; s >= Math.max(first, end - RULEBOOK.moveBars + 1); s--) {
    if (s < end && !(b[s + 1].c > b[s].c)) break;
    if (b[s].c > b[s].o && b[end].c - b[s].o >= RULEBOOK.moveAtr * atr) start = s;
  }
  return start;
}

/** The last candle the other way before the move, high to low. */
function blockBefore(b: readonly Bar[], start: number, first: number): number | null {
  for (let i = start - 1; i >= Math.max(0, first, start - RULEBOOK.blockBars); i--) if (b[i].c < b[i].o) return i;
  return null;
}

interface Pool { kind: 'equal' | 'previous-day'; price: number; at: number[]; last: number }

/** The lowest pool this candle swept, reading only swings confirmed before it. */
function sweptPool(b: readonly Bar[], i: number, lows: readonly number[], dayLow: { price: number; index: number } | null, atr: number): Pool | null {
  const need = RULEBOOK.sweepAtr * atr;
  const took = (price: number) => b[i].l < price - need && b[i].c > price;
  const untouched = (price: number, from: number) => { for (let k = from + 1; k < i; k++) if (b[k].l < price - need || b[k].c < price) return false; return true; };
  let best: Pool | null = null;
  const seen = lows.filter((k) => k >= i - RULEBOOK.poolBars && k + RULEBOOK.swingBars < i);
  for (let a = seen.length - 1; a > 0; a--) {
    const group = seen.slice(0, a + 1).filter((k) => Math.abs(b[k].l - b[seen[a]].l) <= RULEBOOK.poolAtr * atr);
    if (group.length < 2) continue;
    const price = Math.min(...group.map((k) => b[k].l));
    const last = group[group.length - 1];
    if (!took(price) || !untouched(price, last)) continue;
    if (!best || price < best.price) best = { kind: 'equal', price, at: group.map((k) => b[k].t), last };
  }
  if (dayLow && took(dayLow.price) && untouched(dayLow.price, dayLow.index) && (!best || dayLow.price < best.price)) {
    best = { kind: 'previous-day', price: dayLow.price, at: [b[dayLow.index].t], last: dayLow.index };
  }
  return best;
}

interface Walk {
  read: InstitutionalSetupRead;
  sweepIndex: number;
  startIndex: number;
  moveEnd: number;
  blockIndex: number;
}

/** Every long setup of these candles, oldest first. */
function findLongs(b: readonly Bar[], o: FindOptions): InstitutionalSetupRead[] {
  const atrs = atrBefore(b);
  const sameSession = o.sameSession !== false;
  const days = b.map((x) => indiaDay(x.t));
  const lows: number[] = [];
  const highs: number[] = [];
  const all: Walk[] = [];
  let open: Walk[] = [];
  let dayStart = 0;
  let before: { price: number; index: number } | null = null;

  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (i > 0 && days[i] !== days[i - 1]) {
      let k = dayStart;
      for (let j = dayStart; j < i; j++) if (b[j].l < b[k].l) k = j;
      before = { price: b[k].l, index: k };
      dayStart = i;
    }
    // A swing is known once `swingBars` later candles have closed: it enters the list at that candle.
    const s = i - RULEBOOK.swingBars;
    if (isLow(b, s, i + 1)) lows.push(s);
    if (isHigh(b, s, i + 1)) highs.push(s);

    const end = (w: Walk, reason: SetupEnd) => { w.read.state = 'ended'; w.read.ended = { at: c.t, reason }; };
    for (const w of open) {
      const r = w.read;
      if (sameSession && days[i] !== days[w.sweepIndex]) { end(w, 'session_over'); continue; }
      if (c.l < r.sweep.extreme) { end(w, 'sweep_low_broken'); continue; }

      if (r.state === 'swept') {
        const start = moveStart(b, i, w.sweepIndex, r.atr);
        if (start !== null) {
          const block = blockBefore(b, start, w.sweepIndex - RULEBOOK.blockBars);
          if (block === null) { end(w, 'no_order_block'); continue; }
          w.startIndex = start; w.moveEnd = i; w.blockIndex = block;
          r.move = { from: b[start].t, to: c.t, fromPrice: b[start].o, toPrice: c.c };
          r.block = { top: b[block].h, bottom: b[block].l, at: b[block].t };
          r.state = 'moved';
          // No `continue`: the candle that completes the move may break structure too.
        } else if (i - w.sweepIndex >= RULEBOOK.waitBars) { end(w, 'no_strong_move'); continue; }
      } else if (r.state === 'moved' && i > w.moveEnd && c.l <= r.block!.top) { end(w, 'returned_before_break'); continue; }

      if (r.state === 'moved') {
        const level = highs.filter((k) => k < w.startIndex).at(-1);
        if (o.without === 'structure') r.state = 'waiting_return';
        else if (level !== undefined && c.c > b[level].h) {
          r.structure = { price: b[level].h, swingAt: b[level].t, at: c.t };
          r.state = 'waiting_return';
        } else if (i - w.moveEnd >= RULEBOOK.waitBars) { end(w, 'no_structure_break'); continue; }
        if (r.state === 'waiting_return') { w.moveEnd = i; r.gap = gapIn(b, w.startIndex, i); }
        continue;
      }

      if (r.state === 'waiting_return') {
        // The third candle of a gap may close after the break.
        if (i === w.moveEnd + 1) r.gap = gapIn(b, w.startIndex, i);
        if (c.l <= r.block!.top) {
          if (c.c < r.block!.bottom) { end(w, 'block_broken'); continue; }
          r.returnedAt = c.t;
          r.state = 'returned';
        }
      }
    }
    open = open.filter((w) => w.read.state !== 'ended' && w.read.state !== 'returned');

    const atr = atrs[i];
    if (atr !== null && atr > 0) {
      const pool = sweptPool(b, i, lows, sameSession ? before : null, atr);
      if (pool) {
        for (const w of open) if (w.read.state === 'swept') end(w, 'newer_sweep');
        open = open.filter((w) => w.read.state !== 'ended');
        const w: Walk = {
          sweepIndex: i, startIndex: -1, moveEnd: -1, blockIndex: -1,
          read: {
            side: 'long', state: 'swept', atr, pool: { kind: pool.kind, price: pool.price, at: pool.at }, sweep: { at: c.t, extreme: c.l },
            move: null, structure: null, gap: null, block: null, returnedAt: null, ended: null,
          },
        };
        all.push(w);
        open.push(w);
      }
    }
  }
  return all.map((w) => w.read);
}

/** The widest fair value gap whose middle candle lies in the move. */
function gapIn(b: readonly Bar[], start: number, end: number): InstitutionalSetupRead['gap'] {
  let best: InstitutionalSetupRead['gap'] = null;
  for (let k = Math.max(1, start); k + 1 <= end; k++) {
    const top = b[k + 1].l, bottom = b[k - 1].h;
    if (bottom < top && (!best || top - bottom > best.top - best.bottom)) best = { top, bottom, at: b[k].t };
  }
  return best;
}

/** A read found on flipped candles, put back the right way up. */
function unflip(r: InstitutionalSetupRead): InstitutionalSetupRead {
  const band = <T extends { top: number; bottom: number }>(z: T | null): T | null => (z ? { ...z, top: -z.bottom, bottom: -z.top } : null);
  return {
    ...r,
    side: 'short',
    pool: { ...r.pool, price: -r.pool.price },
    sweep: { ...r.sweep, extreme: -r.sweep.extreme },
    move: r.move && { ...r.move, fromPrice: -r.move.fromPrice, toPrice: -r.move.toPrice },
    structure: r.structure && { ...r.structure, price: -r.structure.price },
    gap: band(r.gap),
    block: band(r.block),
  };
}

/** Every setup these closed candles show, oldest sweep first. */
export function findInstitutionalSetups(bars: readonly Bar[], options: FindOptions = {}): InstitutionalSetupRead[] {
  const longs = options.side === 'short' ? [] : findLongs(bars, options);
  const shorts = options.side === 'long' ? [] : findLongs(flipped(bars), options).map(unflip);
  return [...longs, ...shorts].sort((a, b) => a.sweep.at - b.sweep.at);
}

// ------------------------------------------------------------- the plan

export type PlanRefusal = 'risk_too_small' | 'risk_too_large' | 'entry_beyond_stop' | 'target_below_zero';
export interface SetupPlan { entry: number; stop: number; target: number; risk: number; riskAtr: number; rewardR: number }

/** Stop beyond the sweep, target at 3R. Refuses instead of moving a level to make the numbers fit. */
export function planSetup(s: Pick<InstitutionalSetupRead, 'side' | 'sweep' | 'atr'>, entry: number): { ok: true; plan: SetupPlan } | { ok: false; reason: PlanRefusal } {
  const sign = s.side === 'long' ? 1 : -1;
  const stop = s.sweep.extreme - sign * RULEBOOK.stopAtr * s.atr;
  const risk = sign * (entry - stop);
  if (!(risk > 0)) return { ok: false, reason: 'entry_beyond_stop' };
  const riskAtr = risk / s.atr;
  if (riskAtr < RULEBOOK.minRiskAtr) return { ok: false, reason: 'risk_too_small' };
  if (riskAtr > RULEBOOK.maxRiskAtr) return { ok: false, reason: 'risk_too_large' };
  const target = entry + sign * RULEBOOK.rewardR * risk;
  if (!(target > 0)) return { ok: false, reason: 'target_below_zero' };
  return { ok: true, plan: { entry, stop, target, risk, riskAtr, rewardR: RULEBOOK.rewardR } };
}

// ------------------------------------------------------ step 0, the bigger picture

export type CheckWord = 'pass' | 'fail' | 'not_assessed';
export type Trend = 'rising' | 'falling' | 'mixed' | 'unknown';

/** Larger candles from 5-minute ones, counted from the first candle of each day. The unfinished last one is left out. */
export function largerBars(bars: readonly Bar[], minutes: number, baseMinutes = 5): Bar[] {
  const need = minutes / baseMinutes;
  const out: Bar[] = [];
  let day = '', first = 0, group = -1, count = 0;
  for (const b of bars) {
    const d = indiaDay(b.t);
    if (d !== day) { day = d; first = b.t; group = -1; }
    const g = Math.floor((b.t - first) / (minutes * 60_000));
    const last = out[out.length - 1];
    if (g !== group || !last) { out.push({ ...b }); group = g; count = 1; } else {
      last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v; count += 1;
    }
  }
  if (count < need) out.pop();
  return out;
}

/**
 * The order of the last two swing highs and lows. A trend is over once a candle has
 * closed beyond its last swing the other way: without that rule every sweep of the
 * lows would itself read as a falling chart, and no long could follow it.
 */
export function trendOf(bars: readonly Bar[]): Trend {
  const highs: number[] = [], lows: number[] = [];
  for (let i = 0; i < bars.length; i++) { if (isHigh(bars, i)) highs.push(i); if (isLow(bars, i)) lows.push(i); }
  if (highs.length < 2 || lows.length < 2) return 'unknown';
  const [h0, h1] = highs.slice(-2), [l0, l1] = lows.slice(-2);
  if (bars[h1].h > bars[h0].h && bars[l1].l > bars[l0].l) return bars.slice(l1 + 1).some((b) => b.c < bars[l1].l) ? 'mixed' : 'rising';
  if (bars[h1].h < bars[h0].h && bars[l1].l < bars[l0].l) return bars.slice(h1 + 1).some((b) => b.c > bars[h1].h) ? 'mixed' : 'falling';
  return 'mixed';
}

export interface BiggerPicture { m15: Trend; h1: Trend; /** 0 is the bottom of the range, 1 its top. */ place: number | null; result: CheckWord }

/** Step 0 at the last of these candles: neither larger chart runs against the side, and price is in the cheap half of its range. */
export function biggerPicture(bars: readonly Bar[], side: SetupSide): BiggerPicture {
  const m15 = trendOf(largerBars(bars, 15)), h1 = trendOf(largerBars(bars, 60));
  const range = bars.slice(-RULEBOOK.rangeBars);
  const high = Math.max(...range.map((b) => b.h)), low = Math.min(...range.map((b) => b.l));
  const place = range.length >= RULEBOOK.rangeBars && high > low ? (range[range.length - 1].c - low) / (high - low) : null;
  const against: Trend = side === 'long' ? 'falling' : 'rising';
  if (m15 === against || h1 === against) return { m15, h1, place, result: 'fail' };
  if (place !== null && (side === 'long' ? place > 0.5 : place < 0.5)) return { m15, h1, place, result: 'fail' };
  if (m15 === 'unknown' || h1 === 'unknown' || place === null) return { m15, h1, place, result: 'not_assessed' };
  return { m15, h1, place, result: 'pass' };
}

// ---------------------------------------------------- the parts, for Tara and the measurement

export interface OrderBlockRead {
  side: SetupSide;
  top: number;
  bottom: number;
  at: number;
  move: { from: number; to: number; fromPrice: number; toPrice: number };
  structure: { price: number; swingAt: number; at: number };
  atr: number;
  /** First candle back in the block after the break, if any. */
  returnedAt: number | null;
  /** First close beyond the far edge, if any. */
  brokenAt: number | null;
}

/** Order blocks by the same rules as steps 3, 4 and 6, whether or not a sweep came first. Oldest first. */
export function findOrderBlocks(bars: readonly Bar[]): OrderBlockRead[] {
  const one = (b: readonly Bar[]): OrderBlockRead[] => {
    const atrs = atrBefore(b), out: OrderBlockRead[] = [], highs: number[] = [];
    for (let i = 0; i < b.length; i++) if (isHigh(b, i)) highs.push(i);
    let used = -1;
    for (let i = 1; i < b.length; i++) {
      const atr = atrs[i];
      if (atr === null || !(atr > 0)) continue;
      const start = moveStart(b, i, used + 1, atr);
      if (start === null) continue;
      used = i;
      const block = blockBefore(b, start, 0);
      const level = highs.filter((k) => k < start && k + RULEBOOK.swingBars <= i).at(-1);
      if (block === null || level === undefined) continue;
      let broke = -1;
      for (let k = i; k < b.length && k <= i + RULEBOOK.waitBars; k++) {
        if (k > i && b[k].l <= b[block].h) break;
        if (b[k].c > b[level].h) { broke = k; break; }
      }
      if (broke < 0) continue;
      const back = b.findIndex((x, k) => k > broke && x.l <= b[block].h);
      const gone = b.findIndex((x, k) => k > broke && x.c < b[block].l);
      out.push({
        side: 'long', top: b[block].h, bottom: b[block].l, at: b[block].t, atr,
        move: { from: b[start].t, to: b[i].t, fromPrice: b[start].o, toPrice: b[i].c },
        structure: { price: b[level].h, swingAt: b[level].t, at: b[broke].t },
        returnedAt: back < 0 ? null : b[back].t, brokenAt: gone < 0 ? null : b[gone].t,
      });
    }
    return out;
  };
  const shorts = one(flipped(bars)).map((z): OrderBlockRead => ({
    ...z, side: 'short', top: -z.bottom, bottom: -z.top,
    move: { ...z.move, fromPrice: -z.move.fromPrice, toPrice: -z.move.toPrice }, structure: { ...z.structure, price: -z.structure.price },
  }));
  return [...one(bars), ...shorts].sort((a, b) => a.at - b.at);
}

export interface SweepRead { side: SetupSide; at: number; extreme: number; pool: InstitutionalSetupRead['pool'] }
/** Every sweep by the rules of steps 1 and 2. */
export const findSweeps = (bars: readonly Bar[], sameSession = true): SweepRead[] =>
  findInstitutionalSetups(bars, { sameSession }).map((s) => ({ side: s.side, at: s.sweep.at, extreme: s.sweep.extreme, pool: s.pool }));

// ------------------------------------------------------------- the steps in words

export const STEP_KEYS = ['bigger_picture', 'liquidity', 'sweep', 'strong_move', 'structure', 'gap', 'order_block', 'return'] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export const STEP_LABEL: Record<StepKey, string> = {
  bigger_picture: 'Bigger picture',
  liquidity: 'Liquidity',
  sweep: 'Sweep',
  strong_move: 'Strong move',
  structure: 'Break of structure',
  gap: 'Fair value gap',
  order_block: 'Order block',
  return: 'Return to the block',
};
export const REQUIRED_STEPS: readonly StepKey[] = STEP_KEYS.filter((k) => k !== 'gap');

/** What a step shows on a chart. Prices are left out where the reader may not see them. */
export interface SetupStep {
  key: StepKey;
  label: string;
  result: CheckWord;
  /** One plain sentence, without a price. */
  text: string;
  /** Candle open times, epoch ms: where it began and, for a stretch, where it ended. */
  at: number | null;
  to?: number;
  points?: number[];
  price?: number;
  top?: number;
  bottom?: number;
}

export const END_WORDS: Record<SetupEnd, string> = {
  sweep_low_broken: 'Price went past the end of the sweep.',
  no_strong_move: 'No strong move followed the sweep.',
  no_order_block: 'No candle the other way stood before the move.',
  no_structure_break: 'The move did not break structure.',
  returned_before_break: 'Price came back before structure broke.',
  block_broken: 'A candle closed through the order block.',
  session_over: 'The trading day ended first.',
  newer_sweep: 'A newer sweep took its place.',
};

/** The eight steps of a read, for the record, the watch list and the drawing. */
export function setupSteps(s: InstitutionalSetupRead, bigger: BiggerPicture | null): SetupStep[] {
  const long = s.side === 'long', low = long ? 'low' : 'high', under = long ? 'below' : 'above', over = long ? 'above' : 'below';
  const step = (key: StepKey, done: boolean, text: string, rest: Partial<SetupStep> = {}): SetupStep => ({ key, label: STEP_LABEL[key], result: done ? 'pass' : s.ended ? 'fail' : 'not_assessed', text, at: null, ...rest });
  const trend: Record<Trend, string> = { rising: 'rising', falling: 'falling', mixed: 'mixed', unknown: 'not clear yet' };
  return [
    {
      key: 'bigger_picture', label: STEP_LABEL.bigger_picture, result: bigger?.result ?? 'not_assessed', at: null,
      text: bigger ? `The 15-minute chart is ${trend[bigger.m15]}, the 1-hour chart is ${trend[bigger.h1]}, and price is ${bigger.place === null ? 'without a full range yet' : `in the ${bigger.place > 0.5 ? 'upper' : 'lower'} half of its range`}.` : 'The larger charts were not read.',
    },
    step('liquidity', true, s.pool.kind === 'equal' ? `${s.pool.at.length} ${low}s at nearly the same price. Stop orders may rest ${under} them.` : `The ${low} of the day before. Stop orders may rest ${under} it.`, { at: s.pool.at[0], points: s.pool.at, price: s.pool.price, to: s.sweep.at }),
    step('sweep', true, `Price traded ${under} those ${low}s and closed back ${over} them.`, { at: s.sweep.at, price: s.sweep.extreme }),
    step('strong_move', !!s.move, s.move ? `Price left fast, by more than ${RULEBOOK.moveAtr} usual candles.` : 'No strong move yet.', s.move ? { at: s.move.from, to: s.move.to } : {}),
    step('structure', !!s.structure, s.structure ? `A candle closed ${over} the last swing ${long ? 'high' : 'low'}.` : `No close ${over} the last swing ${long ? 'high' : 'low'} yet.`, s.structure ? { at: s.structure.swingAt, to: s.structure.at, price: s.structure.price } : {}),
    { ...step('gap', !!s.gap, s.gap ? 'The move left a gap between its first and third candle.' : 'The move left no gap. This step is not required.', s.gap ? { at: s.gap.at, top: s.gap.top, bottom: s.gap.bottom } : {}), ...(s.gap ? {} : { result: 'not_assessed' as const }) },
    step('order_block', !!s.block, s.block ? `The last ${long ? 'falling' : 'rising'} candle before the move.` : 'No order block yet.', s.block ? { at: s.block.at, top: s.block.top, bottom: s.block.bottom } : {}),
    step('return', s.returnedAt !== null, s.returnedAt !== null ? 'Price came back into the block for the first time.' : 'Price has not come back to the block.', s.returnedAt !== null ? { at: s.returnedAt } : {}),
  ];
}
