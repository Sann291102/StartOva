import { analyseStructure, composeSnapshot, type MarketStructure } from '@startova/strategy-core';
import type { Candle } from '@startova/types';
import { MAX_SIGNAL_AGE_MS } from '../autonomous/signal-age';

/**
 * The audit of one agent decision, pure.
 *
 * It answers a question a profit figure cannot: was the decision wrong, or only the outcome?
 * So a decision is judged on what was known at that moment, in a fixed order, and the result
 * of the trade is looked at last. A losing trade that kept its rules on good data is no fault.
 */
export type Direction = 'long' | 'short';
export type CheckResult = 'pass' | 'fail' | 'not_assessed';

export interface MarketAt {
  symbol: string;
  /** Open time of the newest finished 15-minute bar at that moment. */
  barAt: string;
  close: number;
  fromOpenPct: number;
  /** Against the high and low of the first 30 minutes; null until they are over. */
  openingRange: 'above' | 'inside' | 'below' | null;
  structure: MarketStructure['state'];
  event: MarketStructure['eventDirection'];
  side: 'bullish' | 'bearish' | 'unclear';
}

export interface DecisionCase {
  id: string;
  path: 'zone' | 'index';
  at: string;
  symbol: string;
  /** The view on the market. A bought put is `short`, whatever the order book calls it. */
  direction: Direction;
  contract: string | null;
  strategy: string;
  ruleVersion: string | null;
  executed: boolean;
  refusedBy: { id: string; detail: string | null } | null;
  /** Open time of the candle it was decided on, and how old that was when it was acted on. */
  candleAt: string | null;
  candleAgeMinutes: number | null;
  regime: string | null;
  rules: Array<{ key: string; label: string; result: CheckResult; detail: string; gating: boolean }>;
  risk: Array<{ id: string; label: string; passed: boolean; detail: string }>;
  committee: { verdict: string; supporting: number; opposing: number; contributors: Array<{ id: string; stance: string; detail: string }> } | null;
  confidence: number | null;
  market: MarketAt | null;
  result: { plannedEntry: number | null; fill: number | null; exit: number | null; exitReason: string | null; pnl: number | null; r: number | null; minutes: number | null } | null;
}

export const DECISION_CLASSES = {
  refused: 'Not traded: a check refused it',
  'rule-violation': 'Traded although one of its own rules said no',
  'bad-input': 'Decided on old or missing data',
  'execution-fault': 'The decision was carried out wrongly',
  'evidence-ignored': 'Kept its rules, but most of the evidence it recorded pointed the other way',
  'sound-unfavourable': 'Sound decision, unfavourable outcome',
  'sound-favourable': 'Sound decision, favourable outcome',
  open: 'No outcome recorded',
} as const;
export type DecisionClass = keyof typeof DECISION_CLASSES;

/** The recorded checks that speak about direction. The others say how good the place is. */
export const DIRECTIONAL: ReadonlySet<string> = new Set(['vwap_side', 'sector_agrees', 'timeframes_agree']);
/** A record entry is read at most this long after its candle opened (`MAX_RECORD_CANDLE_AGE_MS`), a 15-minute bar at most two bars. */
const OLDEST = { zone: 12, index: MAX_SIGNAL_AGE_MS / 60_000 } as const;
/** From the open: the same 0.15 % the trend read of the agents uses. */
const MOVED_PCT = 0.15;
const OPENING_MINUTES = 30;
/** A stop that cost more than this many times the planned risk did not work as a stop. */
const WORST_STOP_R = 1.5;

