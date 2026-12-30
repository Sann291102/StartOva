import type { Candle } from '@startova/types';
import { candleTime, type ChartDrawing, type DrawingDirection } from './drawings';
import type { FairValueGap } from './fvg';
import type { LevelZone } from './levels';
import { FALSE_BARS } from './levels';
import { METHOD_VERSION, ruleFor } from './methods';
import type { DrawingEnd, DrawingFacts, DrawingPoint } from './studies/kit';
import { plural, price } from './studies/kit';

/**
 * The record behind every drawing Tara makes: which bars it stands on, the rule that found
 * it, what would end it, and what became of it.
 *
 * The finder writes it at the moment it draws, from the numbers it measured with. "Why did
 * you draw this?" is answered from here, by code: a language model may put the answer into
 * other words, and has no way to add a level or a bar.
 */
export interface DrawingRecord {
  id: string;
  seriesKey: string;
  symbol: string;
  venue: string | null;
  timeframe: string;
  /** Which part of the app drew it, and the study: `chart-studies/bos`. */
  agent: 'chart-studies';
  source: string;
  type: string;
  direction: DrawingDirection;
  shapes: string[];
  points: DrawingPoint[];
  /** From the first bar it stands on to the one that settled it, in epoch seconds. */
  startTime: number;
  settledAt: number;
  confirmation: { by: DrawingFacts['settledBy']; status: 'confirmed' | 'forming' };
  /** An order, never a percentage: nothing here was tested as a forecast. */
  evidence: 'strong' | 'medium' | 'weak' | 'observed';
  method: { version: string; rule: string };
  seen: string[];
  ends: DrawingEnd[];
  /** When it was first drawn, and the newest finished bar at that moment. */
  detectedAt: string;
  dataAsOf: string;
  /** Set once it is off the chart. */
  gone?: { at: string; why: string };
}

/** What later bars did to it. Worked out anew for every question, never stored as true. */
export interface Verdict {
  status: 'stands' | 'over' | 'used' | 'passed';
  end?: DrawingEnd;
  /** The bar that decided it. */
  bar?: { time: number; close: number };
}

export interface ChartIdentity { seriesKey: string; symbol: string; venue: string | null; timeframe: string }

const dayBars = (candles: readonly Candle[]) => candles.length > 1 && candles[1]!.timestamp.getTime() - candles[0]!.timestamp.getTime() >= 20 * 3_600_000;
/** The time of a bar the way the chart writes it: Indian time, without a clock on daily bars. */
export function whenAt(time: number, candles: readonly Candle[]): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(dayBars(candles) ? {} : { hour: '2-digit', minute: '2-digit', hour12: false }) }).format(new Date(time * 1000));
}

// --- making ------------------------------------------------------------------

/** One record per finding. A drawing whose finder states no facts gets one from its own shapes and sentence. */
export function toRecords(chart: ChartIdentity, source: string, name: string, facts: readonly DrawingFacts[] | undefined, drawings: readonly ChartDrawing[], candles: readonly Candle[], said: { say: string; steps: readonly string[] }, now: Date): DrawingRecord[] {
  const last = candles.at(-1);
  if (!drawings.length || !last) return [];
  const all: readonly DrawingFacts[] = facts?.length ? facts : [plainFacts(name, drawings, candleTime(last), said.say)];
  return all.map((f) => {
    const startTime = Math.min(f.settledAt, ...f.points.map((p) => p.time));
    return {
      id: `${chart.seriesKey}#${source}:${f.type}:${startTime}:${f.points.at(0)?.price ?? 0}`,
      ...chart, agent: 'chart-studies', source, type: f.type, direction: f.direction, shapes: f.shapes, points: f.points, startTime, settledAt: f.settledAt,
      confirmation: { by: f.settledBy, status: f.settledBy === 'open' ? 'forming' : 'confirmed' },
      evidence: f.strength ?? 'observed',
      method: { version: METHOD_VERSION, rule: ruleFor(f.type) ?? sentence(said.steps[0]) },
      seen: f.seen, ends: f.ends, detectedAt: now.toISOString(), dataAsOf: last.timestamp.toISOString(),
    };
  });
}

