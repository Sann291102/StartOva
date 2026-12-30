/**
 * What the chart in front of the person says, as the browser measured it.
 *
 * The page sends this with a question (`apps/web/src/lib/charts/reading.ts`). It comes from
 * outside, so every field is checked, bounded and rebuilt here: an unknown word, a price
 * that is no number or a list that is too long never reaches a prompt or a reply. It is
 * the only account of what is DRAWN, because only the page knows that.
 */
export type Fresh = 'live' | 'closed' | 'delayed' | 'late' | 'none';
export interface ChartReading {
  symbol: string; venue: string | null; timeframe: string; fresh: Fresh; dataAsOf: string; bars: number; lastPrice: number | null; lastClose: number; usualBar: number;
  day: { open: number; high: number; low: number; highAt: string; lowAt: string; changePct: number; before: { high: number; low: number; close: number } | null } | null;
  order: 'up' | 'down' | 'mixed' | null;
  swings: Array<{ name: string; price: number; at: string }>;
  breaks: Array<{ type: 'BOS' | 'CHoCH'; direction: 'bullish' | 'bearish'; level: number; close: number; at: string; barsAgo: number }>;
  range: { top: number; bottom: number; bars: number } | null;
  levels: Array<{ side: 'support' | 'resistance'; top: number; bottom: number; turns: number; strength: 'strong' | 'medium' | 'weak' }>;
  volume: { last: number; average: number } | null;
  indicators: Array<{ name: string; value: number }>;
  drawings: Array<{ type: string; direction: string; points: Array<{ role: string; price: number; at: string }>; settledAt: string; status: DrawingStatus; because: string; rule: string; endsAt: { side: 'above' | 'below'; price: number } | null }>;
  gone: Array<{ type: string; price: number; why: string }>;
}
export type DrawingStatus = 'stands' | 'over' | 'used' | 'passed' | 'forming';

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null);
const list = (v: unknown, most: number): Raw[] => (Array.isArray(v) ? v.slice(0, most).map(obj).filter((x): x is Raw => x !== null) : []);
const num = (v: unknown, least = 0): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= least && v < 1e12 ? v : null);
const one = <T extends string>(v: unknown, of: readonly T[]): T | null => (of.includes(v as T) ? (v as T) : null);
/** Words, numbers and plain punctuation. Whatever could close a block of the prompt is taken out. */
const words = (v: unknown, most: number): string => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} .,:;()%'’“”+\-−/|&]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, most) : '');
const time = (v: unknown): string | null => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) && t > 0 && t < 4e12 ? new Date(t).toISOString() : null; };
/** All of these fields have to be there, or the entry is left out. */
function whole<T extends object>(entry: { [K in keyof T]: T[K] | null }, may: ReadonlyArray<keyof T> = []): T | null {
  return Object.entries(entry).every(([k, v]) => (v !== null && v !== '') || may.includes(k as keyof T)) ? (entry as T) : null;
}
const keep = <T>(x: T | null): T[] => (x === null ? [] : [x]);

export const SYMBOL_RE = /^[A-Z0-9&_-]{1,24}$/;
const TIMEFRAMES = ['1m', '5m', '15m', '1H', '1D', '1W'] as const;

