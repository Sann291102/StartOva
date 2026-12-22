import { evaluateCompliance } from '../../ai/compliance/compliance.rules';
import { atr, breaks, fairValueGaps, levels, PIVOT_WINDOW, swingPivots, sweeps, zones, type Candle } from '../../workstation/structure-engine';
import type { ChartAnnotation } from '../curriculum/types';

/**
 * Learning v2 historical examples (Task 4D, 2026-12-22).
 *
 * A lesson's idea shown on REAL past candles from the stored record (the
 * `Candle` table, source `dhan` only), found by the same detectors the
 * Intelligence structure engine uses. Nothing here invents a bar: when the
 * stored candles hold no clear example, the answer is "none found", never a
 * made-up chart. The synthetic illustrations stay the lesson's teaching
 * charts; these are labelled "Historical" with symbol, exchange, timeframe,
 * dates and source, and they describe what already happened, never what to
 * do or what price will do next.
 *
 * Pure: the service loads the candles and caches the result.
 */

export const EXAMPLE_RULES_VERSION = 'learning-examples-v1';

/** Where a bar may come from. Simulated or unknown sources never reach a lesson. */
export const REAL_SOURCES: ReadonlySet<string> = new Set(['dhan']);

export type Timeframe = '1d' | '15m';

export interface HistoricalSeries {
  symbol: string;
  name: string;
  exchange: string;
  timeframe: Timeframe;
  source: string;
  /** Oldest first. */
  bars: Candle[];
}

export type ExampleKind = 'candle-anatomy' | 'candle-pattern' | 'levels' | 'swings' | 'break' | 'gap' | 'zone' | 'sweep';

/** Which lessons get a historical example, and of what. Lessons not listed have none. */
export const LESSON_EXAMPLE_KIND: Readonly<Record<string, ExampleKind>> = {
  'candlestick-anatomy': 'candle-anatomy',
  'candlestick-patterns': 'candle-pattern',
  'support-resistance': 'levels',
  'trend-basics': 'swings',
  'market-structure': 'break',
  liquidity: 'sweep',
  'smc-framework': 'break',
  'order-blocks': 'zone',
  'fair-value-gaps': 'gap',
};

export interface HistoricalExample {
  synthetic: false;
  kind: ExampleKind;
  symbol: string;
  name: string;
  exchange: string;
  timeframe: Timeframe;
  source: string;
  /** Open time of the first and last candle shown, ISO. */
  from: string;
  to: string;
  title: string;
  caption: string;
  /** How the detector found it, one plain line each. */
  working: string[];
  candles: Array<{ t: number; o: number; h: number; l: number; c: number }>;
  annotations: ChartAnnotation[];
  rule: string;
}

export const HISTORICAL_NOTE =
  'Historical example: real past candles from the stored record, found by the same rules the lesson describes. It explains the idea after the fact; it is not live data and says nothing about what price does next.';

const MAX_WINDOW = 48;
const MIN_BARS = 16;
const TF_LABEL: Record<Timeframe, string> = { '1d': 'daily', '15m': '15-minute' };
/** IST is UTC+5:30 with no daylight saving. */
const IST_OFFSET_MS = 330 * 60_000;
const istDay = (t: number) => new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);

const fmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Well-formed bars from COMPLETED sessions only (IST date before today's),
 * oldest first, one per open time. Nothing from the session in progress is
 * shown, so a historical example is never a view of today's market.
 * (Daily bars are stored at UTC midnight of their IST date, so `istDay` reads
 * the right session for both timeframes.)
 */
export function closedBars(bars: ReadonlyArray<Candle>, now: number): Candle[] {
  const today = istDay(now);
  const byTime = new Map<number, Candle>();
  for (const b of bars) {
    if (![b.t, b.o, b.h, b.l, b.c].every(Number.isFinite)) continue;
    if (!(b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0) || b.h < b.l || b.h < Math.max(b.o, b.c) || b.l > Math.min(b.o, b.c)) continue;
    if (istDay(b.t) >= today) continue;
    byTime.set(b.t, b);
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

interface Found {
  /** Higher is clearer. Recency is added by the caller. */
  score: number;
  /** Bar index (in the full series) the example is about. */
  event: number;
  start: number;
  end: number;
  title: string;
  caption: string;
  working: string[];
  /** Annotations with indices in the FULL series; re-based to the window later. */
  annotations: ChartAnnotation[];
}

function windowAround(n: number, first: number, last: number, after = 8): { start: number; end: number } {
  const end = Math.min(n - 1, last + after);
  // Some context before the first point, but never more than MAX_WINDOW candles in all.
  return { start: Math.max(0, first - 4, end - MAX_WINDOW + 1), end };
}

// ------------------------------------------------------------------ detectors

function candleAnatomy(bars: Candle[]): Found | null {
  const i = bars.length - 1;
  const b = bars[i];
  const range = b.h - b.l;
  if (!(range > 0)) return null;
  const body = Math.abs(b.c - b.o);
  const upper = b.h - Math.max(b.o, b.c);
  const lower = Math.min(b.o, b.c) - b.l;
  const green = b.c >= b.o;
  const { start, end } = windowAround(bars.length, i - 12, i, 0);
  return {
    score: 1,
    event: i,
    start,
    end,
    title: 'One real candle, measured',
    caption: `The marked candle closed ${green ? 'above' : 'below'} its open, so it is drawn ${green ? 'green' : 'red'}. Its body and wicks are measured from the four prices below.`,
    working: [
      `Open ${fmt(b.o)}, high ${fmt(b.h)}, low ${fmt(b.l)}, close ${fmt(b.c)}.`,
      `Body: the distance between open and close, ${fmt(body)}.`,
      `Upper wick: high minus the top of the body, ${fmt(upper)}. Lower wick: the bottom of the body minus the low, ${fmt(lower)}.`,
      `Range: high minus low, ${fmt(range)}; the body is ${Math.round((body / range) * 100)}% of it.`,
    ],
    annotations: [{ kind: 'marker', index: i, label: 'This candle', position: 'above' }],
  };
}

function candlePattern(bars: Candle[]): Found | null {
  for (let i = bars.length - 1; i >= 1; i--) {
    const b = bars[i];
    const p = bars[i - 1];
    const range = b.h - b.l;
    if (!(range > 0)) continue;
    const body = Math.abs(b.c - b.o);
    const upper = b.h - Math.max(b.o, b.c);
    const lower = Math.min(b.o, b.c) - b.l;
    let name: string | null = null;
    let why = '';
    if (p.c < p.o && b.c > b.o && b.o <= p.c && b.c >= p.o) {
      name = 'Bullish engulfing';
      why = 'A green body opened at or below the previous red close and closed at or above its open, covering the whole previous body.';
    } else if (p.c > p.o && b.c < b.o && b.o >= p.c && b.c <= p.o) {
      name = 'Bearish engulfing';
      why = 'A red body opened at or above the previous green close and closed at or below its open, covering the whole previous body.';
    } else if (body <= range * 0.1) {
      name = 'Doji';
      why = `Open and close almost equal: the body is ${Math.round((body / range) * 100)}% of the range.`;
    } else if (body > 0 && lower >= body * 2 && upper <= body * 0.5) {
      name = 'Hammer shape';
      why = 'A small body near the high and a lower wick at least twice the body.';
    } else if (body > 0 && upper >= body * 2 && lower <= body * 0.5) {
      name = 'Shooting star shape';
      why = 'A small body near the low and an upper wick at least twice the body.';
    }
    if (!name) continue;
    const { start, end } = windowAround(bars.length, i - 14, i, 5);
    return {
      score: 2,
      event: i,
      start,
      end,
      title: `${name} on real candles`,
      caption: 'The shape records how that session traded. What came before it, such as a zone or a trend, decides how much it means.',
      working: [why, 'Shapes are checked from the newest candle backwards; this is the most recent one found.'],
      annotations: [{ kind: 'marker', index: i, label: name, position: b.c >= b.o ? 'below' : 'above' }],
    };
  }
  return null;
}

function supportResistance(bars: Candle[]): Found | null {
  const a = atr(bars);
  if (!a) return null;
  const tol = a * 0.25;
  const { highs, lows } = swingPivots(bars);
  let best: { price: number; support: boolean; touches: number[] } | null = null;
  for (const lv of levels(bars, a)) {
    const pivots = (lv.support ? lows : highs).filter((i) => Math.abs((lv.support ? bars[i].l : bars[i].h) - lv.price) <= tol);
    if (pivots.length < 2) continue;
    const cand = { price: lv.price, support: lv.support, touches: pivots };
    if (!best || cand.touches.length > best.touches.length || (cand.touches.length === best.touches.length && Math.max(...cand.touches) > Math.max(...best.touches))) best = cand;
  }
  if (!best) return null;
  const last = Math.max(...best.touches);
  const first = Math.min(...best.touches);
  const s = best.support;
  const word = s ? 'Support' : 'Resistance';
  const annotations: ChartAnnotation[] = [];
  const working = [
    `Swing ${s ? 'lows' : 'highs'} (a ${s ? 'low' : 'high'} with ${PIVOT_WINDOW} candles on each side that stay ${s ? 'above' : 'below'} it) within a quarter of the average true range of each other are grouped into one zone.`,
    `${plural(best.touches.length, `swing ${s ? 'low' : 'high'}`)} sit in this band, so price turned there ${best.touches.length} times.`,
  ];
  // What price did after the last turn: a close beyond the band, and whether it came back inside.
  let breakAt = -1;
  let backAt = -1;
  for (let i = last + 1; i < bars.length; i++) {
    if (s ? bars[i].c < best.price - tol : bars[i].c > best.price + tol) {
      breakAt = i;
      for (let j = i + 1; j <= Math.min(bars.length - 1, i + 3); j++) {
        if (s ? bars[j].c > best.price - tol : bars[j].c < best.price + tol) {
          backAt = j;
          break;
        }
      }
      break;
    }
  }
  const tail = Math.max(last, backAt, breakAt);
  const { start, end } = windowAround(bars.length, first, tail, breakAt >= 0 ? 4 : 8);
  annotations.push({ kind: 'zone', top: best.price + tol, bottom: best.price - tol, from: Math.max(first, start), to: end, label: `${word} zone`, tone: s ? 'support' : 'resistance' });
  best.touches.forEach((i, k) => i >= start && annotations.push({ kind: 'marker', index: i, label: `Turn ${k + 1}`, position: s ? 'below' : 'above' }));
  if (breakAt >= 0 && breakAt <= end) {
    annotations.push({ kind: 'marker', index: breakAt, label: 'Close beyond', position: s ? 'below' : 'above' });
    if (backAt >= 0 && backAt <= end) {
      annotations.push({ kind: 'marker', index: backAt, label: 'Back inside: false breakout', position: s ? 'above' : 'below' });
      working.push('A later candle closed beyond the band, and within three candles a close came back inside it: a false breakout by the lesson\'s rule.');
    } else {
      working.push('A later candle closed beyond the band and the next closes stayed beyond it: a breakout by the lesson\'s rule.');
    }
  } else {
    working.push('No close beyond the band after the last turn, up to the end of the stored data.');
  }
  return {
    score: 2 + best.touches.length + (breakAt >= 0 ? 1 : 0),
    event: tail,
    start,
    end,
    title: `${word} zone on real candles`,
    caption: `Price turned in the same band ${best.touches.length} times. The band covers the turning points, not one exact price.`,
    working,
    annotations,
  };
}

function swingsExample(bars: Candle[]): Found | null {
  const { highs, lows } = swingPivots(bars);
  const start0 = Math.max(0, bars.length - MAX_WINDOW);
  const hs = highs.filter((i) => i >= start0);
  const ls = lows.filter((i) => i >= start0);
  if (hs.length < 2 || ls.length < 2) return null;
  const annotations: ChartAnnotation[] = [];
  let higherHighs = 0;
  let lowerHighs = 0;
  let higherLows = 0;
  let lowerLows = 0;
  hs.forEach((i, k) => {
    if (k === 0) return annotations.push({ kind: 'marker', index: i, label: 'Swing high', position: 'above' });
    const up = bars[i].h > bars[hs[k - 1]].h;
    if (up) higherHighs++;
    else lowerHighs++;
    annotations.push({ kind: 'marker', index: i, label: up ? 'Higher high' : 'Lower high', position: 'above' });
  });
  ls.forEach((i, k) => {
    if (k === 0) return annotations.push({ kind: 'marker', index: i, label: 'Swing low', position: 'below' });
    const up = bars[i].l > bars[ls[k - 1]].l;
    if (up) higherLows++;
    else lowerLows++;
    annotations.push({ kind: 'marker', index: i, label: up ? 'Higher low' : 'Lower low', position: 'below' });
  });
  const lastH = hs.length - 1;
  const lastL = ls.length - 1;
  const recentUp = bars[hs[lastH]].h > bars[hs[lastH - 1]].h && bars[ls[lastL]].l > bars[ls[lastL - 1]].l;
  const recentDown = bars[hs[lastH]].h < bars[hs[lastH - 1]].h && bars[ls[lastL]].l < bars[ls[lastL - 1]].l;
  const verdict = recentUp ? 'an uptrend' : recentDown ? 'a downtrend' : 'a range (mixed swings)';
  return {
    score: 1 + hs.length + ls.length,
    event: Math.max(hs[lastH], ls[lastL]),
    start: start0,
    end: bars.length - 1,
    title: 'Swing highs and lows on real candles',
    caption: `The two most recent swing highs and lows read as ${verdict} by the lesson's definition.`,
    working: [
      `A swing high is a candle whose high is above the ${PIVOT_WINDOW} candles on each side; a swing low is the mirror.`,
      `In this window: ${plural(higherHighs, 'higher high')}, ${plural(lowerHighs, 'lower high')}, ${plural(higherLows, 'higher low')}, ${plural(lowerLows, 'lower low')}.`,
      'The newest candles cannot be swings yet: a swing needs closed candles on both sides.',
    ],
    annotations,
  };
}

function breakExample(bars: Candle[]): Found | null {
  const all = breaks(bars);
  if (!all.length) return null;
  const k = all.length - 1;
  const b = all[k];
  const prev = k > 0 ? all[k - 1] : null;
  const choch = !!prev && prev.side !== b.side;
  const bull = b.side === 'bull';
  const { start, end } = windowAround(bars.length, b.pivot - 16, b.index, 6);
  const name = choch ? 'Change of character' : 'Break of structure';
  return {
    score: 3 + (choch ? 1 : 0),
    event: b.index,
    start,
    end,
    title: `${name} on real candles`,
    caption: `A close ${bull ? 'above the last confirmed swing high' : 'below the last confirmed swing low'}.${choch ? ' The previous break went the other way, so this one is the first break against it.' : ' It continues the direction of the previous break.'}`,
    working: [
      `A swing counts once ${PIVOT_WINDOW} later candles have closed. The break is the first CLOSE beyond it; a wick alone does not count.`,
      choch ? `The break before this one was ${prev!.side === 'bull' ? 'bullish' : 'bearish'}; this one is ${bull ? 'bullish' : 'bearish'}.` : 'Each swing breaks once; the newest break describes the current structure.',
    ],
    annotations: [
      { kind: 'level', price: b.level, label: bull ? 'Swing high' : 'Swing low', tone: bull ? 'resistance' : 'support' },
      { kind: 'marker', index: b.pivot, label: bull ? 'Swing high' : 'Swing low', position: bull ? 'above' : 'below' },
      { kind: 'marker', index: b.index, label: choch ? 'Close beyond: change of character' : 'Close beyond: break', position: bull ? 'below' : 'above' },
    ],
  };
}

function gapExample(bars: Candle[]): Found | null {
  const a = atr(bars) ?? null;
  const gaps = fairValueGaps(bars).filter((g) => !a || g.top - g.bottom >= a * 0.2);
  if (!gaps.length) return null;
  const g = gaps[gaps.length - 1];
  const mid = bars.findIndex((b) => b.t === g.at);
  if (mid < 1) return null;
  let fill = -1;
  for (let i = mid + 2; i < bars.length; i++) {
    if (g.bullish ? bars[i].l <= g.bottom : bars[i].h >= g.top) {
      fill = i;
      break;
    }
  }
  const tail = fill >= 0 ? fill : mid + 1;
  const { start, end } = windowAround(bars.length, mid - 16, tail, fill >= 0 ? 4 : 10);
  const annotations: ChartAnnotation[] = [
    { kind: 'zone', top: g.top, bottom: g.bottom, from: mid - 1, to: fill >= 0 && fill <= end ? fill : end, label: g.bullish ? 'Bullish gap' : 'Bearish gap', tone: g.bullish ? 'support' : 'resistance' },
    { kind: 'marker', index: mid, label: 'Fast candle', position: g.bullish ? 'below' : 'above' },
  ];
  if (fill >= 0 && fill <= end) annotations.push({ kind: 'marker', index: fill, label: 'Traded back through', position: g.bullish ? 'below' : 'above' });
  return {
    score: 2 + (fill >= 0 ? 1 : 0),
    event: tail,
    start,
    end,
    title: `${g.bullish ? 'Bullish' : 'Bearish'} fair value gap on real candles`,
    caption: `Around the fast candle, the first and third candles do not overlap: the band between them is the gap.${fill >= 0 ? ' A later candle traded back through it.' : ' No later candle traded back through it, up to the end of the stored data.'}`,
    working: [
      g.bullish ? 'Bullish gap: the first candle\'s high is below the third candle\'s low.' : 'Bearish gap: the first candle\'s low is above the third candle\'s high.',
      'Small gaps (under a fifth of the average true range) are ignored.',
    ],
    annotations,
  };
}

function zoneExample(bars: Candle[]): Found | null {
  const a = atr(bars);
  const found = zones(bars, a);
  if (!found.length) return null;
  const z = found[0];
  const base = bars.findIndex((b) => b.t === z.formedAt);
  if (base < 0) return null;
  const idxOf = (t: number) => bars.findIndex((b) => b.t === t);
  const broken = z.brokenAt !== null ? idxOf(z.brokenAt) : -1;
  const touches = z.touchedAt.map(idxOf).filter((i) => i >= 0);
  const tail = Math.max(z.departureEnd, broken, ...touches);
  const { start, end } = windowAround(bars.length, base - 12, tail, broken >= 0 ? 3 : 6);
  const demand = z.kind === 'demand';
  const annotations: ChartAnnotation[] = [
    { kind: 'zone', top: z.top, bottom: z.bottom, from: Math.max(start, base - 2), to: broken >= 0 && broken <= end ? broken : end, label: demand ? 'Demand zone' : 'Supply zone', tone: demand ? 'support' : 'resistance' },
    { kind: 'span', from: base + 1, to: Math.min(z.departureEnd, end), label: 'Move away' },
  ];
  touches.filter((i) => i <= end).forEach((i, k) => annotations.push({ kind: 'marker', index: i, label: `Return ${k + 1}`, position: demand ? 'below' : 'above' }));
  if (broken >= 0 && broken <= end) annotations.push({ kind: 'marker', index: broken, label: 'Closed beyond: zone broken', position: demand ? 'below' : 'above' });
  return {
    score: 2 + Math.min(touches.length, 2) + (broken >= 0 ? 1 : 0),
    event: tail,
    start,
    end,
    title: `${demand ? 'Demand' : 'Supply'} zone (order block) on real candles`,
    caption: `A base of small candles that price left by ${z.departureAtr.toFixed(1)} times the average true range. ${z.status === 'broken' ? 'A later close beyond its far edge broke it.' : z.touches ? `Price came back into it ${plural(z.touches, 'time')} without closing beyond it.` : 'Price has not come back to it, up to the end of the stored data.'}`,
    working: [
      'Base: up to three candles with small bodies (under half the average true range).',
      `Move away: ${z.departureAtr.toFixed(1)} times the average true range ${demand ? 'upward' : 'downward'}; at least 1.5 is required.`,
      'A zone is broken by the first CLOSE beyond its far edge; a wick into it is a return, not a break.',
    ],
    annotations,
  };
}

function sweepExample(bars: Candle[]): Found | null {
  const a = atr(bars);
  const all = sweeps(bars, a);
  if (!all.length) return null;
  const s = all[all.length - 1];
  const at = bars.findIndex((b) => b.t === s.at);
  if (at < 0) return null;
  const { start, end } = windowAround(bars.length, at - 28, at, 6);
  return {
    score: 3,
    event: at,
    start,
    end,
    title: 'A liquidity sweep on real candles',
    caption: `Price traded beyond a level it had turned at ${s.bullish ? 'from above (equal lows)' : 'from below (equal highs)'}, then closed back on the original side in the same candle.`,
    working: [
      'Pool: a level where price turned at least twice; resting orders tend to sit just beyond such levels.',
      'Sweep: a candle trades beyond the pool by more than a quarter of the average true range and CLOSES back on the other side.',
    ],
    annotations: [
      { kind: 'level', price: s.pool, label: s.bullish ? 'Equal lows (pool)' : 'Equal highs (pool)', tone: s.bullish ? 'support' : 'resistance' },
      { kind: 'marker', index: at, label: 'Swept and closed back', position: s.bullish ? 'below' : 'above' },
    ],
  };
}

const DETECTORS: Record<ExampleKind, (bars: Candle[]) => Found | null> = {
  'candle-anatomy': candleAnatomy,
  'candle-pattern': candlePattern,
  levels: supportResistance,
  swings: swingsExample,
  break: breakExample,
  gap: gapExample,
  zone: zoneExample,
  sweep: sweepExample,
};

// ------------------------------------------------------------------ assembly

const BAD_TOKENS = /\b(NaN|undefined|null|Infinity)\b/;

/** Every visible string of an example. */
export function exampleTexts(e: HistoricalExample): string[] {
  return [e.title, e.caption, ...e.working, ...e.annotations.map((x) => x.label)].filter(Boolean);
}

/** Why an example may not be shown; empty when it may. */
export function exampleProblems(e: HistoricalExample): string[] {
  const problems: string[] = [];
  if (!REAL_SOURCES.has(e.source)) problems.push(`source "${e.source}" is not a real market-data source`);
  if (e.candles.length < 5) problems.push('fewer than five candles');
  for (const a of e.annotations) {
    const idx = a.kind === 'marker' ? [a.index] : a.kind === 'zone' || a.kind === 'span' ? [a.from, a.to] : [];
    if (idx.some((i) => !Number.isInteger(i) || i < 0 || i >= e.candles.length)) problems.push(`annotation "${a.label}" points outside the candles`);
  }
  for (const text of exampleTexts(e)) {
    if (BAD_TOKENS.test(text)) problems.push(`missing value in "${text.slice(0, 60)}"`);
    const verdict = evaluateCompliance(text);
    if (verdict.decision !== 'allow') problems.push(`compliance blocked "${text.slice(0, 60)}"`);
  }
  return problems;
}

/** Shift full-series indices to the window, dropping what falls outside it. */
function rebase(annotations: ChartAnnotation[], start: number, end: number): ChartAnnotation[] {
  const out: ChartAnnotation[] = [];
  const inside = (i: number) => i >= start && i <= end;
  for (const a of annotations) {
    if (a.kind === 'marker') {
      if (inside(a.index)) out.push({ ...a, index: a.index - start });
    } else if (a.kind === 'zone' || a.kind === 'span') {
      const from = Math.max(a.from, start);
      const to = Math.min(a.to, end);
      if (from <= to) out.push({ ...a, from: from - start, to: to - start });
    } else {
      out.push(a);
    }
  }
  return out;
}

/** The example of `kind` in one series, or null when its candles hold none. */
export function exampleFromSeries(kind: ExampleKind, series: HistoricalSeries, now: number): { example: HistoricalExample; score: number } | null {
  if (!REAL_SOURCES.has(series.source)) return null;
  const bars = closedBars(series.bars, now);
  if (bars.length < MIN_BARS) return null;
  const found = DETECTORS[kind](bars);
  if (!found) return null;
  const { start, end } = found;
  const shown = bars.slice(start, end + 1);
  const example: HistoricalExample = {
    synthetic: false,
    kind,
    symbol: series.symbol,
    name: series.name,
    exchange: series.exchange,
    timeframe: series.timeframe,
    source: series.source,
    from: new Date(shown[0].t).toISOString(),
    to: new Date(shown[shown.length - 1].t).toISOString(),
    title: found.title,
    caption: found.caption,
    working: [...found.working, `${series.name}, ${TF_LABEL[series.timeframe]} candles, ${plural(shown.length, 'candle')} shown.`],
    candles: shown.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c })),
    annotations: rebase(found.annotations, start, end),
    rule: EXAMPLE_RULES_VERSION,
  };
  if (exampleProblems(example).length) return null;
  // Clearer first, then the more recent event.
  const recency = found.event / Math.max(1, bars.length - 1);
  return { example, score: found.score + recency };
}

