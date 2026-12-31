import type { Candle } from '@startova/types';
import { candleTime, type ChartDrawing, type DrawingDirection } from '@/lib/charts/drawings';

/**
 * The setup behind an agent's trade, and how it stands on a chart. Pure.
 *
 * Nothing is searched here: every place comes from the record the server kept when
 * the agent decided. A step whose candle is not on the chart is left out, never moved.
 */
export type SetupRef = { kind: 'order' | 'position' | 'intent' | 'brain'; id: string };
export interface SetupStep { key: string; label: string; result: 'pass' | 'fail' | 'not_assessed'; text: string; at: number | null; to?: number; points?: number[]; price?: number; top?: number; bottom?: number }
export interface Levels { entry: number; stop: number | null; target: number | null }
export interface ProofItem { key: string; group: 'institutions_day' | 'institutions_today' | 'indicators'; label: string; text: string; leans: 'long' | 'short' | null; available: boolean; asOf: string | null }
/** Mirrors `SetupView` in services/api/src/paper-execution/setup-record.ts. */
export interface SetupView {
  id: string; agent: string; strategy: string; symbol: string; timeframe: '5m' | '15m'; side: 'long' | 'short'; decidedAt: string; candleAt: string;
  /** False: this account sees when each step happened and no price of the agent. */
  prices: boolean;
  steps: SetupStep[];
  plan: Levels | null;
  contract: { symbol: string; optionType: 'CE' | 'PE'; strike: number; expiry: string; plan: Levels | null } | null;
  proof: { at: string; items: ProofItem[] } | null;
  live: { status: 'open' | 'closed'; quantity: number; entry: number | null; entryAt: string | null; stop: number | null; exit: number | null; exitAt: string | null; exitReason: string | null; realizedPnl: number | null } | null;
}
export type SetupAnswer = { status: 'ok'; setup: SetupView } | { status: 'none'; reason: string; text: string };

const REF = /^(order|position|intent|brain):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export function readSetupRef(value: string | null): SetupRef | null {
  const m = REF.exec(value ?? '');
  return m ? { kind: m[1]!.toLowerCase() as SetupRef['kind'], id: m[2]!.toLowerCase() } : null;
}
export const setupParam = (r: SetupRef): string => `${r.kind}:${r.id}`;

/** All shapes of an agent's setup carry this source, so they are replaced and cleared together. */
export const SETUP_SOURCE = 'agent-setup';

const bearing = (long: boolean): DrawingDirection => (long ? 'bullish' : 'bearish');

/** The bars of a chart by their time, in seconds. */
function clockOf(candles: readonly Candle[]) {
  const times = candles.map(candleTime), step = times.length > 1 ? Math.min(...times.slice(-6).map((t, i, all) => (i ? t - all[i - 1]! : Infinity))) : 300;
  /** The bar this instant belongs to; null when the chart does not reach it. */
  const bar = (ms: number | null | undefined): number | null => {
    if (ms === null || ms === undefined || !times.length) return null;
    const t = Math.floor(ms / 1000);
    if (t < times[0]! || t >= times.at(-1)! + step) return null;
    let lo = 0, hi = times.length - 1;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (times[mid]! <= t) lo = mid; else hi = mid - 1; }
    return lo;
  };
  return { times, bar, step };
}