const sentence = (s = '') => s && (/[.!?]$/.test(s) ? s : `${s}.`);

function plainFacts(name: string, drawings: readonly ChartDrawing[], last: number, say: string): DrawingFacts {
  const points = drawings.flatMap((d): DrawingPoint[] => {
    const role = d.label?.replace(/\s[\d,.]+$/, '') || name;
    switch (d.kind) {
      case 'level': return [{ role, price: d.price, time: d.fromTime }];
      case 'line': return [{ role: `${role}, start`, ...d.from }, { role: `${role}, end`, ...d.to }];
      case 'zone': return [{ role: `${role}, top`, price: d.top, time: d.startTime }, { role: `${role}, bottom`, price: d.bottom, time: d.startTime }];
      case 'note': return [{ role, price: d.price, time: d.time }];
      default: return [];
    }
  }).filter((p, i, all) => all.findIndex((q) => q.price === p.price && q.time === p.time) === i).slice(0, 8);
  return { type: name, direction: drawings[0]!.direction, shapes: drawings.map((d) => d.id), points, settledAt: last, settledBy: 'shape', seen: [say], ends: [] };
}

/** A gap as facts. Price that reaches into it uses it, price that comes through all of it ends it. */
export function gapFacts(gap: FairValueGap, shapes: string[]): DrawingFacts {
  const up = gap.direction === 'bullish', side = up ? 'below' as const : 'above' as const;
  return {
    type: 'Fair value gap', direction: gap.direction, shapes, settledAt: gap.formedAt, settledBy: 'gap',
    points: [{ role: up ? 'Low of the third bar' : 'Low of the first bar', price: gap.top, time: up ? gap.formedAt : gap.startTime }, { role: up ? 'High of the first bar' : 'High of the third bar', price: gap.bottom, time: up ? gap.startTime : gap.formedAt }],
    seen: [`A fast ${up ? 'rise' : 'fall'} left ${price(gap.top - gap.bottom)} between them that no bar traded in at the time`],
    ends: [{ side, price: up ? gap.bottom : gap.top, by: 'touch', makes: 'over' }, { side, price: up ? gap.top : gap.bottom, by: 'touch', makes: 'used' }],
  };
}

/** A support or resistance zone as facts: the visits it stands on. */
export function levelFacts(z: LevelZone, shapes: string[], candles: readonly Candle[]): DrawingFacts {
  const time = (bar: number) => candleTime(candles[bar]!), up = z.side === 'support';
  return {
    type: z.brokenAt === null ? (up ? 'Support' : 'Resistance') : up ? 'Breakdown' : 'Breakout', direction: z.brokenAt !== null ? 'neutral' : up ? 'bullish' : 'bearish', shapes,
    settledAt: z.brokenAt !== null ? time(z.brokenAt) : time(z.turns.at(-1)?.bar ?? z.from), settledBy: z.brokenAt !== null ? 'close-beyond' : z.turns.length ? 'visits' : 'open',
    points: [{ role: 'Top of the zone', price: z.top, time: time(z.from) }, { role: 'Bottom of the zone', price: z.bottom, time: time(z.from) }, ...z.turns.slice(-4).map((t) => ({ role: `Turned ${up ? 'up' : 'down'}`, price: t.price, time: time(t.bar) }))],
    seen: [z.turns.length ? `Price turned there ${plural(z.turns.length, 'time')}` : `It holds the ${up ? 'lowest' : 'highest'} price on screen, and price has not moved away from it yet`, ...(z.falseBreaks ? [`${plural(z.falseBreaks, 'close')} went beyond it and came back`] : []), ...(z.was ? [`It was ${z.was} before price closed through it`] : [])],
    ends: z.brokenAt !== null ? [{ side: up ? 'above' : 'below', price: up ? z.top : z.bottom, by: 'close', makes: 'over' }] : [{ side: up ? 'below' : 'above', price: up ? z.bottom : z.top, by: 'close', hold: FALSE_BARS, makes: 'over' }],
    strength: z.strength,
  };
}