/** The index at one moment, from its finished 15-minute bars. Later bars are never looked at. */
export function marketAt(symbol: string, bars: readonly Candle[], at: Date): MarketAt | null {
  const closed = bars.filter((c) => c.timestamp.getTime() + 15 * 60_000 <= at.getTime());
  if (closed.length < 10) return null;
  const s = composeSnapshot(symbol, closed as Candle[], null, { vix: null, breadthRatio: null, optionChain: null }, { interval: '15m', now: at });
  const last = closed.at(-1)!, today = s.sessionCandles, open = today[0]?.open;
  // Yesterday's last bar says nothing about today.
  if (!open || at.getTime() - last.timestamp.getTime() > 45 * 60_000) return null;
  const structure = analyseStructure(closed as Candle[]), fromOpenPct = Math.round((10_000 * (last.close - open)) / open) / 100;
  const ready = at.getTime() - today[0]!.timestamp.getTime() >= OPENING_MINUTES * 60_000, range = ready ? s.openingRange : null;
  const openingRange = !range ? null : last.close > range.high ? 'above' : last.close < range.low ? 'below' : 'inside';
  const votes = [fromOpenPct > MOVED_PCT ? 1 : fromOpenPct < -MOVED_PCT ? -1 : 0, openingRange === 'above' ? 1 : openingRange === 'below' ? -1 : 0, structure.eventDirection === 'bullish' ? 1 : structure.eventDirection === 'bearish' ? -1 : 0];
  const up = votes.filter((v) => v > 0).length, down = votes.filter((v) => v < 0).length;
  return { symbol, barAt: last.timestamp.toISOString(), close: last.close, fromOpenPct, openingRange, structure: structure.state, event: structure.eventDirection, side: up >= 2 && !down ? 'bullish' : down >= 2 && !up ? 'bearish' : 'unclear' };
}

export interface Weighed { supports: string[]; opposes: string[]; silent: string[] }
/** Everything recorded for and against the direction, in the words of the record. */
export function weigh(c: Pick<DecisionCase, 'rules' | 'direction' | 'market' | 'committee'>): Weighed {
  const out: Weighed = { supports: [], opposes: [], silent: [] };
  for (const r of c.rules) out[r.result === 'pass' ? 'supports' : r.result === 'fail' ? 'opposes' : 'silent'].push(`${r.label}: ${r.detail}`);
  if (c.market) out[c.market.side === 'unclear' ? 'silent' : (c.market.side === 'bullish') === (c.direction === 'long') ? 'supports' : 'opposes'].push(`${c.market.symbol} read ${c.market.side}, ${c.market.fromOpenPct}% from its open`);
  for (const m of c.committee?.contributors ?? []) if (m.stance === 'supports' || m.stance === 'opposes') out[m.stance].push(`${m.id}: ${m.detail}`);
  return out;
}

export function classify(c: DecisionCase): { class: DecisionClass; because: string[] } {
  if (!c.executed) return { class: 'refused', because: [c.refusedBy ? `${c.refusedBy.id}${c.refusedBy.detail ? `: ${c.refusedBy.detail}` : ''}` : 'No order was placed'] };

  const broken = [...c.rules.filter((r) => r.gating && r.result !== 'pass').map((r) => `${r.label} was ${r.result}: ${r.detail}`), ...c.risk.filter((r) => !r.passed).map((r) => `${r.label}: ${r.detail}`)];
  if (broken.length) return { class: 'rule-violation', because: broken };

  if (c.candleAgeMinutes === null || c.candleAt === null) return { class: 'bad-input', because: ['The candle it was decided on is not recorded'] };
  if (c.candleAgeMinutes > OLDEST[c.path] || c.candleAgeMinutes < 0) return { class: 'bad-input', because: [`Acted on ${c.candleAgeMinutes.toFixed(0)} minutes after its candle opened, ${OLDEST[c.path]} at most are allowed`] };

  const r = c.result;
  if (!r || r.fill === null) return { class: r?.exitReason ? 'execution-fault' : 'open', because: [r?.exitReason ? `Ended as ${r.exitReason} without a fill` : 'No fill recorded'] };
  if (r.exitReason === 'EMERGENCY') return { class: 'execution-fault', because: ['Closed by the emergency exit, not by a rule of the strategy'] };
  if (r.exitReason === 'STOP' && r.r !== null && r.r < -WORST_STOP_R) return { class: 'execution-fault', because: [`The stop cost ${r.r.toFixed(2)}R`] };

  const against = c.rules.filter((x) => DIRECTIONAL.has(x.key) && x.result === 'fail').map((x) => `${x.label}: ${x.detail}`);
  if (c.market && c.market.side !== 'unclear' && (c.market.side === 'bullish') !== (c.direction === 'long')) against.push(`${c.market.symbol} read ${c.market.side}, ${c.market.fromOpenPct}% from its open`);
  if (against.length >= 2) return { class: 'evidence-ignored', because: against };

  if (r.pnl === null) return { class: 'open', because: ['No result recorded'] };
  return { class: r.pnl >= 0 ? 'sound-favourable' : 'sound-unfavourable', because: [`Rules kept, data current, ${against.length ? 'one directional check' : 'no directional check'} against it`] };
}

