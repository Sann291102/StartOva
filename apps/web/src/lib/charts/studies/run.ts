import type { Candle } from '@startova/types';
import { drawnLevels } from '../levelDrawings';
import { candleTime, type DrawingDirection, type LevelDrawing, type MarkDrawing, type NoteDrawing } from '../drawings';
import { detectFVG, nearestGaps, openGaps, toZoneDrawings } from '../fvg';
import { bestFit, swings, type Swing } from './bars';
import type { StudyId } from './catalogue';
import { CANDLE_FINDERS } from './candlePatterns';
import { DAY_FINDERS } from './day';
import { dayName, finishedBars, indianDay, marketDay, nothing, plural, price, shapesOf, type Finder, type StudyInput, type StudyResult } from './kit';
import { LEVEL_FINDERS } from './levels';
import { PATTERN_FINDERS } from './patterns';
import { STRUCTURE_FINDERS } from './structure';
import { VOLUME_FINDERS } from './volume';
import { WALK_FINDERS } from './walk';
import { ZONE_FINDERS } from './zones';

export { indianDay, price };
export type { IndicatorLines, StudyFacts, StudyInput, StudyResult } from './kit';

const own = (id: StudyId, name: string, direction: DrawingDirection) => ({ id: `${id}:${name}`, tag: 'study' as const, source: id, direction });
const note = (id: StudyId, name: string, at: { time: number; price: number }, side: NoteDrawing['side'], label: string, direction: DrawingDirection): NoteDrawing => ({ kind: 'note', ...own(id, name, direction), ...at, side, label });
const level = (id: StudyId, name: string, at: number, fromTime: number, label: string | undefined, direction: DrawingDirection): LevelDrawing => ({ kind: 'level', ...own(id, name, direction), price: at, fromTime, label });

/** A swing is confirmed by this many lower highs, or higher lows, on both sides. */
const SWING_BARS = 5;

function lastSwing(kind: Swing['kind']): Finder {
  const id: StudyId = kind === 'low' ? 'swing-low' : 'swing-high';
  return ({ candles }) => {
    const swing = swings(candles, SWING_BARS).filter((s) => s.kind === kind).at(-1);
    const looked = `Looked for a ${kind} with ${SWING_BARS} ${kind === 'low' ? 'higher lows' : 'lower highs'} on both sides, in ${plural(candles.length, 'bar')}`;
    if (!swing) return nothing(`There is no swing ${kind} on these bars yet. One needs ${SWING_BARS} bars on each side that do not go beyond it.`, looked);
    const time = candleTime(candles[swing.index]!), direction = kind === 'low' ? 'bullish' : 'bearish';
    const drawings = [
      note(id, `note:${time}`, { time, price: swing.price }, kind === 'low' ? 'below' : 'above', `Swing ${kind} ${price(swing.price)}`, direction),
      level(id, `level:${time}`, swing.price, time, undefined, direction),
    ];
    return {
      drawings,
      facts: [{ type: `Swing ${kind}`, direction, shapes: shapesOf(...drawings), settledAt: candleTime(candles[swing.index + SWING_BARS]!), settledBy: 'swing', points: [{ role: `Swing ${kind}`, price: swing.price, time }], seen: [`${SWING_BARS} bars on both sides did not go beyond it`], ends: [{ side: kind === 'low' ? 'below' : 'above', price: swing.price, by: 'close', makes: 'passed' }] }],
      say: `The last swing ${kind} is ${price(swing.price)}, ${plural(candles.length - 1 - swing.index, 'bar')} ago.`,
      steps: [looked, `Found it at bar ${swing.index + 1}`],
    };
  };
}

function dayExtreme(side: 'high' | 'low'): Finder {
  const id: StudyId = side === 'high' ? 'day-high' : 'day-low';
  return ({ candles, fresh, now, venue }) => {
    const last = candles.at(-1);
    if (!last) return nothing('There are no bars to read here.', 'No bars');
    const day = marketDay(last.timestamp, venue);
    const bars = candles.filter((c) => marketDay(c.timestamp, venue) === day);
    const best = bars.reduce((a, b) => (side === 'high' ? (b.high > a.high ? b : a) : b.low < a.low ? b : a));
    const at = best[side], today = day === marketDay(now, venue), when = dayName(last.timestamp);
    const old = !today ? '' : fresh === 'late' ? ' New prices have stopped arriving, so this may be old.' : fresh === 'none' ? ' There is no live price here, so this may be old.' : '';
    return {
      drawings: [{ ...level(id, `level:${day}`, at, candleTime(best), `${side === 'high' ? 'High' : 'Low'} ${today ? 'today' : when} ${price(at)}`, side === 'high' ? 'bearish' : 'bullish'), dashed: true }],
      say: `${today ? `Today’s ${side}${fresh === 'closed' ? '' : ' so far'}` : `The newest day here is ${when}. Its ${side}`} is ${price(at)}.${old}`,
      steps: [`Read ${plural(bars.length, 'bar')} of ${when}`],
    };
  };
}