// --- judging -----------------------------------------------------------------

const edgeAt = (end: DrawingEnd, bar: number, candles: readonly Candle[]): number => {
  if (!end.line) return end.price;
  const at = (time: number) => candles.findIndex((c) => candleTime(c) === time), a = at(end.line.a.time), b = at(end.line.b.time);
  return a < 0 || b <= a ? end.price : end.line.a.price + ((end.line.b.price - end.line.a.price) * (bar - a)) / (b - a);
};

/** Read the finished bars after it, and say if it still counts. What ends it goes before what only uses it. */
export function judge(record: Pick<DrawingRecord, 'ends' | 'settledAt'>, candles: readonly Candle[]): Verdict {
  const from = candles.findIndex((c) => candleTime(c) > record.settledAt);
  if (from < 0) return { status: 'stands' };
  const beyond = (end: DrawingEnd, i: number) => {
    const c = candles[i]!, edge = edgeAt(end, i, candles), v = end.by === 'close' ? c.close : end.side === 'above' ? c.high : c.low;
    return end.side === 'above' ? (end.by === 'close' ? v > edge : v >= edge) : end.by === 'close' ? v < edge : v <= edge;
  };
  let soft: Verdict | null = null;
  for (let i = from; i < candles.length; i++) {
    for (const end of record.ends) {
      if (!beyond(end, i)) continue;
      // A close that the next bars take back is a false one, by the rule of the levels.
      if (end.hold && candles.slice(i + 1, i + 1 + end.hold).some((_, k) => !beyond(end, i + 1 + k))) continue;
      const verdict: Verdict = { status: end.makes, end, bar: { time: candleTime(candles[i]!), close: candles[i]!.close } };
      if (end.makes === 'over') return verdict;
      soft ??= verdict;
    }
  }
  return soft ?? { status: 'stands' };
}

/** "a bar closed at 24,410, below 24,430, on 24 Dec, 11:15". */
export function verdictInWords({ status, end, bar }: Verdict, candles: readonly Candle[]): string {
  if (status === 'stands' || !end || !bar) return '';
  const edge = price(edgeAt(end, Math.max(0, candles.findIndex((c) => candleTime(c) === bar.time)), candles)), at = whenAt(bar.time, candles);
  return end.by === 'close' ? `a bar closed at ${price(bar.close)}, ${end.side} ${edge}, on ${at}` : `price reached ${edge} again on ${at}`;
}

/** What the finished bars after a moment did, without a word on what comes next. */
export function since(time: number, candles: readonly Candle[]): string {
  const later = candles.filter((c) => candleTime(c) > time);
  if (!later.length) return 'No bar has finished since.';
  return `${later.length === 1 ? 'One bar has' : `${later.length} bars have`} finished since: highest ${price(Math.max(...later.map((c) => c.high)))}, lowest ${price(Math.min(...later.map((c) => c.low)))}, last close ${price(later.at(-1)!.close)}.`;
}

// --- the list ----------------------------------------------------------------

/** The most that is kept. The oldest that are off the chart go first. */
const MOST = 80;

/**
 * Put new findings of one study in, and close what they replace. A record that is found
 * again keeps the moment it was first drawn. One that is not is told why it went: because
 * bars ended it, or because the newer reading took its place.
 */