// --- a day -------------------------------------------------------------------

export interface AuditSummary {
  decisions: number;
  executed: Record<Direction, number>;
  refused: Record<Direction, number>;
  classes: Partial<Record<DecisionClass, number>>;
  /** How often each recorded check agreed with the trades that were taken. */
  checks: Array<{ key: string; label: string; gating: boolean; long: { pass: number; fail: number }; short: { pass: number; fail: number } }>;
  /** Decisions per quarter of an hour, Indian time. */
  buckets: Array<{ from: string; longTaken: number; shortTaken: number; longRefused: number; shortRefused: number; market: MarketAt['side'] | null; fromOpenPct: number | null }>;
  refusals: Array<{ id: string; count: number; first: string }>;
  lastEntry: string | null;
  pnl: Record<Direction, number>;
  /** The same day without the trades that most recorded evidence spoke against. A count of what was, not a tested rule. */
  without: { removed: number; pnlOfRemoved: number; kept: number; pnlOfKept: number };
}

const IST = 330 * 60_000;
export const istClock = (iso: string) => new Date(Date.parse(iso) + IST).toISOString().slice(11, 16);
const quarter = (iso: string) => { const [h, m] = istClock(iso).split(':').map(Number) as [number, number]; return `${String(h).padStart(2, '0')}:${String(m - (m % 15)).padStart(2, '0')}`; };
const cents = (n: number) => Math.round(n * 100) / 100;

export function summarise(cases: readonly DecisionCase[]): AuditSummary {
  const s: AuditSummary = { decisions: cases.length, executed: { long: 0, short: 0 }, refused: { long: 0, short: 0 }, classes: {}, checks: [], buckets: [], refusals: [], lastEntry: null, pnl: { long: 0, short: 0 }, without: { removed: 0, pnlOfRemoved: 0, kept: 0, pnlOfKept: 0 } };
  const buckets = new Map<string, AuditSummary['buckets'][number]>(), checks = new Map<string, AuditSummary['checks'][number]>(), refusals = new Map<string, AuditSummary['refusals'][number]>();
  for (const c of [...cases].sort((a, b) => a.at.localeCompare(b.at))) {
    const { class: kind } = classify(c), from = quarter(c.at), long = c.direction === 'long';
    s.classes[kind] = (s.classes[kind] ?? 0) + 1;
    const b = buckets.get(from) ?? { from, longTaken: 0, shortTaken: 0, longRefused: 0, shortRefused: 0, market: null, fromOpenPct: null };
    if (c.market) { b.market = c.market.side; b.fromOpenPct = c.market.fromOpenPct; }
    if (c.executed) b[long ? 'longTaken' : 'shortTaken']++; else b[long ? 'longRefused' : 'shortRefused']++;
    buckets.set(from, b);
    if (!c.executed) {
      s.refused[c.direction]++;
      const id = c.refusedBy?.id ?? 'not recorded', r = refusals.get(id) ?? { id, count: 0, first: c.at };
      r.count++;
      refusals.set(id, r);
      continue;
    }
    s.executed[c.direction]++;
    s.lastEntry = c.at;
    const pnl = c.result?.pnl ?? 0;
    s.pnl[c.direction] = cents(s.pnl[c.direction] + pnl);
    if (kind === 'evidence-ignored') { s.without.removed++; s.without.pnlOfRemoved = cents(s.without.pnlOfRemoved + pnl); } else { s.without.kept++; s.without.pnlOfKept = cents(s.without.pnlOfKept + pnl); }
    for (const r of c.rules) {
      if (r.result === 'not_assessed') continue;
      const k = checks.get(r.key) ?? { key: r.key, label: r.label, gating: r.gating, long: { pass: 0, fail: 0 }, short: { pass: 0, fail: 0 } };
      k[c.direction][r.result]++;
      checks.set(r.key, k);
    }
  }
  s.buckets = [...buckets.values()].sort((a, b) => a.from.localeCompare(b.from));
  s.checks = [...checks.values()].sort((a, b) => Number(b.gating) - Number(a.gating) || a.key.localeCompare(b.key));
  s.refusals = [...refusals.values()].sort((a, b) => b.count - a.count);
  return s;
}
