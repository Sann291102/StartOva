import {
  REQUIRED_STEPS, RULEBOOK, biggerPicture, findInstitutionalSetups, findOrderBlocks, indiaDay, planSetup,
  type Bar, type SetupSide, type StepKey,
} from '@startova/strategy-core';
import { CHARGES_RATE } from '../sim/order.service';

/**
 * The test of the institutional rules on past 5-minute candles. Pure.
 *
 * Every doubt is decided against the trade: entry at the OPEN of the candle after
 * the return, a candle that spans stop and target is a stop, a gap past the stop
 * fills at the open, and charges and half the spread are paid both ways.
 */

/** Half of the spread the paper engine assumes when the feed names none. */
export const HALF_SPREAD = 0.0005;
/** Minute of the day in India: no entry from here on, and everything is closed. */
export const LAST_ENTRY = 14 * 60 + 45;
export const SQUARE_OFF = 15 * 60 + 10;
/** Closed test trades before a result may be trusted: the number the zone agent's book uses. */
export const MIN_TRADES = 200;
/** The newest part of the days is kept unseen: a result has to hold there too. */
const UNSEEN_SHARE = 0.4;
const RANDOM_PER_TRADE = 20;

export type SimResult = 'target' | 'stop' | 'session_end' | 'open';
export interface SimTrade { symbol: string; side: SetupSide; day: string; at: number; result: SimResult; r: number }

export const minuteOfDay = (t: number): number => Math.floor(((t + 330 * 60_000) % 86_400_000) / 60_000);

/** What a position opened at the open of candle `from` came to, in R after costs. */
export function simulate(bars: readonly Bar[], from: number, side: SetupSide, stop: number, target: number): { result: SimResult; r: number; exit: number; exitAt: number } | null {
  const first = bars[from];
  if (!first) return null;
  const entry = first.o, sign = side === 'long' ? 1 : -1, risk = sign * (entry - stop);
  if (!(risk > 0)) return null;
  const done = (result: SimResult, exit: number, exitAt: number) => ({ result, exit, exitAt, r: (sign * (exit - entry) - (entry + exit) * (CHARGES_RATE + HALF_SPREAD)) / risk });
  const day = indiaDay(first.t);
  let last = first;
  for (let i = from; i < bars.length; i++) {
    const b = bars[i];
    if (indiaDay(b.t) !== day) return done('session_end', last.c, last.t);
    if (minuteOfDay(b.t) >= SQUARE_OFF) return done('session_end', b.o, b.t);
    if (i > from && sign * (b.o - stop) <= 0) return done('stop', b.o, b.t);
    if (side === 'long' ? b.l <= stop : b.h >= stop) return done('stop', stop, b.t);
    if (side === 'long' ? b.h >= target : b.l <= target) return done('target', target, b.t);
    last = b;
  }
  return done('open', last.c, last.t);
}

/** One way to trade the candles: the full setup, or the setup with one required step left out. */
export type Variant = 'full' | 'bigger_picture' | 'sweep' | 'structure' | 'return';

interface Entry { side: SetupSide; at: number; plan: { stop: number; target: number }; index: number }

/** Candles the larger charts are read from: eight sessions. */
const PICTURE_BARS = 600;

