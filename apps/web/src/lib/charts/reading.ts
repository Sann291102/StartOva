import type { Candle } from '@startova/types';
import { candleTime } from './drawings';
import type { VisibleRange } from './fvg';
import { chooseLevels, readLevels, SIDES, type Strength } from './levels';
import { judge, verdictInWords, type DrawingRecord } from './records';
import { turns, usualRange } from './studies/bars';
import { marketDay } from './studies/kit';
import { breaks, findRange, named, orderOf } from './studies/structure';

/**
 * What the chart in front of the person says, in numbers, for a question that a sentence
 * of the app cannot answer. Tara's server reads this instead of a picture: the same
 * finders that draw have measured it, so an answer and a drawing cannot disagree.
 *
 * Small on purpose. It goes along with a question, and holds nothing of the account.
 */
export interface ChartReading {
  symbol: string;
  venue: string | null;
  timeframe: string;
  fresh: 'live' | 'closed' | 'delayed' | 'late' | 'none';
  /** The newest finished bar, and how many there are. */
  dataAsOf: string;
  bars: number;
  lastPrice: number | null;
  lastClose: number;
  /** The move of one usual bar, the yardstick of every finder. */
  usualBar: number;
  day: { open: number; high: number; low: number; highAt: string; lowAt: string; changePct: number; before: { high: number; low: number; close: number } | null } | null;
  order: 'up' | 'down' | 'mixed' | null;
  swings: Array<{ name: string; price: number; at: string }>;
  breaks: Array<{ type: 'BOS' | 'CHoCH'; direction: 'bullish' | 'bearish'; level: number; close: number; at: string; barsAgo: number }>;
  range: { top: number; bottom: number; bars: number } | null;
  levels: Array<{ side: 'support' | 'resistance'; top: number; bottom: number; turns: number; strength: Strength }>;
  volume: { last: number; average: number } | null;
  indicators: Array<{ name: string; value: number }>;
  drawings: Array<{ type: string; direction: string; source: string; points: Array<{ role: string; price: number; at: string }>; settledAt: string; status: 'stands' | 'over' | 'used' | 'passed' | 'forming'; because: string; rule: string; endsAt: { side: 'above' | 'below'; price: number } | null }>;
  gone: Array<{ type: string; price: number; why: string }>;
}

export interface ReadingInput {
  symbol: string;
  venue: string | null;
  timeframe: string;
  fresh?: ChartReading['fresh'];
  /** Finished bars only. */
  candles: readonly Candle[];
  lastPrice: number | null;
  view?: VisibleRange | null;
  indicators?: ReadonlyArray<{ name: string; value: number }>;
  records?: { here: readonly DrawingRecord[]; gone: readonly DrawingRecord[] };
}

const VOLUME_BARS = 20;
const cents = (n: number) => Math.round(n * 100) / 100;

export function readChart({ symbol, venue, timeframe, fresh = 'none', candles, lastPrice, view, indicators = [], records }: ReadingInput): ChartReading | null {
  const last = candles.at(-1);
  if (!last || candles.length < 5) return null;
  const at = (bar: number) => candles[bar]!.timestamp.toISOString(), iso = (time: number) => new Date(time * 1000).toISOString();
  const found = readLevels(candles, view), order = orderOf(candles).order, range = findRange(candles);
  const usual = candles.slice(-VOLUME_BARS - 1, -1), average = usual.reduce((a, c) => a + c.volume, 0) / Math.max(1, usual.length);
  return {
    symbol, venue, timeframe, fresh, dataAsOf: last.timestamp.toISOString(), bars: candles.length, lastPrice, lastClose: last.close, usualBar: cents(usualRange(candles)),
    day: dayOf(candles, venue), order,
    swings: named(turns(candles)).slice(-6).map((t) => ({ name: t.name, price: t.price, at: at(t.index) })),
    breaks: breaks(candles).slice(-3).map((b) => ({ type: b.before === (b.up ? 'down' : 'up') ? 'CHoCH' : 'BOS', direction: b.up ? 'bullish' : 'bearish', level: b.level.price, close: candles[b.index]!.close, at: at(b.index), barsAgo: candles.length - 1 - b.index })),
    range: range && { top: range.top, bottom: range.bottom, bars: candles.length - range.from },
    levels: 'zones' in found ? SIDES.flatMap((side) => chooseLevels(found, side, { scope: 'main' }).map((z) => ({ side, top: z.top, bottom: z.bottom, turns: z.turns.length, strength: z.strength }))) : [],
    // The bar after the close holds a few late trades. It says nothing about the volume of the market.
    volume: average > 0 && last.volume > average / 100 ? { last: last.volume, average: Math.round(average) } : null,
    indicators: indicators.filter((i) => Number.isFinite(i.value)).slice(0, 8).map((i) => ({ name: i.name.slice(0, 32), value: cents(i.value) })),
    // A person's own trades are theirs: they are on the chart, and go no further.
    drawings: (records?.here ?? []).filter((r) => !PRIVATE.has(r.source)).slice(-8).map((r) => {
      const verdict = judge(r, candles), end = r.ends.find((e) => e.makes === 'over');
      return {
        type: r.type, direction: r.direction, source: r.source, points: r.points.slice(0, 5).map((p) => ({ role: p.role, price: p.price, at: iso(p.time) })), settledAt: iso(r.settledAt),
        status: verdict.status === 'stands' && r.confirmation.status === 'forming' ? 'forming' as const : verdict.status, because: verdictInWords(verdict, candles) || r.seen.join('. '), rule: r.method.rule, endsAt: end && !end.line ? { side: end.side, price: cents(end.price) } : null,
      };
    }),
    gone: (records?.gone ?? []).filter((r) => !PRIVATE.has(r.source)).slice(-3).map((r) => ({ type: r.type, price: r.points[0]?.price ?? 0, why: r.gone!.why })),
  };
}
const PRIVATE: ReadonlySet<string> = new Set(['my-trades', 'rule-break']);

/** The newest day on the chart, and the one before it. Null when one bar is a day or more. */
function dayOf(candles: readonly Candle[], venue: string | null): ChartReading['day'] {
  const days = new Map<string, Candle[]>();
  for (const c of candles) { const day = marketDay(c.timestamp, venue); days.set(day, [...(days.get(day) ?? []), c]); }
  const all = Array.from(days.values()), today = all.at(-1)!, before = all.at(-2);
  if (candles.length / all.length < 2) return null;
  const top = today.reduce((a, b) => (b.high > a.high ? b : a)), low = today.reduce((a, b) => (b.low < a.low ? b : a)), open = today[0]!.open;
  return {
    open, high: top.high, low: low.low, highAt: top.timestamp.toISOString(), lowAt: low.timestamp.toISOString(), changePct: cents((100 * (today.at(-1)!.close - open)) / open),
    before: before ? { high: Math.max(...before.map((c) => c.high)), low: Math.min(...before.map((c) => c.low)), close: before.at(-1)!.close } : null,
  };
}

/** The time of a reading, for the line in Tara's panel. */
export const readingTime = (r: Pick<ChartReading, 'dataAsOf'>) => candleTime({ timestamp: new Date(r.dataAsOf) });
