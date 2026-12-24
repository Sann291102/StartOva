import type { Candle } from '@startova/types';
import { candleTime, type ChartDrawing, type DrawingDirection, type LevelDrawing, type NoteDrawing } from '../drawings';
import { detectFVG, nearestGaps, openGaps, toZoneDrawings } from '../fvg';
import { swings, type Swing } from './bars';
import type { StudyId } from './catalogue';

/** What a study may look at: the bars on the screen, and what Tara already drew there. */
export interface StudyInput {
  candles: readonly Candle[];
  lastPrice: number | null;
  drawings: readonly ChartDrawing[];
  /** 'live' while prices arrive. Anything else is said with the answer. */
  fresh: 'live' | 'closed' | 'delayed' | 'late' | 'none';
  /** The clock, so a test can choose it. */
  now: Date;
}

/** Nothing drawn is an answer too: `drawings` is empty and `say` tells why. */
export interface StudyResult {
  drawings: ChartDrawing[];
  /** Said once the drawing is there. Every number comes from the same bars. */
  say: string;
  /** For the trace: what was looked at. */
  steps: string[];
}

type Finder = (input: StudyInput) => StudyResult;

const formatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
export const price = (n: number) => formatter.format(n);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const nothing = (say: string, ...steps: string[]): StudyResult => ({ drawings: [], say, steps });

const own = (id: StudyId, name: string, direction: DrawingDirection) => ({ id: `${id}:${name}`, tag: 'study' as const, source: id, direction });
const note = (id: StudyId, name: string, at: { time: number; price: number }, side: NoteDrawing['side'], label: string, direction: DrawingDirection): NoteDrawing => ({ kind: 'note', ...own(id, name, direction), ...at, side, label });
const level = (id: StudyId, name: string, at: number, fromTime: number, label: string | undefined, direction: DrawingDirection): LevelDrawing => ({ kind: 'level', ...own(id, name, direction), price: at, fromTime, label });

const IST_MS = 5.5 * 3_600_000;
/** The calendar day in India, whatever the clock of the computer says. */
export const indianDay = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
const dayWords = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long' });

/** A swing is confirmed by this many lower highs, or higher lows, on both sides. */
const SWING_BARS = 5;

function lastSwing(kind: Swing['kind']): Finder {
  const id: StudyId = kind === 'low' ? 'swing-low' : 'swing-high';
  return ({ candles }) => {
    const swing = swings(candles, SWING_BARS).filter((s) => s.kind === kind).at(-1);
    const looked = `Looked for a ${kind} with ${SWING_BARS} ${kind === 'low' ? 'higher lows' : 'lower highs'} on both sides, in ${plural(candles.length, 'bar')}`;
    if (!swing) return nothing(`There is no swing ${kind} on these bars yet. One needs ${SWING_BARS} bars on each side that do not go beyond it.`, looked);
    const time = candleTime(candles[swing.index]!), direction = kind === 'low' ? 'bullish' : 'bearish';
    return {
      drawings: [
        note(id, `note:${time}`, { time, price: swing.price }, kind === 'low' ? 'below' : 'above', `Swing ${kind} ${price(swing.price)}`, direction),
        level(id, `level:${time}`, swing.price, time, undefined, direction),
      ],
      say: `The last swing ${kind} is ${price(swing.price)}, ${plural(candles.length - 1 - swing.index, 'bar')} ago.`,
      steps: [looked, `Found it at bar ${swing.index + 1}`],
    };
  };
}

function dayExtreme(side: 'high' | 'low'): Finder {
  const id: StudyId = side === 'high' ? 'day-high' : 'day-low';
  return ({ candles, fresh, now }) => {
    const last = candles.at(-1);
    if (!last) return nothing('There are no bars to read here.', 'No bars');
    const day = indianDay(last.timestamp);
    const bars = candles.filter((c) => indianDay(c.timestamp) === day);
    const best = bars.reduce((a, b) => (side === 'high' ? (b.high > a.high ? b : a) : b.low < a.low ? b : a));
    const at = best[side], today = day === indianDay(now), when = dayWords.format(last.timestamp);
    const old = !today ? '' : fresh === 'late' ? ' New prices have stopped arriving, so this may be old.' : fresh === 'none' ? ' There is no live price here, so this may be old.' : '';
    return {
      drawings: [{ ...level(id, `level:${day}`, at, candleTime(best), `${side === 'high' ? 'High' : 'Low'} ${today ? 'today' : when} ${price(at)}`, side === 'high' ? 'bearish' : 'bullish'), dashed: true }],
      say: `${today ? `Today’s ${side}${fresh === 'closed' ? '' : ' so far'}` : `The newest day here is ${when}. Its ${side}`} is ${price(at)}.${old}`,
      steps: [`Read ${plural(bars.length, 'bar')} of ${when}, Indian time`],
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
  return ({ candles, drawings, lastPrice, fresh }) => {
    const now = lastPrice ?? candles.at(-1)?.close ?? 0;
    const drawn = drawings
      .filter((d): d is LevelDrawing => d.kind === 'level' && d.tag === 'indicator' && d.direction === (role === 'support' ? 'bullish' : 'bearish'))
      .sort((a, b) => Math.abs(a.price - now) - Math.abs(b.price - now))[0];
    if (!drawn) return nothing(`I have not drawn a ${role} on this chart. Say “draw support and resistance” first, then ask me again.`, `No ${role} among my drawings`);
    // The newest bar still moves while prices arrive, and only a close counts.
    const closed = fresh === 'live' || fresh === 'delayed' ? candles.slice(0, -1) : candles;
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

const FINDERS: Record<StudyId, Finder> = {
  'gap-filled': gapFilled,
  'gaps-down': gapsDown,
  'swing-low': lastSwing('low'),
  'swing-high': lastSwing('high'),
  'day-high': dayExtreme('high'),
  'day-low': dayExtreme('low'),
  'support-check': levelCheck('support'),
  'resistance-check': levelCheck('resistance'),
};

export function runStudy(id: StudyId, input: StudyInput): StudyResult {
  return FINDERS[id](input);
}
