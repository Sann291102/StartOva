import type { Candle } from '@startova/types';
import { usualRange } from './bars';
import { finishedBars, nothing, pens, plural, price, type Finder } from './kit';
import type { StudyId } from './catalogue';

/**
 * Candle patterns: one to three bars with a written definition. `u` is the usual range of
 * a bar on this chart, so "big" and "small" mean the same on every market.
 */
const body = (c: Candle) => Math.abs(c.close - c.open);
const size = (c: Candle) => c.high - c.low;
const up = (c: Candle) => c.close > c.open;
const upper = (c: Candle) => c.high - Math.max(c.open, c.close);
const lower = (c: Candle) => Math.min(c.open, c.close) - c.low;
const top = (c: Candle) => Math.max(c.open, c.close);
const bottom = (c: Candle) => Math.min(c.open, c.close);

interface CandlePattern {
  id: StudyId;
  name: string;
  /** How many bars it has. */
  bars: number;
  direction: 'bullish' | 'bearish' | 'neutral';
  /** The bars of the pattern, oldest first; `came` is how price moved in the five bars before. */
  is: (c: Candle[], u: number, came: number) => boolean;
  say: (c: Candle[]) => string;
}

const doji = (c: Candle, u: number) => size(c) >= u * 0.8 && body(c) <= size(c) * 0.08;

export const CANDLE_PATTERNS: readonly CandlePattern[] = [
  { id: 'dragonfly-doji', name: 'Dragonfly doji', bars: 1, direction: 'bullish', is: ([c], u) => doji(c!, u) && lower(c!) >= size(c!) * 0.8, say: () => 'A dragonfly doji: a long lower wick, with open and close near the top.' },
  { id: 'gravestone-doji', name: 'Gravestone doji', bars: 1, direction: 'bearish', is: ([c], u) => doji(c!, u) && upper(c!) >= size(c!) * 0.8, say: () => 'A gravestone doji: a long upper wick, with open and close near the bottom.' },
  { id: 'doji', name: 'Doji', bars: 1, direction: 'neutral', is: ([c], u) => doji(c!, u) && upper(c!) < size(c!) * 0.8 && lower(c!) < size(c!) * 0.8, say: () => 'A doji: it opened and closed at almost the same price. Neither side finished ahead in this bar.' },
  { id: 'hammer', name: 'Hammer', bars: 1, direction: 'bullish', is: ([c], u, came) => came < 0 && size(c!) >= u && body(c!) > size(c!) * 0.08 && lower(c!) >= body(c!) * 2 && upper(c!) <= size(c!) * 0.15, say: ([c]) => `A hammer: small body, and a lower wick ${(lower(c!) / body(c!)).toFixed(1)} times the body. Price fell, then came back before the close.` },
  { id: 'shooting-star', name: 'Shooting star', bars: 1, direction: 'bearish', is: ([c], u, came) => came > 0 && size(c!) >= u && body(c!) > size(c!) * 0.08 && upper(c!) >= body(c!) * 2 && lower(c!) <= size(c!) * 0.15, say: () => 'A shooting star: price rose during the bar, then gave it all back. The long wick is above.' },
  { id: 'marubozu', name: 'Marubozu', bars: 1, direction: 'neutral', is: ([c], u) => body(c!) >= u * 1.5 && body(c!) >= size(c!) * 0.93, say: ([c]) => `A marubozu: it opened at the ${up(c!) ? 'low' : 'high'} and closed near the ${up(c!) ? 'high' : 'low'}, so almost no wicks.` },
  { id: 'morning-star', name: 'Morning star', bars: 3, direction: 'bullish', is: ([a, b, c], u) => !up(a!) && body(a!) >= u * 1.2 && body(b!) <= body(a!) * 0.4 && top(b!) <= (a!.open + a!.close) / 2 && up(c!) && c!.close > (a!.open + a!.close) / 2, say: () => 'Three bars: a big fall, a small pause, then a big rise that closes past the middle of the first.' },
  { id: 'evening-star', name: 'Evening star', bars: 3, direction: 'bearish', is: ([a, b, c], u) => up(a!) && body(a!) >= u * 1.2 && body(b!) <= body(a!) * 0.4 && bottom(b!) >= (a!.open + a!.close) / 2 && !up(c!) && c!.close < (a!.open + a!.close) / 2, say: () => 'Three bars: a big rise, a small pause, then a big fall that closes past the middle of the first.' },
  { id: 'white-soldiers', name: 'Three white soldiers', bars: 3, direction: 'bullish', is: (all, u) => all.every((c) => up(c) && body(c) >= u * 0.9 && upper(c) <= size(c) * 0.25) && [1, 2].every((i) => all[i]!.close > all[i - 1]!.close && all[i]!.open >= all[i - 1]!.open && all[i]!.open <= all[i - 1]!.close), say: () => 'Yes: three rising bars in a row, each closing near its high and opening inside the bar before.' },
  { id: 'black-crows', name: 'Three black crows', bars: 3, direction: 'bearish', is: (all, u) => all.every((c) => !up(c) && body(c) >= u * 0.9 && lower(c) <= size(c) * 0.25) && [1, 2].every((i) => all[i]!.close < all[i - 1]!.close && all[i]!.open <= all[i - 1]!.open && all[i]!.open >= all[i - 1]!.close), say: () => 'Yes: three falling bars in a row, each closing near its low and opening inside the bar before.' },
  { id: 'bullish-engulfing', name: 'Bullish engulfing', bars: 2, direction: 'bullish', is: ([a, b], u) => !up(a!) && up(b!) && body(a!) >= u * 0.3 && body(b!) >= body(a!) * 1.15 && b!.open <= a!.close && b!.close >= a!.open, say: () => 'Yes. The rising body covers the whole falling body before it.' },
  { id: 'bearish-engulfing', name: 'Bearish engulfing', bars: 2, direction: 'bearish', is: ([a, b], u) => up(a!) && !up(b!) && body(a!) >= u * 0.3 && body(b!) >= body(a!) * 1.15 && b!.open >= a!.close && b!.close <= a!.open, say: () => 'Yes. The falling body covers the whole rising body before it.' },
  { id: 'harami', name: 'Harami', bars: 2, direction: 'neutral', is: ([a, b], u) => body(a!) >= u * 1.2 && up(a!) !== up(b!) && body(b!) <= body(a!) * 0.5 && body(b!) >= u * 0.1 && top(b!) < top(a!) && bottom(b!) > bottom(a!), say: ([a, b]) => `A harami: a small ${up(b!) ? 'rising' : 'falling'} body inside the big ${up(a!) ? 'rising' : 'falling'} body before it.` },
  { id: 'tweezer-lows', name: 'Tweezer lows', bars: 2, direction: 'bullish', is: ([a, b], u) => !up(a!) && up(b!) && Math.abs(a!.low - b!.low) <= u * 0.04 && size(a!) >= u * 0.8 && size(b!) >= u * 0.8, say: ([a, b]) => `Two bars in a row with the same low, ${price(Math.min(a!.low, b!.low))}.` },
  { id: 'inside-bar', name: 'Inside bar', bars: 2, direction: 'neutral', is: ([a, b]) => b!.high < a!.high && b!.low > a!.low, say: ([, b]) => `Yes. The second bar, ${price(b!.low)} to ${price(b!.high)}, fits fully inside the first.` },
  { id: 'outside-bar', name: 'Outside bar', bars: 2, direction: 'neutral', is: ([a, b]) => b!.high > a!.high && b!.low < a!.low, say: () => 'Yes, an outside bar. Its high is higher and its low is lower than the bar before.' },
];