/** The setup on the chart of the stock or index it was found on, in the order it happened. */
export function setupDrawings(s: SetupView, candles: readonly Candle[]): ChartDrawing[] {
  const { times, bar } = clockOf(candles), long = s.side === 'long', out: ChartDrawing[] = [];
  const own = (key: string, direction: DrawingDirection = 'neutral') => ({ id: `${SETUP_SOURCE}:${s.id}:${key}`, tag: 'study' as const, source: SETUP_SOURCE, direction });
  const decided = bar(Date.parse(s.candleAt));
  for (const p of s.steps) {
    const from = bar(p.at);
    if (p.result === 'fail' || from === null) continue;
    const to = bar(p.to), end = to ?? decided ?? from, side = bearing(long);
    if (!s.prices) {
      // The moment alone: a structure break is the candle that broke, not the swing before it.
      out.push({ kind: 'mark', ...own(p.key, side), time: times[p.key.startsWith('structure') ? end : from]!, label: p.label });
      continue;
    }
    if (p.top !== undefined && p.bottom !== undefined) { out.push({ kind: 'zone', ...own(p.key, p.key === 'gap' || p.key === 'orb_breakout' ? 'neutral' : side), startTime: times[from]!, endTime: times[Math.max(end, from)]!, top: p.top, bottom: p.bottom, label: p.label }); continue; }
    if (p.points && p.price !== undefined) {
      const dots = p.points.flatMap((t) => { const i = bar(t); return i === null ? [] : [{ time: times[i]!, price: p.price! }]; });
      out.push({ kind: 'dots', ...own(`${p.key}:turns`), points: dots });
      out.push({ kind: 'line', ...own(p.key), from: { time: times[from]!, price: p.price }, to: { time: times[end]!, price: p.price }, dashed: true, label: p.label });
      continue;
    }
    if (p.key === 'strong_move') continue; // the candles show it; a line over them would only cover it
    if (p.price !== undefined && end > from && p.key !== 'sweep') { out.push({ kind: 'line', ...own(p.key), from: { time: times[from]!, price: p.price }, to: { time: times[end]!, price: p.price }, dashed: true, label: p.label }); continue; }
    if (p.key === 'return') { out.push({ kind: 'note', ...own(p.key, side), time: times[from]!, price: long ? candles[from]!.low : candles[from]!.high, side: long ? 'below' : 'above', label: 'Return' }); continue; }
    const c = candles[from]!;
    out.push({ kind: 'ring', ...own(p.key, side), fromTime: times[from]!, toTime: times[from]!, top: c.high, bottom: c.low, label: p.label });
  }
  const here = !s.contract;
  if (s.plan) out.push(...box(own, bar, times, long, { ...s.plan, entry: (here ? s.live?.entry : null) ?? s.plan.entry }, s, here));
  else if (here) out.push(...ownFill(own, bar, times, s));
  return out;
}

/** The same trade on the chart of its contract: the position in the prices of the premium, and the moments of the setup. */
export function contractDrawings(s: SetupView, candles: readonly Candle[]): ChartDrawing[] {
  if (!s.contract) return [];
  const { times, bar } = clockOf(candles), out: ChartDrawing[] = [];
  const own = (key: string, direction: DrawingDirection = 'neutral') => ({ id: `${SETUP_SOURCE}:${s.id}:contract:${key}`, tag: 'study' as const, source: SETUP_SOURCE, direction });
  const taken = new Set<number>();
  for (const p of s.steps) {
    const i = bar(p.key.startsWith('structure') ? p.to ?? p.at : p.at);
    if (p.result === 'fail' || i === null || taken.has(i) || !/^(sweep|liquidity_pool_swept|structure|return|orb_breakout)/.test(p.key)) continue;
    taken.add(i);
    out.push({ kind: 'mark', ...own(p.key), time: times[i]!, label: p.label });
  }
  // A put is bought like a call, so on its own chart every contract position is a long one.
  if (s.contract.plan) out.push(...box(own, bar, times, true, { ...s.contract.plan, entry: s.live?.entry ?? s.contract.plan.entry }, s, true));
  else out.push(...ownFill(own, bar, times, s));
  return out;
}

type Own = (key: string, direction?: DrawingDirection) => { id: string; tag: 'study'; source: string; direction: DrawingDirection };
type BarOf = (ms: number | null | undefined) => number | null;

/** The long or short position: what it may win above its entry (below, for a short), what it may lose on the other side. */
function box(own: Own, bar: BarOf, times: readonly number[], long: boolean, plan: Levels, s: SetupView, traded: boolean): ChartDrawing[] {
  const from = bar(Date.parse(s.live?.entryAt ?? s.decidedAt)) ?? bar(Date.parse(s.decidedAt)) ?? bar(Date.parse(s.candleAt));
  if (from === null) return [];
  const exit = s.live?.exitAt ? bar(Date.parse(s.live.exitAt)) : null, startTime = times[from]!, endTime = exit === null ? null : times[Math.max(exit, from)]!;
  const out: ChartDrawing[] = [], word = positionName(long), held = traded && s.live?.status === 'open'; // the page names the entry of an open position itself
  if (plan.target !== null) out.push({ kind: 'zone', ...own('target', 'bullish'), nameFirst: true, startTime, endTime, top: Math.max(plan.target, plan.entry), bottom: Math.min(plan.target, plan.entry), label: `${word}, target ${price(plan.target)}${away(plan.target, plan.entry)}` });
  if (plan.stop !== null) out.push({ kind: 'zone', ...own('stop', 'bearish'), nameFirst: true, startTime, endTime, top: Math.max(plan.stop, plan.entry), bottom: Math.min(plan.stop, plan.entry), label: `Stop ${price(plan.stop)}${away(plan.stop, plan.entry)}` });
  out.push({ kind: 'level', ...own('entry'), nameFirst: true, price: plan.entry, fromTime: startTime, ...(held ? {} : { label: `${word}, entry ${price(plan.entry)}` }) });
  if (traded && s.live?.status === 'open' && s.live.stop !== null && plan.stop !== null && Math.abs(s.live.stop - plan.stop) > 0.01) out.push({ kind: 'level', ...own('stop-now', 'bearish'), price: s.live.stop, fromTime: startTime, dashed: true, label: `Stop now ${price(s.live.stop)}` });
  if (traded && exit !== null && s.live?.exit != null) out.push({ kind: 'note', ...own('exit'), time: times[exit]!, price: s.live.exit, side: 'above', label: `Closed at ${price(s.live.exit)}` });
  return out;
}