const gapFilled: Finder = ({ candles }) => {
  const all = detectFVG(candles);
  const looked = `Found ${plural(all.length, 'gap')} in ${plural(candles.length, 'bar')}`;
  const gap = all.at(-1);
  if (!gap) return nothing('I see no gap on these bars, so there is nothing to fill.', looked);
  const bar = (time: number) => candles.findIndex((c) => candleTime(c) === time);
  const zone = { ...toZoneDrawings([gap])[0]!, ...own('gap-filled', `zone:${gap.startTime}`, gap.direction), label: `Gap ${price(gap.bottom)} to ${price(gap.top)}` };
  const opened = `The newest gap, ${price(gap.bottom)} to ${price(gap.top)}, opened on a ${gap.direction === 'bullish' ? 'rise' : 'fall'}.`;
  // The side price has to reach to have come through all of it.
  const far = gap.direction === 'bullish' ? gap.bottom : gap.top;
  if (gap.filledAt !== null) {
    return {
      drawings: [{ ...zone, endTime: gap.filledAt }, note('gap-filled', `note:${gap.startTime}`, { time: gap.filledAt, price: far }, gap.direction === 'bullish' ? 'below' : 'above', 'Filled here', 'neutral')],
      say: `Yes. ${opened} Price came back through all of it ${plural(bar(gap.filledAt) - bar(gap.formedAt), 'bar')} later.`,
      steps: [looked, 'Checked every later bar against both sides of the newest one'],
    };
  }
  return {
    drawings: [{ ...zone, endTime: null }],
    say: gap.mitigatedAt !== null
      ? `Not fully. ${opened} Price came back into it ${plural(bar(gap.mitigatedAt) - bar(gap.formedAt), 'bar')} later, but not through to ${price(far)}.`
      : `No. ${opened} Price has not come back to it.`,
    steps: [looked, 'Checked every later bar against both sides of the newest one'],
  };
};

/** This many gaps are drawn. A chart full of boxes shows nothing. */
const MOST_GAPS = 3;

const gapsDown: Finder = ({ candles, lastPrice }) => {
  const falls = detectFVG(candles).filter((g) => g.direction === 'bearish');
  const open = openGaps(falls);
  const looked = `Found ${plural(falls.length, 'gap')} left by falls, ${open.length} still open`;
  if (!open.length) return nothing(falls.length ? 'Falls left gaps here, but price has come back into every one of them.' : 'No fall on these bars left a gap.', looked);
  const near = nearestGaps(open, lastPrice ?? candles.at(-1)!.close, MOST_GAPS);
  return {
    drawings: toZoneDrawings(near).map((z) => ({ ...z, ...own('gaps-down', `zone:${z.startTime}`, 'bearish'), label: `Gap ${price(z.bottom)} to ${price(z.top)}` })),
    say: `${open.length === 1 ? 'One open gap' : `${open.length} open gaps`}${open.length > near.length ? `. The nearest ${near.length}` : ''}: ${near.map((g) => `${price(g.bottom)} to ${price(g.top)}`).join('; ')}. ${open.length === 1 ? 'A fast fall left it.' : 'Fast falls left them.'}`,
    steps: [looked],
  };
};

function levelCheck(role: 'support' | 'resistance'): Finder {
  const id: StudyId = `${role}-check`;
  const word = role === 'support' ? 'below' : 'above';
  return (input) => {
    const { candles, drawings, lastPrice } = input;
    const now = lastPrice ?? candles.at(-1)?.close ?? 0;
    const drawn = drawnLevels(drawings, role)
      .map((z) => ({ price: role === 'support' ? z.bottom : z.top }))
      .sort((a, b) => Math.abs(a.price - now) - Math.abs(b.price - now))[0];
    if (!drawn) return nothing(`I have not drawn a ${role} on this chart. Say “draw ${role}” first, then ask me again.`, `No ${role} among my drawings`);
    // The newest bar still moves while prices arrive, and only a close counts.
    const closed = finishedBars(input);
    const beyond = (c: Candle) => (role === 'support' ? c.close < drawn.price : c.close > drawn.price);
    let i = closed.length - 1;
    const broken = i >= 0 && beyond(closed[i]!);
    while (i > 0 && beyond(closed[i - 1]!) === broken) i--;
    const at = closed[i];
    const looked = `Read the closes of ${plural(closed.length, 'finished bar')} against ${price(drawn.price)}`;
    if (!broken || !at) return nothing(`Yes, so far. The last finished bar did not close ${word} ${price(drawn.price)}.`, looked);
    return {
      drawings: [note(id, `note:${candleTime(at)}`, { time: candleTime(at), price: drawn.price }, role === 'support' ? 'below' : 'above', 'Broken here', role === 'support' ? 'bearish' : 'bullish')],
      say: `No. A bar closed ${word} ${price(drawn.price)}, ${plural(closed.length - 1 - i, 'bar')} before the last one. I marked where, instead of removing the line without telling you.`,
      steps: [looked],
    };
  };
}