function entriesOf(bars: readonly Bar[], variant: Variant): Entry[] {
  const index = new Map(bars.map((b, i) => [b.t, i]));
  const out: Entry[] = [];
  const add = (side: SetupSide, seenAt: number, s: { sweep: { at: number; extreme: number }; atr: number }, picture: boolean) => {
    const seen = index.get(seenAt)!, i = seen + 1, next = bars[i];
    if (!next || indiaDay(next.t) !== indiaDay(seenAt) || minuteOfDay(next.t) >= LAST_ENTRY) return;
    if (picture && biggerPicture(bars.slice(Math.max(0, seen + 1 - PICTURE_BARS), seen + 1), side).result !== 'pass') return;
    const p = planSetup({ side, ...s }, next.o);
    if (p.ok) out.push({ side, at: next.t, plan: p.plan, index: i });
  };
  if (variant === 'sweep') {
    for (const z of findOrderBlocks(bars)) {
      if (z.returnedAt === null || indiaDay(z.returnedAt) !== indiaDay(z.at) || (z.brokenAt !== null && z.brokenAt <= z.returnedAt)) continue;
      add(z.side, z.returnedAt, { sweep: { at: z.at, extreme: z.side === 'long' ? z.bottom : z.top }, atr: z.atr }, true);
    }
    return out;
  }
  for (const s of findInstitutionalSetups(bars, variant === 'structure' ? { without: 'structure' } : {})) {
    if (variant === 'return') { if (s.structure) add(s.side, s.structure.at, s, true); continue; }
    if (s.returnedAt !== null) add(s.side, s.returnedAt, s, variant !== 'bigger_picture');
  }
  return out;
}

/** The trades one stock would have given, one position at a time. */
export function tradesOf(symbol: string, bars: readonly Bar[], variant: Variant = 'full'): Array<SimTrade & { risk: number; index: number }> {
  const out: Array<SimTrade & { risk: number; index: number }> = [];
  let busy = -Infinity;
  for (const e of entriesOf(bars, variant).sort((a, b) => a.at - b.at)) {
    if (e.at <= busy) continue;
    const t = simulate(bars, e.index, e.side, e.plan.stop, e.plan.target);
    if (!t || t.result === 'open') continue;
    busy = t.exitAt;
    out.push({ symbol, side: e.side, day: indiaDay(e.at), at: e.at, result: t.result, r: t.r, risk: Math.abs(bars[e.index].o - e.plan.stop), index: e.index });
  }
  return out;
}

/** Repeatable numbers, so the same candles always give the same test. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** The same side, stop and target distance as each real trade, entered at random moments of the same stock. */
export function randomTrades(symbol: string, bars: readonly Bar[], real: ReturnType<typeof tradesOf>, next: () => number): SimTrade[] {
  const usable = bars.flatMap((b, i) => (minuteOfDay(b.t) < LAST_ENTRY ? [i] : []));
  const out: SimTrade[] = [];
  if (usable.length === 0) return out;
  for (const t of real) for (let n = 0; n < RANDOM_PER_TRADE; n++) {
    const i = usable[Math.floor(next() * usable.length)], o = bars[i].o, sign = t.side === 'long' ? 1 : -1;
    const s = simulate(bars, i, t.side, o - sign * t.risk, o + sign * RULEBOOK.rewardR * t.risk);
    if (s && s.result !== 'open') out.push({ symbol, side: t.side, day: indiaDay(bars[i].t), at: bars[i].t, result: s.result, r: s.r });
  }
  return out;
}

export interface Tally { trades: number; winners: number; averageR: number | null; /** Half-width of the usual 95% range of the average. */ plusMinus: number | null; targets: number; stops: number }
/** Sums that can be added up stock by stock, so no list of every trade has to be kept. */
export class Sum {
  n = 0; private s = 0; private q = 0; private wins = 0; private targets = 0; private stops = 0;
  add(t: Pick<SimTrade, 'r' | 'result'>): void { this.n += 1; this.s += t.r; this.q += t.r * t.r; if (t.r > 0) this.wins += 1; if (t.result === 'target') this.targets += 1; if (t.result === 'stop') this.stops += 1; }
  tally(): Tally {
    const mean = this.n ? this.s / this.n : null;
    const sd = this.n > 1 ? Math.sqrt(Math.max(0, (this.q - this.n * mean! * mean!) / (this.n - 1))) : null;
    return { trades: this.n, winners: this.wins, averageR: mean, plusMinus: sd === null ? null : (1.96 * sd) / Math.sqrt(this.n), targets: this.targets, stops: this.stops };
  }
}