/** Without the agent's prices, the reader's own fill still stands on their chart. */
function ownFill(own: Own, bar: BarOf, times: readonly number[], s: SetupView): ChartDrawing[] {
  const from = bar(s.live?.entryAt ? Date.parse(s.live.entryAt) : null);
  return from === null || s.live?.entry == null ? [] : [{ kind: 'level', ...own('entry'), price: s.live.entry, fromTime: times[from]!, label: `Entry ${price(s.live.entry)}` }];
}

/** What the chart's own tool is called, so the box Tara draws and the box a person draws have one name. */
export const positionName = (long: boolean) => (long ? 'Long Position' : 'Short Position');
/** How far a level stands from the entry. */
const away = (level: number, entry: number) => (entry > 0 ? ` (${level >= entry ? '+' : '−'}${Math.abs(((level - entry) / entry) * 100).toFixed(1)}%)` : '');
/** What the trade could win for each rupee it risked; null when a level is missing or stands on the wrong side. */
export function reward(p: Levels | null, long: boolean): number | null {
  if (!p || p.stop === null || p.target === null) return null;
  const risk = long ? p.entry - p.stop : p.stop - p.entry, win = long ? p.target - p.entry : p.entry - p.target;
  return risk > 0 && win > 0 ? win / risk : null;
}
/** What stands on the chart, in one breath. Every number comes from the record, and only the ones this account may see. */
export function setupInWords(s: SetupView): string {
  const own = s.contract ? s.contract.plan : s.plan, long = s.contract ? true : s.side === 'long', entry = s.live?.entry ?? own?.entry ?? null;
  const on = s.contract ? `${s.symbol} ${s.contract.strike} ${s.contract.optionType}` : s.symbol, plan = own && entry !== null ? { ...own, entry } : null, ratio = reward(plan, long);
  const levels = plan
    ? [`entry ${price(plan.entry)}`, ...(plan.stop !== null ? [`stop ${price(plan.stop)}${away(plan.stop, plan.entry)}`] : []), ...(plan.target !== null ? [`target ${price(plan.target)}${away(plan.target, plan.entry)}`] : []), ...(ratio !== null ? [`risk and reward 1 to ${ratio.toFixed(2)}`] : [])].join(', ')
    : entry !== null ? `your entry ${price(entry)}` : null;
  const steps = s.steps.filter((p) => p.result === 'pass').map((p) => p.label);
  return [
    `This is the ${positionName(long)} on ${on} that ${s.agent} took${levels ? `: ${levels}` : ''}.${s.live?.status === 'closed' ? ' The trade is closed.' : ''}`,
    ...(s.prices ? [] : ['The agent’s own levels are not shown on this account.']),
    ...(steps.length ? [`What it saw before: ${steps.join(', ')}.${s.contract ? ` The setup itself is on ${s.symbol}, in the chart under this one.` : ''}`] : []),
    'Paper trade, no advice.',
  ].join(' ');
}
const price = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** From a little before the first step to a little after now or the exit, in epoch seconds. */
export function setupRange(s: SetupView, candles: readonly Candle[]): { from: number; to: number } | null {
  const { times, bar, step } = clockOf(candles), marks = [...s.steps.flatMap((p) => [p.at, ...(p.points ?? [])]), Date.parse(s.candleAt)].flatMap((t) => { const i = bar(t); return i === null ? [] : [i]; });
  if (!marks.length) return null;
  const last = times.length - 1, end = s.live?.exitAt ? bar(Date.parse(s.live.exitAt)) ?? last : last, first = Math.max(0, Math.min(...marks) - 12);
  // Room on the right: an open position runs on from its entry, which may be the newest bar.
  const want = end + Math.max(8, Math.round((end - first) * 0.35));
  return { from: times[first]!, to: times[Math.min(last, want)]! + Math.max(0, want - last) * step };
}