/** Does the pattern end at this bar? */
export function endsHere(p: CandlePattern, candles: readonly Candle[], i: number, u: number): boolean {
  const first = i - p.bars + 1;
  if (first < 0) return false;
  const came = first >= 5 ? candles[first - 1]!.close - candles[first - 5]!.close : 0;
  return p.is(candles.slice(first, i + 1), u, came);
}

/** Bars on both sides to see a small pattern in its place. */
const around = (from: number, to: number) => ({ from: Math.max(0, from - 16), to: to + 14 });
/** Further back than this a candle is not what somebody means by "this". */
const SEARCH = 200;

const FINDERS = Object.fromEntries(CANDLE_PATTERNS.map((p): [StudyId, Finder] => [p.id, (input) => {
  const { candles } = input;
  const u = usualRange(candles), end = finishedBars(input).length - 1, from = Math.max(0, end - SEARCH), looked = `Compared the newest ${plural(Math.max(0, end - from + 1), 'finished bar')} with its definition`;
  for (let i = end; i >= from; i--) {
    if (!endsHere(p, candles, i, u)) continue;
    const first = i - p.bars + 1;
    return { drawings: [pens(p.id, candles).ring(first, i, p.name, p.direction)], say: `${p.say(candles.slice(first, i + 1))} It is ${i === end ? 'the newest finished bar' : `${plural(end - i, 'bar')} back`}.`, steps: [looked], closer: around(first, i) };
  }
  return nothing(`I don’t see ${/^[AEIOU]/.test(p.name) ? 'an' : 'a'} ${p.name.toLowerCase()} on these bars, so I have not drawn anything.`, looked);
}])) as Record<StudyId, Finder>;

const thisCandle: Finder = (input) => {
  const { candles } = input, u = usualRange(candles), i = finishedBars(input).length - 1, c = candles[i];
  if (!c) return nothing('There is no finished bar here to look at.', 'No finished bar');
  const p = CANDLE_PATTERNS.find((x) => endsHere(x, candles, i, u)), first = i - (p?.bars ?? 1) + 1;
  const plain = `${up(c) ? 'A rising' : c.close < c.open ? 'A falling' : 'An unchanged'} bar: opened at ${price(c.open)}, closed at ${price(c.close)}, high ${price(c.high)}, low ${price(c.low)}. Its body is ${size(c) ? Math.round((100 * body(c)) / size(c)) : 0}% of its range, and the range is ${u ? (size(c) / u).toFixed(1) : '0'} times a usual bar here.`;
  return {
    drawings: [pens('this-candle', candles).ring(first, i, p?.name ?? 'This bar', p?.direction ?? 'neutral')],
    say: `The newest finished bar. ${p ? p.say(candles.slice(first, i + 1)).replace(/^Yes[.:,] */, '') : plain}`,
    steps: [`Compared it with ${CANDLE_PATTERNS.length} definitions`],
    closer: around(first, i),
  };
};

/** Asked without a side: the newer of the two. */
const engulfing: Finder = (input) => {
  const [a, b] = [FINDERS['bullish-engulfing'](input), FINDERS['bearish-engulfing'](input)];
  const newer = !b.drawings.length || (a.closer?.to ?? -1) > (b.closer?.to ?? -1) ? a : b;
  if (!newer.drawings.length) return nothing('I don’t see an engulfing candle on these bars, so I have not drawn anything.', ...newer.steps);
  return { ...newer, drawings: newer.drawings.map((d) => ({ ...d, source: 'engulfing', id: `engulfing:${d.id}` })) };
};

export const CANDLE_FINDERS = { ...FINDERS, engulfing, 'this-candle': thisCandle };