const NO_VALUES = 'The indicator has no values on these bars yet. A longer chart may have them.';
/** Every bar at which the first line went over (1) or under (-1) the second. */
export function crossings(a: ReadonlyArray<number | null> = [], b: ReadonlyArray<number | null> = []): Array<{ index: number; side: 1 | -1 }> {
  const out: Array<{ index: number; side: 1 | -1 }> = [];
  let was = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (x == null || y == null || x === y) continue;
    const side = x > y ? 1 : -1;
    if (was && side !== was) out.push({ index: i, side });
    was = side;
  }
  return out;
}

const averageCross: Finder = ({ candles, lines }) => {
  const fast = lines?.fast?.EMA, slow = lines?.slow?.EMA, id = 'average-cross';
  if (!fast?.some((v) => v !== null) || !slow?.some((v) => v !== null)) return nothing(NO_VALUES, 'No values to compare');
  const all = crossings(fast, slow), last = all.at(-1);
  const looked = `Compared EMA 9 and EMA 21 on ${plural(candles.length, 'bar')}: ${plural(all.length, 'cross', 'crosses')}`;
  if (!last || !candles[last.index]) return nothing('The two averages have not crossed on these bars.', looked);
  const from = Math.max(0, last.index - 2), to = Math.min(candles.length - 1, last.index + 2), at = fast[last.index]!;
  return {
    drawings: [{ kind: 'ring', ...own(id, `ring:${candleTime(candles[last.index]!)}`, last.side > 0 ? 'bullish' : 'bearish'), fromTime: candleTime(candles[from]!), toTime: candleTime(candles[to]!), top: at, bottom: slow[last.index]!, label: 'Cross' }],
    say: `The last cross was ${plural(candles.length - 1 - last.index, 'bar')} ago: EMA 9 went ${last.side > 0 ? 'above' : 'below'} EMA 21.`,
    steps: [looked],
  };
};

/** The squeeze is looked for in this many of the newest bars. */
const SQUEEZE_BARS = 120;

const squeeze: Finder = ({ candles, lines }) => {
  const up = lines?.bands?.Upper, down = lines?.bands?.Lower;
  const from = Math.max(0, candles.length - SQUEEZE_BARS);
  let k = -1;
  const width = (i: number) => up![i]! - down![i]!;
  for (let i = from; up && down && i < candles.length; i++) if (up[i] != null && down[i] != null && (k < 0 || width(i) < width(k))) k = i;
  if (k < 0) return nothing(NO_VALUES, 'No bands to compare');
  return {
    drawings: [{ kind: 'ring', ...own('squeeze', `ring:${candleTime(candles[k]!)}`, 'neutral'), fromTime: candleTime(candles[Math.max(0, k - 6)]!), toTime: candleTime(candles[Math.min(candles.length - 1, k + 1)]!), top: up![k]!, bottom: down![k]!, label: 'Narrowest' }],
    say: `The bands were narrowest ${plural(candles.length - 1 - k, 'bar')} ago, ${price(width(k))} apart. A squeeze says movement was small. It does not say what comes next.`,
    steps: [`Compared the width of the bands on the newest ${plural(candles.length - from, 'bar')}`],
  };
};

const rsiHigh: Finder = ({ candles, lines }) => {
  const rsi = lines?.rsi?.RSI;
  if (!rsi?.some((v) => v !== null)) return nothing(NO_VALUES, 'No RSI on these bars');
  const above = candles.flatMap((_, i) => ((rsi[i] ?? 0) > 70 ? [i] : []));
  const looked = `Read RSI on ${plural(candles.length, 'bar')}`;
  if (!above.length) return nothing('RSI has not been above 70 on these bars.', looked);
  let start = above.at(-1)!;
  const end = start;
  while (above.includes(start - 1)) start--;
  const bars = candles.slice(start, end + 1);
  return {
    drawings: [{ kind: 'zone', ...own('rsi-high', `zone:${candleTime(candles[start]!)}`, 'neutral'), top: Math.max(...bars.map((c) => c.high)), bottom: Math.min(...bars.map((c) => c.low)), startTime: candleTime(candles[start]!), endTime: candleTime(candles[end]!), label: 'RSI over 70' }],
    say: `${above.length} of these ${candles.length} bars had RSI above 70. The newest stretch is marked. In a strong rise it can stay there for long.`,
    steps: [looked],
  };
};