export function sanitizeChartReading(raw: unknown): ChartReading | undefined {
  const r = obj(raw);
  if (!r) return undefined;
  const symbol = typeof r.symbol === 'string' ? r.symbol.toUpperCase() : '', timeframe = one(r.timeframe, TIMEFRAMES), dataAsOf = time(r.dataAsOf), lastClose = num(r.lastClose), bars = num(r.bars);
  if (!SYMBOL_RE.test(symbol) || !timeframe || !dataAsOf || lastClose === null || bars === null) return undefined;
  const day = obj(r.day), before = obj(day?.before), range = obj(r.range), volume = obj(r.volume);
  return {
    symbol, timeframe, dataAsOf, lastClose, bars, venue: words(r.venue, 16) || null, fresh: one(r.fresh, ['live', 'closed', 'delayed', 'late', 'none'] as const) ?? 'none', lastPrice: num(r.lastPrice), usualBar: num(r.usualBar) ?? 0,
    day: day && whole<NonNullable<ChartReading['day']>>({
      open: num(day.open), high: num(day.high), low: num(day.low), highAt: time(day.highAt), lowAt: time(day.lowAt), changePct: num(day.changePct, -100),
      before: before && whole<{ high: number; low: number; close: number }>({ high: num(before.high), low: num(before.low), close: num(before.close) }),
    }, ['before']),
    order: one(r.order, ['up', 'down', 'mixed'] as const),
    swings: list(r.swings, 8).flatMap((s) => keep(whole<ChartReading['swings'][number]>({ name: one(s.name, ['HH', 'HL', 'LH', 'LL', 'High', 'Low'] as const), price: num(s.price), at: time(s.at) }))),
    breaks: list(r.breaks, 4).flatMap((b) => keep(whole<ChartReading['breaks'][number]>({ type: one(b.type, ['BOS', 'CHoCH'] as const), direction: one(b.direction, ['bullish', 'bearish'] as const), level: num(b.level), close: num(b.close), at: time(b.at), barsAgo: num(b.barsAgo) }))),
    range: range && whole<NonNullable<ChartReading['range']>>({ top: num(range.top), bottom: num(range.bottom), bars: num(range.bars) }),
    levels: list(r.levels, 6).flatMap((l) => keep(whole<ChartReading['levels'][number]>({ side: one(l.side, ['support', 'resistance'] as const), top: num(l.top), bottom: num(l.bottom), turns: num(l.turns), strength: one(l.strength, ['strong', 'medium', 'weak'] as const) }))),
    volume: volume && whole<NonNullable<ChartReading['volume']>>({ last: num(volume.last), average: num(volume.average) }),
    indicators: list(r.indicators, 8).flatMap((i) => keep(whole<ChartReading['indicators'][number]>({ name: words(i.name, 32), value: num(i.value, -1e12) }))),
    drawings: list(r.drawings, 8).flatMap((d) => {
      const end = obj(d.endsAt);
      return keep(whole<ChartReading['drawings'][number]>({
        type: words(d.type, 40), direction: one(d.direction, ['bullish', 'bearish', 'neutral'] as const), settledAt: time(d.settledAt), status: one(d.status, ['stands', 'over', 'used', 'passed', 'forming'] as const), because: words(d.because, 240), rule: words(d.rule, 320),
        points: list(d.points, 5).flatMap((p) => keep(whole<{ role: string; price: number; at: string }>({ role: words(p.role, 48), price: num(p.price), at: time(p.at) }))),
        endsAt: end && whole<{ side: 'above' | 'below'; price: number }>({ side: one(end.side, ['above', 'below'] as const), price: num(end.price) }),
      }, ['endsAt', 'because', 'rule']));
    }),
    gone: list(r.gone, 4).flatMap((g) => keep(whole<ChartReading['gone'][number]>({ type: words(g.type, 40), price: num(g.price), why: words(g.why, 240) }))),
  };
}

// --- as text -------------------------------------------------------------------

const price = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);
/** "24 Dec" for a bar of a day or a week, which has no hour. */
const onBar = (iso: string, timeframe: string) => (timeframe === '1D' || timeframe === '1W' ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(new Date(iso)) : istTime(iso));
/** A daily bar is stamped at midnight, Indian or universal: that is a day and no time of the clock. */
export const stamp = (iso: string) => (/T(?:00:00|18:30):00/.test(iso) ? onBar(iso, '1D') : `${istTime(iso)} IST`);
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
/** Indian time: "24 Dec, 11:15". */
export const istTime = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const ORDER = { up: 'higher highs and higher lows', down: 'lower highs and lower lows', mixed: 'no clear order of highs and lows' } as const;
const FRESH: Record<Fresh, string> = { live: 'live', closed: 'the market is closed, these are the last bars', delayed: 'delayed', late: 'new prices have stopped arriving, so this is old', none: 'no live price' };
/** Late or missing prices are said with every answer that uses them. */
export const isStale = (r: Pick<ChartReading, 'fresh'>) => r.fresh === 'late' || r.fresh === 'none' || r.fresh === 'delayed';