export function withDrawn(list: readonly DrawingRecord[], chart: ChartIdentity, source: string, next: readonly DrawingRecord[], candles: readonly Candle[], now: Date): DrawingRecord[] {
  const live = (r: DrawingRecord) => !r.gone && r.seriesKey === chart.seriesKey && r.source === source;
  const kept = list.flatMap((r): DrawingRecord[] => {
    if (!live(r)) return [r];
    if (next.some((n) => n.id === r.id)) return [];
    const why = verdictInWords(judge(r, candles), candles);
    return [{ ...r, gone: { at: now.toISOString(), why: why ? `Later ${why}. So I left it out when I looked again` : 'I looked again and a newer reading took its place' } }];
  });
  return trim([...kept, ...next.map((n) => ({ ...n, detectedAt: list.find((r) => live(r) && r.id === n.id)?.detectedAt ?? n.detectedAt }))]);
}

/** Close the records of drawings that were taken off. Without sources, all of this chart. */
export function withRemoved(list: readonly DrawingRecord[], seriesKey: string, sources: readonly string[] | null, why: string, now: Date): DrawingRecord[] {
  return list.map((r) => (r.gone || r.seriesKey !== seriesKey || (sources && !sources.includes(r.source)) ? r : { ...r, gone: { at: now.toISOString(), why } }));
}

function trim(list: DrawingRecord[]): DrawingRecord[] {
  let extra = list.length - MOST;
  return extra <= 0 ? list : list.filter((r) => !(r.gone && extra-- > 0)).slice(-MOST);
}

/** The records whose shapes are on this chart now. */
export const onChartNow = (list: readonly DrawingRecord[], seriesKey: string, drawings: readonly ChartDrawing[]): DrawingRecord[] => {
  const ids = new Set(drawings.map((d) => d.id));
  return list.filter((r) => !r.gone && r.seriesKey === seriesKey && r.shapes.some((id) => ids.has(id)));
};

// --- telling -----------------------------------------------------------------

const list = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
const STATUS = { stands: 'It still counts', over: 'It no longer counts', used: 'Price has been back to it', passed: 'A later bar went beyond it' } as const;
const EVIDENCE = { strong: 'I call it strong', medium: 'I call it medium', weak: 'I call it weak', observed: '' } as const;

/** Why one drawing is there: the bars, the rule, what happened since, and what would end it. */
export function explainRecord(r: DrawingRecord, candles: readonly Candle[]): string {
  const verdict = judge(r, candles), ends = r.ends.find((e) => e.makes === 'over'), way = r.direction === 'neutral' ? '' : ` (${r.direction})`;
  // A finder that states no rule of its own only measured the bars up to that moment.
  const measured = r.confirmation.by === 'shape' && !r.ends.length;
  const last = candles.length - 1, other = r.ends.filter((e) => e.makes === 'over' && e !== ends);
  return [
    `**${r.type}${way}.** It stands on ${list(r.points.slice(0, 5).map((p) => `${lower(p.role)} ${price(p.price)} on ${whenAt(p.time, candles)}`))}.`,
    r.seen.length ? `${r.seen.join('. ')}.`.replace(/\.\.$/, '.') : '',
    `How I find it: ${r.method.rule}`,
    r.confirmation.status === 'forming' ? 'It is not confirmed yet: later bars can still change it.' : measured ? `I measured it on the finished bars up to ${whenAt(r.settledAt, candles)}. ${since(r.settledAt, candles)}` : `It was confirmed on ${whenAt(r.settledAt, candles)}. ${since(r.settledAt, candles)}`,
    EVIDENCE[r.evidence] ? `${EVIDENCE[r.evidence]} by the number of turns, not by a chance of holding.` : '',
    r.gone ? `It is off the chart. ${r.gone.why}.` : measured ? '' : `${STATUS[verdict.status]}${verdict.status === 'stands' ? '' : `: ${verdictInWords(verdict, candles)}`}.`,
    !r.gone && verdict.status !== 'over' && ends ? `${ends.by === 'close' ? 'A close' : 'A price'} ${ends.side} ${price(edgeAt(ends, last, candles))}${other[0] ? ` or ${other[0].side} ${price(edgeAt(other[0], last, candles))}` : ''} would end this reading.` : '',
  ].filter(Boolean).join(' ');
}
const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);