const macdCross: Finder = ({ candles, lines }) => {
  const all = crossings(lines?.macd?.MACD, lines?.macd?.Signal).filter((c) => candles[c.index]);
  const looked = `Compared MACD with its signal line on ${plural(candles.length, 'bar')}`;
  const last = all.at(-1);
  if (!last) return nothing(lines?.macd?.MACD?.some((v) => v !== null) ? 'MACD has not crossed its signal line on these bars.' : NO_VALUES, looked);
  return {
    drawings: all.slice(-2).map((c): MarkDrawing => ({ kind: 'mark', ...own('macd-cross', `mark:${candleTime(candles[c.index]!)}`, c.side > 0 ? 'bullish' : 'bearish'), time: candleTime(candles[c.index]!), label: c.side > 0 ? 'Crossed up' : 'Crossed down' })),
    say: `${plural(all.length, 'cross', 'crosses')} on this chart. The last was ${plural(candles.length - 1 - last.index, 'bar')} ago.`,
    steps: [looked],
  };
};

/** The slope is measured over this many of the newest bars. */
const SLOPE_BARS = 70;

const trendStrength: Finder = ({ candles, lines }) => {
  const adx = lines?.adx?.ADX?.findLast((v) => v !== null);
  if (adx == null) return nothing(NO_VALUES, 'No ADX on these bars');
  const from = Math.max(0, candles.length - SLOPE_BARS);
  const fit = bestFit(candles.slice(from).map((c) => c.close));
  const last = candles.length - 1 - from, up = fit.slope > 0;
  return {
    drawings: [{ kind: 'line', ...own('trend-strength', `line:${candleTime(candles[from]!)}`, up ? 'bullish' : 'bearish'), from: { time: candleTime(candles[from]!), price: fit.at(0) }, to: { time: candleTime(candles.at(-1)!), price: fit.at(last) }, label: 'Slope' }],
    say: `The slope of the last ${last + 1} bars is ${up ? 'up' : 'down'}. ADX is ${adx.toFixed(1)}. A common reading is that above 25 a trend is strong; this one is ${adx > 25 ? 'above' : 'below'} it.`,
    steps: [`Fitted one line to the closes of ${plural(last + 1, 'bar')}`, 'Read ADX from the chart'],
  };
};

const FINDERS: Record<StudyId, Finder> = {
  ...LEVEL_FINDERS,
  ...STRUCTURE_FINDERS,
  ...ZONE_FINDERS,
  ...VOLUME_FINDERS,
  ...DAY_FINDERS,
  ...PATTERN_FINDERS,
  ...CANDLE_FINDERS,
  ...WALK_FINDERS,
  'average-cross': averageCross,
  squeeze,
  'rsi-high': rsiHigh,
  'macd-cross': macdCross,
  'trend-strength': trendStrength,
  'gap-filled': gapFilled,
  'gaps-down': gapsDown,
  'swing-low': lastSwing('low'),
  'swing-high': lastSwing('high'),
  'day-high': dayExtreme('high'),
  'day-low': dayExtreme('low'),
  'support-check': levelCheck('support'),
  'resistance-check': levelCheck('resistance'),
};

/**
 * These speak about now, so the bar that still moves belongs to them. Everything else stands
 * on finished bars: a turn that the moving bar confirms can be gone with the next price.
 */
const NOW: ReadonlySet<StudyId> = new Set<StudyId>(['day-high', 'day-low', 'previous-day', 'opening-range', 'opening-gap', 'opening-gap-filled', 'day-parts', 'morning', 'since-yesterday', 'expiry', 'news', 'my-trades', 'rule-break', 'premium-discount']);

/** These read the part of the chart on screen. */
export const SEES: ReadonlySet<StudyId> = new Set<StudyId>(['swing-points', 'swing-highs', 'swing-lows', 'breakouts', 'explain']);

export function runStudy(id: StudyId, input: StudyInput): StudyResult {
  if (!input.candles.length) return nothing('There are no bars on this chart to look at.', 'No bars');
  return FINDERS[id](NOW.has(id) ? input : { ...input, candles: finishedBars(input) });
}
