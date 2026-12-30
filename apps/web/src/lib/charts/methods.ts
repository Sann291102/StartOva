import { FAST, FAST_BARS } from './studies/zones';
import { FALSE_BARS, RANGE_BARS } from './studies/structure';
import { TURN_SIZE } from './studies/bars';
import { LEAVES, SWING_BARS, TOGETHER } from './levels';

/**
 * How each kind of drawing is found, in one sentence, with the numbers of the finder itself.
 *
 * Traders do not agree on one definition of these words, so an answer says which one was
 * used. The version goes up when a rule changes: a record then still tells how it was made.
 */
export const METHOD_VERSION = 'chart-studies-1';

const turn = `A turn is the furthest price before the market came back by more than ${TURN_SIZE} usual bars`;
const swing = `A swing has ${SWING_BARS} bars on both sides that do not go beyond it, and price moved at least ${LEAVES} usual bars away from it`;

const RULES: ReadonlyArray<readonly [name: RegExp, rule: string]> = [
  [/^BOS$/, `${turn}. A break of structure is the first close beyond the newest turn in the direction of the trend. A wick alone does not count.`],
  [/^CHoCH$/, `${turn}. A change of character is the first close beyond the newest turn against the order of the turns. A wick alone does not count.`],
  [/trend \(|structure/i, `${turn}. Two higher highs and lows in a row are an uptrend, two lower ones a downtrend, anything else has no clear direction.`],
  [/^(Higher|Lower) |^Swing /, `${swing}. It is higher or lower than the one before it on the same side.`],
  [/^(Support|Resistance)$/, `Swings within ${TOGETHER} usual bars of each other are one zone, and every separate visit that ended with price going away counts as one turn. Strong is three turns or more, medium two, weak one.`],
  [/^Nearest /, 'The nearest swing on that side of the price that no later bar has closed beyond.'],
  [/trend line$/, 'A line through two turns that step up, or down, with at least three touches and no close beyond it in between. Of all such lines the one with the most turns on it is taken.'],
  [/^Fair value gap/, 'Three bars in a row whose first and third do not overlap. The space between them is the gap.'],
  [/^(Demand|Supply) zone$/, `One to three small bars, followed by a move of at least ${FAST} usual bars within ${FAST_BARS} bars.`],
  [/^Order block$/, `The last bar the other way before a move of at least ${FAST} usual bars within ${FAST_BARS} bars that also closed beyond an earlier turn.`],
  [/^Liquidity (above|below)/, 'Two neighbouring turns on one side within a third of a usual bar of each other, with no close beyond them since.'],
  [/^Liquidity sweep$/, 'A turn that price passed by a little, 0.6 to 4 usual bars, and closed back over within 8 bars.'],
  [/^Break(out|down)$/, `A close beyond a support or resistance zone that no close took back within ${FALSE_BARS} bars.`],
  [/^Failed breakout$/, `A close beyond a turn that a later close took back within ${FALSE_BARS} bars.`],
  [/retest$/, 'A close beyond a turn, a move away of two usual bars, a return to within one, and a second move away.'],
  [/^Trading range$/, `At least two highs and two lows on level lines, with every close between them, for ${RANGE_BARS} bars or more.`],
];

/** The rule for one type, or null for a drawing whose own step says what was looked at. */
export const ruleFor = (type: string): string | null => RULES.find(([name]) => name.test(type))?.[1] ?? null;
