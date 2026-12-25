import type { Candle } from '@startova/types';
import { candleTime, type ChartDrawing, type ZoneDrawing } from './drawings';
import { chooseLevels, LEVELS_MOST, SIDES, type LevelRequest, type LevelsRead, type LevelZone, type Side } from './levels';
import { plural, price } from './studies/kit';

/** Levels as shapes on the chart and as sentences. Both come from the same zones, so they cannot disagree. */

export const LEVELS_ID = 'support-resistance';
/** Each side owns its drawings, so one can go while the other stays. */
export const levelSource = (side: Side) => `${LEVELS_ID}@${side}`;
export const span = (z: Pick<LevelZone, 'top' | 'bottom'>) => `${price(z.bottom)} to ${price(z.top)}`;
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const list = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

export function toLevelDrawings(zones: readonly LevelZone[], candles: readonly Candle[]): ChartDrawing[] {
  return zones.flatMap((z): ChartDrawing[] => {
    const time = (bar: number) => candleTime(candles[bar]!), broken = z.brokenAt !== null;
    const own = { tag: 'indicator' as const, source: levelSource(z.side), direction: broken ? 'neutral' as const : z.side === 'support' ? 'bullish' as const : 'bearish' as const };
    const id = `${own.source}:${broken ? 'broken:' : ''}${z.top}`;
    const turns = z.turns.length ? ` · ${plural(z.turns.length, 'turn')}` : '';
    return [
      { kind: 'zone', id, ...own, top: z.top, bottom: z.bottom, startTime: time(z.from), endTime: broken ? time(z.brokenAt!) : null, weight: broken ? 'weak' : z.strength, label: `${broken ? `Broken ${z.side}` : cap(z.side)} ${span(z)}${turns}` },
      ...(z.turns.length ? [{ kind: 'dots' as const, id: `${id}:turns`, ...own, points: z.turns.map((t) => ({ time: time(t.bar), price: t.price })) }] : []),
    ];
  });
}

/** The levels of hers on the chart that still count. A broken one ends at its break. */
export function drawnLevels(drawings: readonly ChartDrawing[], side?: Side): Array<ZoneDrawing & { side: Side }> {
  return (side ? [side] : SIDES).flatMap((s) => drawings.filter((d): d is ZoneDrawing => d.kind === 'zone' && d.source === levelSource(s) && d.endTime === null).map((d) => ({ ...d, side: s })));
}

/** What each request draws: the zones that stand, and with "all" the newest broken one of the side. */
export function levelsFor(read: LevelsRead, side: Side, request: LevelRequest): { stand: LevelZone[]; broken: LevelZone[] } {
  return { stand: chooseLevels(read, side, request), broken: request.scope === 'all' && !request.count ? read.broken.filter((z) => z.side === side).slice(0, 1) : [] };
}

export const STRENGTH_RULE = 'Strong: price turned there three times or more. Medium: twice. Weak: once';
const PAST_ONLY = 'These are places where price turned before. Nobody knows if it turns there again.';

/** "by the newest bar", "14 bars ago". */
export const barsAgo = (n: number) => (n === 0 ? 'by the newest bar' : `${plural(n, 'bar')} ago`);
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

export function levelsInWords(read: LevelsRead, sides: readonly Side[], request: LevelRequest): string {
  const lines = sides.map((side) => {
    const { stand } = levelsFor(read, side, request), way = side === 'support' ? 'up' : 'down', edge = side === 'support' ? 'lowest' : 'highest';
    const said = stand.map((z) => {
      const what = z.outermost ? `${span(z)}, the ${edge} prices on screen` : span(z);
      const why = z.turns.length ? `turned ${way} ${times(z.turns.length)}, ${z.strength}` : `not left yet, so nothing has turned there`;
      return `${what} (${why}${z.was ? `, was ${z.was} before` : ''})`;
    });
    const short = request.count && stand.length < request.count ? ` You asked for ${request.count}${request.count > LEVELS_MOST ? `, I draw ${LEVELS_MOST} at most` : ''}; this part of the chart has ${stand.length}.` : '';
    return `${cap(side)}: ${said.join('; ')}.${short}`;
  });
  const last = read.broken.find((z) => sides.includes(z.side));
  const gone = last ? ` ${cap(last.side)} at ${span(last)} was closed through ${barsAgo(read.to - last.brokenAt!)}, so ${request.scope === 'all' && !request.count ? 'it is grey and ends there' : 'I left it out'}.` : '';
  return `${lines.join(' ')}${gone} ${PAST_ONLY}`;
}

/** Why there can be no levels here. */
export function noLevels(why: { tooFew: number } | { flat: true }, least: number): string {
  return 'flat' in why
    ? 'Price has hardly moved on the part of the chart you see, so there is no top and no bottom to mark. Zoom out, or choose another candle time.'
    : `The part of the chart you see has ${plural(why.tooFew, 'finished bar')}. I need ${least} before a level means anything. Zoom out, or choose a shorter candle time.`;
}

/** The time of a bar the way the chart writes it: in Indian time, and without a clock on daily bars. */
function when(candles: readonly Candle[], bar: number): string {
  const long = candles.length > 1 && candles[1]!.timestamp.getTime() - candles[0]!.timestamp.getTime() >= 20 * 3_600_000;
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(long ? {} : { hour: '2-digit', minute: '2-digit', hour12: false }) }).format(candles[bar]!.timestamp);
}

/** Why one zone is a level, on the bars of now: what turned there, what would end it, and if that has happened. */
export function explainLevel(z: LevelZone, candles: readonly Candle[], read: Pick<LevelsRead, 'to' | 'unit'>): string {
  const up = z.side === 'support', edge = price(up ? z.bottom : z.top), beyond = up ? 'below' : 'above', now = candles[read.to]!.close;
  const name = `${cap(z.side)} ${span(z)}.`;
  const turns = z.turns.length
    ? `Price came ${up ? 'down' : 'up'} to it and turned ${up ? 'up' : 'down'} ${times(z.turns.length)}: ${list(z.turns.slice(-4).map((t) => `${price(t.price)} on ${when(candles, t.bar)}`))}${z.turns.length > 4 ? ', the newest four' : ''}.`
    : `It holds the ${up ? 'lowest' : 'highest'} price on screen, but price has not moved away from it yet.`;
  if (z.brokenAt !== null) return `${name} It no longer counts: a bar closed ${beyond} ${edge} on ${when(candles, z.brokenAt)}, ${barsAgo(read.to - z.brokenAt).replace('by the', 'the')}. Until then: ${turns}${z.retestAt !== null ? ` Price came back to it on ${when(candles, z.retestAt)} and left again on the new side.` : ''}`;
  const fast = z.turns.filter((t) => t.fast).length;
  return [
    name, turns,
    fast ? `${fast === z.turns.length ? (fast > 1 ? 'Each time it' : 'It') : `${cap(times(fast))} it`} left fast, which people call ${up ? 'demand' : 'supply'}.` : '',
    `It is ${z.side} because the last close, ${price(now)}, is ${(up ? now > z.top : now < z.bottom) ? (up ? 'above' : 'below') : 'inside'} it, and no close ${beyond} it has held${z.falseBreaks ? ` (${plural(z.falseBreaks, 'close')} went ${beyond} and came back)` : ''}.`,
    `I call it ${z.strength}, because of ${plural(z.turns.length, 'turn')}.`,
    `A close ${beyond} ${edge} would end it.`,
  ].filter(Boolean).join(' ');
}
export const explainEnd = PAST_ONLY;