const DROPPED: ReadonlyArray<{ variant: Exclude<Variant, 'full'>; steps: StepKey[]; label: string }> = [
  { variant: 'bigger_picture', steps: ['bigger_picture'], label: 'Bigger picture' },
  { variant: 'sweep', steps: ['liquidity', 'sweep'], label: 'Liquidity and sweep' },
  { variant: 'structure', steps: ['structure'], label: 'Break of structure' },
  { variant: 'return', steps: ['order_block', 'return'], label: 'Waiting for the return' },
];

export interface MeasureReport {
  days: { from: string; to: string; unseenFrom: string } | null;
  all: Tally; earlier: Tally; unseen: Tally; random: Tally;
  without: Array<{ steps: StepKey[]; label: string; tally: Tally; helps: boolean | null }>;
  conditions: Array<{ key: 'enough' | 'above_zero' | 'beats_random' | 'steps_help'; label: string; passed: boolean }>;
  passed: boolean;
}

/** Adds one stock after the other, then judges. The candles of a stock are let go once they are added. */
export class Measurement {
  private readonly full: SimTrade[] = [];
  private readonly random = new Sum();
  private readonly dropped = new Map<Variant, Sum>(DROPPED.map((d) => [d.variant, new Sum()]));
  private readonly days = new Set<string>();
  private readonly next = seeded(20261228);

  /** The work of one stock in slices, so a server can answer others in between. */
  *slices(symbol: string, bars: readonly Bar[]): Generator<void> {
    for (const b of bars) this.days.add(indiaDay(b.t));
    const real = tradesOf(symbol, bars);
    for (const { risk: _risk, index: _index, ...t } of real) this.full.push(t);
    for (const t of randomTrades(symbol, bars, real, this.next)) this.random.add(t);
    yield;
    for (const d of DROPPED) { for (const t of tradesOf(symbol, bars, d.variant)) this.dropped.get(d.variant)!.add(t); yield; }
  }
  add(symbol: string, bars: readonly Bar[]): void { for (const _ of this.slices(symbol, bars)); }

  report(): MeasureReport {
    const days = Array.from(this.days).sort();
    const unseenFrom = days[Math.min(days.length - 1, Math.floor(days.length * (1 - UNSEEN_SHARE)))];
    const [all, earlier, unseen] = [new Sum(), new Sum(), new Sum()];
    for (const t of this.full) { all.add(t); (t.day >= unseenFrom ? unseen : earlier).add(t); }
    const a = all.tally(), u = unseen.tally(), rnd = this.random.tally();
    const without = DROPPED.map((d) => {
      const tally = this.dropped.get(d.variant)!.tally();
      return { steps: d.steps, label: d.label, tally, helps: a.averageR === null || tally.averageR === null ? null : a.averageR > tally.averageR };
    });
    const conditions: MeasureReport['conditions'] = [
      { key: 'enough', label: `At least ${MIN_TRADES} closed test trades`, passed: a.trades >= MIN_TRADES },
      { key: 'above_zero', label: 'Above zero after all costs, on days that were kept unseen', passed: (u.averageR ?? -1) > 0 },
      { key: 'beats_random', label: 'Better than entries at random moments', passed: a.averageR !== null && rnd.averageR !== null && a.averageR > rnd.averageR },
      { key: 'steps_help', label: 'Every required step makes the result better', passed: without.every((w) => w.helps === true) },
    ];
    return { days: days.length ? { from: days[0], to: days[days.length - 1], unseenFrom } : null, all: a, earlier: earlier.tally(), unseen: u, random: rnd, without, conditions, passed: conditions.every((c) => c.passed) };
  }
}

/** Steps the test can leave out. The strong move defines the block, so it cannot be judged alone. */
export const JUDGED_STEPS: readonly StepKey[] = REQUIRED_STEPS.filter((k) => DROPPED.some((d) => d.steps.includes(k)));
