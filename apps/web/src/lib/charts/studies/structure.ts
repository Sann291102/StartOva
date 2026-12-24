import type { Candle } from '@startova/types';
import { swings, turns, usualRange, type Swing } from './bars';
import { nothing, pens, plural, price, type Finder } from './kit';
import type { StudyId } from './catalogue';

/** Market structure: the order of highs and lows, and the closes that change it. */

const at = (s: Swing) => [s.index, s.price] as const;
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** HH, HL, LH or LL, by comparing each turn with the one before it on the same side. */
export function named(all: readonly Swing[]): Array<Swing & { name: string; up: boolean | null }> {
  return all.map((t, i) => {
    const before = all.slice(0, i).findLast((p) => p.kind === t.kind);
    if (!before) return { ...t, name: cap(t.kind), up: null };
    const up = t.price > before.price;
    return { ...t, name: `${up ? 'H' : 'L'}${t.kind === 'high' ? 'H' : 'L'}`, up };
  });
}

const structure: Finder = ({ candles }) => {
  const all = named(turns(candles).slice(-9)).slice(-7);
  const highs = all.filter((t) => t.kind === 'high' && t.up !== null), lows = all.filter((t) => t.kind === 'low' && t.up !== null);
  const looked = `Compared ${plural(all.length, 'turn')} with the ones before them`;
  if (!highs.length || !lows.length) return nothing('There are too few turns on these bars to speak of a structure.', looked);
  const pen = pens('structure', candles);
  const [h, l] = [highs.at(-1)!, lows.at(-1)!];
  const say = h.up && l.up ? `The newest high and the newest low are both higher than the ones before, up to ${price(h.price)}. That is the definition of an uptrend on this candle time.`
    : !h.up && !l.up ? `The newest high and the newest low are both lower than the ones before. The last lower high is ${price(h.price)}. That is the definition of a downtrend on this candle time.`
      : `The newest high is ${h.up ? 'higher' : 'lower'} and the newest low is ${l.up ? 'higher' : 'lower'}, so these bars have no clear direction.`;
  return { drawings: all.map((t) => pen.note(at(t), t.kind === 'high' ? 'above' : 'below', t.name, t.up === null ? 'neutral' : t.up ? 'bullish' : 'bearish')), say, steps: [looked] };
};

const swingPoints: Finder = ({ candles }) => {
  const all = swings(candles, 5), highs = all.filter((s) => s.kind === 'high'), lows = all.filter((s) => s.kind === 'low');
  if (!all.length) return nothing('No bar here has five bars on both sides that stay inside it.', 'No swing points');
  const pen = pens('swing-points', candles);
  return {
    drawings: [...(highs.length ? [pen.dots(highs.map(at), 'bearish', 'Highs')] : []), ...(lows.length ? [pen.dots(lows.map(at), 'bullish', 'Lows')] : [])],
    say: `${plural(highs.length, 'swing high')} and ${plural(lows.length, 'swing low')}. Each one has five bars on both sides that do not go beyond it.`,
    steps: [`Compared every bar with ten neighbours`],
  };
};

/** The newest close beyond a turn, with the state of the turns at that moment. */
export function breaks(candles: readonly Candle[]): Array<{ index: number; level: Swing; up: boolean; before: 'up' | 'down' | 'mixed' }> {
  const all = turns(candles), out: ReturnType<typeof breaks> = [];
  for (const level of all) {
    const up = level.kind === 'high';
    // A turn is only known as one after price has left it.
    const index = candles.findIndex((c, i) => i > level.index + 1 && (up ? c.close > level.price : c.close < level.price));
    if (index < 0) continue;
    // Only the newest turn on that side counts: older ones were passed before.
    if (all.some((t) => t.kind === level.kind && t.index > level.index && t.index < index)) continue;
    const past = named(all.filter((t) => t.index <= index)).filter((t) => t.up !== null);
    const h = past.findLast((t) => t.kind === 'high'), l = past.findLast((t) => t.kind === 'low');
    out.push({ index, level, up, before: h?.up && l?.up ? 'up' : h?.up === false && l?.up === false ? 'down' : 'mixed' });
  }
  return out.sort((a, b) => a.index - b.index);
}