export type ExamplesUnavailable = 'not_applicable' | 'no_stored_candles' | 'nothing_detected';

/**
 * Up to one example per timeframe (daily first), the clearest across the
 * stored series. Deterministic for the same candles.
 */
export function examplesForLesson(
  lessonId: string,
  series: ReadonlyArray<HistoricalSeries>,
  now: number,
): { examples: HistoricalExample[]; unavailable: ExamplesUnavailable | null } {
  const kind = LESSON_EXAMPLE_KIND[lessonId];
  if (!kind) return { examples: [], unavailable: 'not_applicable' };
  const real = series.filter((s) => REAL_SOURCES.has(s.source) && s.bars.length >= MIN_BARS);
  if (!real.length) return { examples: [], unavailable: 'no_stored_candles' };
  const examples: HistoricalExample[] = [];
  for (const tf of ['1d', '15m'] as const) {
    let best: { example: HistoricalExample; score: number } | null = null;
    for (const s of real.filter((x) => x.timeframe === tf)) {
      const found = exampleFromSeries(kind, s, now);
      if (found && (!best || found.score > best.score)) best = found;
    }
    if (best) examples.push(best.example);
  }
  return { examples, unavailable: examples.length ? null : 'nothing_detected' };
}

export const UNAVAILABLE_MESSAGE: Record<ExamplesUnavailable, string> = {
  not_applicable: 'This lesson has no historical chart example.',
  no_stored_candles: 'No stored market candles are available yet, so no historical example can be shown.',
  nothing_detected: 'The stored candles hold no clear example of this idea right now. Nothing is drawn rather than a made-up chart.',
};