/** One fact per line, each with its time. The model and the answer without a model read the same lines. */
export function chartFacts(r: ChartReading): string[] {
  const last = r.breaks.at(-1), at = (iso: string) => onBar(iso, r.timeframe), out = [`${r.symbol} on ${r.timeframe}: last close ${price(r.lastClose)}, bar of ${at(r.dataAsOf)}. Prices: ${FRESH[r.fresh]}.`];
  if (r.day) out.push(`${onBar(r.dataAsOf, '1D')}: opened at ${price(r.day.open)}, high ${price(r.day.high)} at ${istTime(r.day.highAt)}, low ${price(r.day.low)} at ${istTime(r.day.lowAt)}, ${r.day.changePct >= 0 ? 'up' : 'down'} ${Math.abs(r.day.changePct)}% from the open.${r.day.before ? ` The day before: high ${price(r.day.before.high)}, low ${price(r.day.before.low)}, close ${price(r.day.before.close)}.` : ''}`);
  if (r.order) out.push(`Structure: ${ORDER[r.order]}. Newest turns: ${r.swings.slice(-4).map((s) => `${s.name} ${price(s.price)} (${at(s.at)})`).join(', ')}.`);
  if (last) out.push(`Newest break: ${last.type}, ${last.direction}. A bar closed at ${price(last.close)}, ${last.direction === 'bullish' ? 'above' : 'below'} ${price(last.level)}, on ${at(last.at)}, ${last.barsAgo} bars ago.`);
  if (r.range) out.push(`Sideways for ${r.range.bars} bars, between ${price(r.range.bottom)} and ${price(r.range.top)}.`);
  for (const l of r.levels) out.push(`${l.side === 'support' ? 'Support' : 'Resistance'} ${price(l.bottom)} to ${price(l.top)}: price turned there ${times(l.turns)}, ${l.strength}.`);
  if (r.volume && r.volume.average > 0) out.push(`Volume of the last bar: ${(r.volume.last / r.volume.average).toFixed(1)} times the average of the 20 before it.`);
  if (r.indicators.length) out.push(`Indicators on the chart: ${r.indicators.map((i) => `${i.name} ${price(i.value)}`).join(', ')}.`);
  return out;
}

const STATUS: Record<DrawingStatus, string> = { stands: 'still counts', over: 'no longer counts', used: 'price has been back to it', passed: 'a later bar went beyond it', forming: 'not confirmed yet' };
export function drawingFacts(r: ChartReading): string[] {
  return [
    ...r.drawings.map((d) => `${d.type} (${d.direction}), ${STATUS[d.status]}. Stands on: ${d.points.map((p) => `${p.role} ${price(p.price)} (${onBar(p.at, r.timeframe)})`).join('; ')}. ${d.because ? `Noted: ${d.because}. ` : ''}${d.endsAt ? `A close ${d.endsAt.side} ${price(d.endsAt.price)} ends it. ` : ''}Rule: ${d.rule}`),
    ...r.gone.map((g) => `Off the chart: ${g.type} at ${price(g.price)}. ${g.why}.`),
  ];
}

/** The breaks one after the other, for a question about what changed. */
export const breaksInOrder = (r: ChartReading): string[] => r.breaks.map((b) => `${onBar(b.at, r.timeframe)}: ${b.type}, ${b.direction}, a close at ${price(b.close)} beyond ${price(b.level)}`);

export function chartPromptBlock(r: ChartReading): string {
  const drawn = drawingFacts(r);
  return ['CHART READING (measured by the chart itself on finished bars; the only source for what is on this chart):', ...chartFacts(r).map((l) => `- ${l}`), drawn.length ? 'DRAWINGS OF YOURS ON THIS CHART:' : 'You have drawn nothing on this chart.', ...drawn.map((l) => `- ${l}`)].join('\n');
}