const bos: Finder = ({ candles }) => {
  const found = breaks(candles).findLast((b) => b.before === (b.up ? 'up' : 'down') || b.before === 'mixed');
  if (!found) return nothing('No bar here has closed beyond an earlier turn in the direction of the trend, so structure has not broken.', 'Compared every close with the turn before it');
  const { index, level, up } = found, pen = pens('bos', candles), direction = up ? 'bullish' : 'bearish';
  return {
    drawings: [pen.note(at(level), up ? 'above' : 'below', `Old ${level.kind}`), pen.line(at(level), [index, level.price], 'BOS', direction, { dashed: true }), pen.ring(Math.max(0, index - 1), Math.min(candles.length - 1, index + 1), undefined, direction)],
    say: `A bar closed at ${price(candles[index]!.close)}, ${up ? 'above the earlier high' : 'below the earlier low'} of ${price(level.price)}, ${plural(candles.length - 1 - index, 'bar')} ago. That close is the break.`,
    steps: ['Took the newest close beyond an earlier turn'],
  };
};

const choch: Finder = ({ candles }) => {
  const found = breaks(candles).findLast((b) => (b.up ? b.before === 'down' : b.before === 'up'));
  if (!found) return nothing('No close here goes against the order of the turns, so I see no change of character.', 'Compared every close with the turns before it');
  const { index, level, up } = found, pen = pens('choch', candles);
  const before = turns(candles).findLast((t) => t.kind === level.kind && t.index < level.index);
  return {
    drawings: [
      ...(before ? [pen.line(at(before), at(level), up ? 'Lower high' : 'Higher low', up ? 'bearish' : 'bullish')] : []),
      pen.line(at(level), [index, level.price], 'CHoCH', up ? 'bullish' : 'bearish', { dashed: true }),
    ],
    say: `Until then the turns were stepping ${up ? 'down' : 'up'}. Then a close went ${up ? 'above the last lower high' : 'below the last higher low'} at ${price(level.price)}, ${plural(candles.length - 1 - index, 'bar')} ago. That is the first sign against the old trend, not proof of a new one.`,
    steps: ['Took the newest close against the order of the turns'],
  };
};

/** How long, and how flat, a sideways part has to be. */
const RANGE_BARS = 30;

/** The longest newest stretch in which every close stays between two prices that both turned price twice. */
export function findRange(candles: readonly Candle[]) {
  const all = turns(candles), near = usualRange(candles) * 1.2;
  for (let i = 0; i < all.length; i++) {
    const part = all.slice(i), highs = part.filter((t) => t.kind === 'high'), lows = part.filter((t) => t.kind === 'low');
    if (highs.length < 2 || lows.length < 2) break;
    const top = Math.max(...highs.map((t) => t.price)), bottom = Math.min(...lows.map((t) => t.price)), from = part[0]!.index;
    if (candles.length - from < RANGE_BARS) break;
    const flat = highs.every((t) => top - t.price <= near) && lows.every((t) => t.price - bottom <= near);
    if (flat && candles.slice(from).every((c) => c.close <= top + near / 2 && c.close >= bottom - near / 2)) return { from, top, bottom, highs, lows };
  }
  return null;
}

const tradingRange: Finder = ({ candles }) => {
  const r = findRange(candles);
  if (!r) return nothing('No. The turns of these bars are not on two flat lines, so I would not call it sideways.', `Needs two highs and two lows on level lines for ${RANGE_BARS} bars`);
  return {
    drawings: [pens('trading-range', candles).zone(r.from, null, r.top, r.bottom, 'Range')],
    say: `Yes. For ${candles.length - r.from} bars price has stayed between ${price(r.bottom)} and ${price(r.top)}, about ${price(r.top - r.bottom)}.`,
    steps: [`${plural(r.highs.length, 'turn')} at the top, ${r.lows.length} at the bottom`],
  };
};

/** Price closes beyond a turn, comes back to it from the other side, holds, and leaves again. */
export function findRetest(candles: readonly Candle[], up: boolean) {
  const step = usualRange(candles);
  for (const b of breaks(candles).filter((x) => x.up === up).reverse()) {
    let k = -1, left = false;
    for (let i = b.index + 1; i < candles.length; i++) {
      const c = candles[i]!, away = up ? c.close - b.level.price : b.level.price - c.close;
      if (away < -step * 0.25) break;
      // It has to leave the level before coming back can be a test.
      if (!left) { left = (up ? c.high - b.level.price : b.level.price - c.low) > step * 2; continue; }
      const edge = up ? c.low : c.high;
      if (Math.abs(edge - b.level.price) <= step && (k < 0 || (up ? edge < candles[k]!.low : edge > candles[k]!.high))) k = i;
      if (k >= 0 && i > k && away > step * 1.5) return { ...b, retest: k, price: up ? candles[k]!.low : candles[k]!.high };
    }
  }
  return null;
}

function retest(id: StudyId, up: boolean): Finder {
  return ({ candles }) => {
    const looked = `Looked for a close ${up ? 'above a high' : 'below a low'}, a return to it, and a move away`;
    const r = findRetest(candles, up);
    if (!r) return nothing(up ? 'I see no level here that price broke upwards, came back to, and held.' : 'I see no broken support here that price came back to from below.', looked);
    const pen = pens(id, candles), direction = up ? 'bullish' : 'bearish';
    return {
      drawings: [
        pen.level(r.level.price, r.level.index, `${up ? 'Old resistance' : 'Broken support'} ${price(r.level.price)}`),
        pen.ring(Math.max(0, r.index - 1), Math.min(candles.length - 1, r.index + 1), 'Break', direction),
        pen.note([r.retest, r.price], up ? 'below' : 'above', `${up ? 'Retest' : 'Failed retest'} ${price(r.price)}`, direction),
      ],
      say: up
        ? `Price closed above ${price(r.level.price)}, came back to ${price(r.price)}, and turned up from there.`
        : `Support at ${price(r.level.price)} broke. Price came back to ${price(r.price)}, stayed under the old support, and turned down.`,
      steps: [looked],
    };
  };
}

/** A close beyond a level counts as failed when a close comes back inside within this many bars. */
const FALSE_BARS = 3;

const falseBreakout: Finder = ({ candles }) => {
  const looked = `Looked for a close beyond a turn that was taken back within ${FALSE_BARS} bars`;
  const found = breaks(candles).flatMap((b) => {
    const back = candles.findIndex((c, i) => i > b.index && i <= b.index + FALSE_BARS && (b.up ? c.close < b.level.price : c.close > b.level.price));
    return back < 0 ? [] : [{ ...b, back }];
  }).at(-1);
  const last = breaks(candles).at(-1);
  if (!found) return nothing(last ? `The newest break, at ${price(last.level.price)}, was not taken back within ${FALSE_BARS} bars.` : 'No bar here has closed beyond an earlier turn, so there is no breakout to judge.', looked);
  const pen = pens('false-breakout', candles);
  return {
    drawings: [pen.level(found.level.price, found.level.index, `${found.up ? 'Resistance' : 'Support'} ${price(found.level.price)}`, found.up ? 'bearish' : 'bullish'), pen.ring(found.index, found.back, 'Closed back inside')],
    say: `A bar closed ${found.up ? 'above' : 'below'} ${price(found.level.price)}. ${plural(found.back - found.index, 'bar')} later one closed back inside at ${price(candles[found.back]!.close)}. So the break did not hold.`,
    steps: [looked],
  };
};

export const STRUCTURE_FINDERS = {
  structure,
  'swing-points': swingPoints,
  bos,
  choch,
  'trading-range': tradingRange,
  'break-retest': retest('break-retest', true),
  'failed-retest': retest('failed-retest', false),
  'false-breakout': falseBreakout,
} satisfies Partial<Record<StudyId, Finder>>;
