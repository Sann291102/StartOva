import type { Candle } from '@startova/types';
import { turns, usualRange, type Swing } from './bars';
import { endsAt, nothing, pens, plural, price, type Finder, type StudyResult } from './kit';
import type { StudyId } from './catalogue';

/**
 * Chart patterns. Each one is a written definition over the turns of the market; what does
 * not fit it is answered with "I do not see one", and a shape that is not finished is
 * called unfinished. A pattern describes bars that are there. It promises nothing.
 */

const at = (s: Swing) => [s.index, s.price] as const;
const mean = (...n: number[]) => n.reduce((a, b) => a + b, 0) / n.length;
/** Only patterns that ended in the newest turns are "this" pattern. */
const NEWEST = 4;

/** The first close beyond a price (or a sloping line) after a bar. */
const closeBeyond = (candles: readonly Candle[], after: number, up: boolean, line: (bar: number) => number) => candles.findIndex((c, i) => i > after && (up ? c.close > line(i) : c.close < line(i)));

/** Tops when `top`, bottoms otherwise: the same definition, upside down. */
function sameHighs(id: StudyId, count: 2 | 3, top: boolean): Finder {
  const kind = top ? 'high' : 'low', name = `${count === 2 ? 'double' : 'triple'} ${top ? 'top' : 'bottom'}`;
  const definition = `${count === 2 ? 'Two' : 'Three'} ${kind}s at about the same price, with a clear ${top ? 'low' : 'high'} between them, after a ${top ? 'rise' : 'fall'}`;
  return ({ candles }) => {
    const all = turns(candles), usual = usualRange(candles);
    for (let j = all.length - 1; j >= Math.max(count * 2 - 2, all.length - NEWEST); j--) {
      if (all[j]!.kind !== kind) continue;
      const own = all.slice(j - (count * 2 - 2), j + 1), tops = own.filter((t) => t.kind === kind), between = own.filter((t) => t.kind !== kind);
      const before = all[j - (count * 2 - 1)], another = all[j - count * 2], next = all[j + 2];
      const line = top ? Math.min(...between.map((t) => t.price)) : Math.max(...between.map((t) => t.price));
      const edge = top ? Math.max(...tops.map((t) => t.price)) : Math.min(...tops.map((t) => t.price));
      const height = Math.abs(edge - line), near = Math.max(height * 0.12, usual * 0.4);
      if (height < usual * 3 || tops.some((t) => Math.abs(t.price - edge) > near)) continue;
      // One more turn at the same price makes it another pattern, or a sideways market.
      if ([another, next].some((t) => t && t.kind === kind && Math.abs(t.price - edge) <= near)) continue;
      // Without a move into it there is nothing that could turn.
      // It has to come from beyond the line between them: inside it, this is only the edge of a range.
      if (!before || Math.abs(edge - before.price) < height * 1.3 || (count === 3 && between.some((t) => Math.abs(t.price - line) > height * 0.35))) continue;
      const cut = closeBeyond(candles, all[j]!.index, !top, () => line), undone = closeBeyond(candles, all[j]!.index, top, () => edge);
      if (undone >= 0 && (cut < 0 || undone < cut)) continue;
      const pen = pens(id, candles), direction = top ? 'bearish' : 'bullish', prices = tops.map((t) => price(t.price));
      const said = count === 2 ? `Two ${kind}s at ${prices.join(' and ')}` : `Three ${kind}s at ${prices[0]}, ${prices[1]} and ${prices[2]}`;
      return {
        drawings: [
          pen.dots(tops.map(at), direction), pen.line(at(tops[0]!), at(tops.at(-1)!), name[0]!.toUpperCase() + name.slice(1), direction),
          pen.level(line, between[0]!.index, `Neckline ${price(line)}`, 'neutral', true),
        ],
        say: cut >= 0
          ? `Yes, by its definition. ${said}, and price then closed ${top ? 'below' : 'above'} ${price(line)}.${endsAt(top ? 'above' : 'below', price(edge))}`
          : `Not finished. ${said}, but price has not closed ${top ? 'below' : 'above'} ${price(line)}. Until then it is only ${count === 2 ? 'two' : 'three'} ${kind}s.`,
        steps: [definition],
      };
    }
    return nothing(`I don’t see a ${name} on these bars, so I have not drawn anything. ${definition} would be one.`, definition);
  };
}

function headShoulders(id: StudyId, top: boolean): Finder {
  const kind = top ? 'high' : 'low', name = top ? 'head and shoulders' : 'inverse head and shoulders';
  const definition = `Three ${kind}s, the middle one clearly ${top ? 'higher' : 'lower'}, the outer two alike, and a line through the two ${top ? 'lows' : 'highs'} between them`;
  return ({ candles }) => {
    const all = turns(candles), usual = usualRange(candles);
    for (let j = all.length - 1; j >= Math.max(4, all.length - NEWEST); j--) {
      const [left, a, head, b, right] = all.slice(j - 4, j + 1) as [Swing, Swing, Swing, Swing, Swing], start = all[j - 5];
      if (right.kind !== kind) continue;
      const neck = mean(a.price, b.price), height = Math.abs(head.price - neck), over = (t: Swing) => (top ? head.price - t.price : t.price - head.price);
      if (height < usual * 4 || Math.min(over(left), over(right)) < height * 0.2 || Math.abs(left.price - right.price) > height * 0.25 || Math.abs(a.price - b.price) > height * 0.35) continue;
      // The shoulders stand out from the line themselves.
      if (Math.min(Math.abs(left.price - neck), Math.abs(right.price - neck)) < height * 0.2) continue;
      const line = (bar: number) => a.price + ((b.price - a.price) * (bar - a.index)) / (b.index - a.index);
      const cut = closeBeyond(candles, right.index, !top, line), undone = closeBeyond(candles, right.index, top, () => right.price);
      if (undone >= 0 && (cut < 0 || undone < cut)) continue;
      const pen = pens(id, candles), direction = top ? 'bearish' : 'bullish', side = top ? 'above' : 'below';
      const path = [...(start ? [start] : []), left, a, head, b, right];
      return {
        drawings: [
          ...path.slice(1).map((t, i) => pen.line(at(path[i]!), at(t), undefined, direction)),
          pen.note(at(head), side, 'Head', direction), pen.note(at(left), side, 'Shoulder', direction), pen.note(at(right), side, 'Shoulder', direction),
          pen.line(at(a), at(b), 'Neckline', 'neutral', { on: true, dashed: true }),
        ],
        say: `${cut >= 0 ? 'Yes.' : 'Not finished.'} The head is ${price(head.price)}, with shoulders at ${price(left.price)} and ${price(right.price)}. ${cut >= 0 ? `Price has closed ${top ? 'below' : 'above'} the neckline.${endsAt(top ? 'above' : 'below', 'the right shoulder')}` : `Price has not closed ${top ? 'below' : 'above'} the neckline yet.`}`,
        steps: [definition],
      };
    }
    return nothing(`I don’t see ${top ? 'a' : 'an'} ${name} on these bars, so I have not drawn anything.`, definition);
  };
}

type Shape = 'rectangle' | 'ascending triangle' | 'descending triangle' | 'symmetrical triangle' | 'rising wedge' | 'falling wedge' | 'rising channel' | 'falling channel';
interface Line { value: (bar: number) => number; points: Swing[] }

function through(points: Swing[]): Line {
  const x = mean(...points.map((p) => p.index)), y = mean(...points.map((p) => p.price));
  const slope = points.reduce((s, p) => s + (p.index - x) * (p.price - y), 0) / points.reduce((s, p) => s + (p.index - x) ** 2, 0);
  return { value: (bar) => y + slope * (bar - x), points };
}

/** Two straight sides around the newest turns, named by how they run. */
export function sidesOf(candles: readonly Candle[]): { shape: Shape; top: Line; bottom: Line; from: number; to: number } | null {
  const all = turns(candles), usual = usualRange(candles);
  // Four turns are any two swings. The fifth is the first one that could have missed its line.
  for (let count = Math.min(8, all.length); count >= 5; count--) {
    for (let skip = 0; skip <= 2 && all.length - skip >= count; skip++) {
      const part = all.slice(all.length - skip - count, all.length - skip), highs = part.filter((t) => t.kind === 'high'), lows = part.filter((t) => t.kind === 'low');
      if (highs.length < 2 || lows.length < 2) continue;
      const top = through(highs), bottom = through(lows), from = part[0]!.index, to = part.at(-1)!.index;
      const first = top.value(from) - bottom.value(from), last = top.value(to) - bottom.value(to);
      if (first < usual * 2 || last <= 0) continue;
      // Every turn is on its side, and no close in between leaves the two lines.
      if ([...highs.map((t) => t.price - top.value(t.index)), ...lows.map((t) => t.price - bottom.value(t.index))].some((d) => Math.abs(d) > usual * 0.9)) continue;
      if (candles.slice(from, to + 1).some((c, i) => c.close > top.value(from + i) + usual || c.close < bottom.value(from + i) - usual)) continue;
      const wide = Math.max(first, last), up = (top.value(to) - top.value(from)) / wide, down = (bottom.value(to) - bottom.value(from)) / wide, flat = (d: number) => Math.abs(d) < 0.17;
      const shape: Shape | null = flat(up) && flat(down) ? 'rectangle'
        : last / first <= 0.72
          ? flat(up) && down > 0 ? 'ascending triangle' : flat(down) && up < 0 ? 'descending triangle' : up < 0 && down > 0 ? 'symmetrical triangle' : up > 0 && down > 0 ? 'rising wedge' : up < 0 && down < 0 ? 'falling wedge' : null
          : last / first <= 1.4 && !flat(up) && !flat(down) && up > 0 === down > 0 ? (up > 0 ? 'rising channel' : 'falling channel') : null;
      if (shape) return { shape, top, bottom, from, to };
    }
  }
  return null;
}

const ABOUT: Record<Shape, (s: { top: Line; bottom: Line; from: number; to: number }) => string> = {
  rectangle: (s) => `A box about ${price(s.top.value(s.to) - s.bottom.value(s.to))} high, with ${plural(s.top.points.length, 'turn')} on top and ${s.bottom.points.length} below.`,
  'ascending triangle': (s) => `Highs stop near ${price(s.top.value(s.to))} while the lows climb.`,
  'descending triangle': (s) => `Lows hold near ${price(s.bottom.value(s.to))} while the highs fall.`,
  'symmetrical triangle': (s) => `The two sides close in from ${price(s.top.value(s.from) - s.bottom.value(s.from))} to ${price(s.top.value(s.to) - s.bottom.value(s.to))}. The shape alone does not say which way it ends.`,
  'rising wedge': () => 'Both sides rise, but the lower side rises faster, so they close in.',
  'falling wedge': () => 'Both sides fall, but the upper side falls faster, so they close in.',
  'rising channel': (s) => `Lows and highs rise at about the same slope. The two sides are about ${price(s.top.value(s.to) - s.bottom.value(s.to))} apart.`,
  'falling channel': (s) => `Highs and lows fall at about the same slope. The two sides are about ${price(s.top.value(s.to) - s.bottom.value(s.to))} apart.`,
};

const an = (word: string) => `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;

function twoSides(id: StudyId, asked: string, shapes: readonly Shape[]): Finder {
  return ({ candles }) => {
    const s = sidesOf(candles), looked = 'Fitted a line to the newest highs and one to the newest lows';
    if (!s || !shapes.includes(s.shape)) return nothing(`${s ? `No ${asked}: the two sides here make ${an(s.shape)}.` : `I don’t see ${an(asked)} on these bars: the newest highs and lows do not stand on two straight lines.`} I have not drawn anything.`, looked);
    const up = closeBeyond(candles, s.to, true, (i) => s.top.value(i)), down = closeBeyond(candles, s.to, false, (i) => s.bottom.value(i));
    const out = up >= 0 && (down < 0 || up < down) ? `Price has since closed above the upper side.` : down >= 0 ? `Price has since closed below the lower side.` : 'Price is still between the two sides.';
    const pen = pens(id, candles), side = (line: Line, label: string, direction: 'bullish' | 'bearish') => { const [a, b] = [line.points[0]!.index, line.points.at(-1)!.index]; return pen.line([a, line.value(a)], [b, line.value(b)], label, direction, { on: true }); };
    return { drawings: [side(s.top, 'Upper side', 'bearish'), side(s.bottom, 'Lower side', 'bullish')], say: `Yes, ${an(s.shape)}. ${ABOUT[s.shape](s)} ${out}`, steps: [looked, `${plural(s.top.points.length + s.bottom.points.length, 'turn')} on the two lines`] };
  };
}

/** A pole is a fast move of at least this many usual bars, and the rest gives back less than half of it. */
const POLE = 8;

/** A fast move, then a short pause between two lines: a flag when they lean back, a pennant when they close in. */
export function findFlag(candles: readonly Candle[]): { up: boolean; pennant: boolean; a: Swing; b: Swing; top: Line; bottom: Line; end: number } | null {
  const usual = usualRange(candles), all = turns(candles).slice(-8);
  for (let k = all.length - 1; k > 0; k--) {
    const a = all[k - 1]!, b = all[k]!, size = Math.abs(b.price - a.price), up = b.price > a.price;
    if (size < usual * POLE || size / (b.index - a.index) < usual * 0.45) continue;
    const beyond = candles.findIndex((c, i) => i > b.index && (up ? c.close > b.price : c.close < b.price)), end = beyond < 0 ? candles.length : beyond;
    const rest = candles.slice(b.index, end);
    if (rest.length < 8 || rest.length > (b.index - a.index) * 2.5) continue;
    if (rest.some((c) => (up ? b.price - c.low : c.high - b.price) > size * 0.5)) continue;
    // The pause is small, so its turns are looked for with a finer measure.
    const small = turns(rest, (1.6 * usual) / (usualRange(rest) || usual)).map((t) => ({ ...t, index: t.index + b.index }));
    const highs = small.filter((t) => t.kind === 'high'), lows = small.filter((t) => t.kind === 'low');
    if (up ? highs.length < 2 || lows.length < 1 : lows.length < 2 || highs.length < 1) continue;
    const low = rest.reduce((m, c, i) => (up ? c.low < rest[m]!.low : c.high > rest[m]!.high) ? i : m, 0);
    const far: Swing = { index: b.index + low, price: up ? rest[low]!.low : rest[low]!.high, kind: up ? 'low' : 'high' };
    const other = up ? lows : highs;
    if (!other.some((t) => t.index === far.index)) other.push(far);
    other.sort((x, y) => x.index - y.index);
    if (other.length < 2) continue;
    const top = through(highs), bottom = through(lows), from = Math.max(highs[0]!.index, lows[0]!.index), to = Math.max(highs.at(-1)!.index, lows.at(-1)!.index);
    const wide = top.value(from) - bottom.value(from), last = top.value(to) - bottom.value(to), lean = (l: Line) => l.value(to) - l.value(from);
    if (wide <= 0 || last < 0) continue;
    const back = up ? lean(top) < 0 : lean(bottom) > 0;
    if (!back) continue;
    const pennant = up ? lean(bottom) > 0 : lean(top) < 0;
    if (pennant && last > wide * 0.75) continue;
    return { up, pennant, a, b, top, bottom, end };
  }
  return null;
}

function flag(id: 'flag' | 'pennant'): Finder {
  return ({ candles }): StudyResult => {
    const f = findFlag(candles), looked = 'Looked for a fast move, then a short pause between two lines that gives back less than half';
    if (!f || f.pennant !== (id === 'pennant')) return nothing(`${f ? `No ${id}: after the fast move the two sides of the pause ${f.pennant ? 'close in, which is a pennant' : 'lean back side by side, which is a flag'}.` : `I don’t see a ${id} on these bars.`} I have not drawn anything.`, looked);
    const pen = pens(id, candles), direction = f.up ? 'bullish' : 'bearish', size = price(Math.abs(f.b.price - f.a.price));
    const side = (l: Line, label?: string) => pen.line([l.points[0]!.index, l.value(l.points[0]!.index)], [l.points.at(-1)!.index, l.value(l.points.at(-1)!.index)], label);
    return {
      drawings: [pen.line(at(f.a), at(f.b), 'Pole', direction), side(f.top), side(f.bottom, id === 'flag' ? 'Flag' : 'Pennant')],
      say: id === 'flag' ? `Yes, a ${f.up ? 'bull' : 'bear'} flag. A fast ${f.up ? 'rise' : 'fall'} of ${size}, then a small ${f.up ? 'pullback between two falling' : 'climb between two rising'} lines.` : `A pennant: a fast ${f.up ? 'rise' : 'fall'} of ${size}, then a short pause whose two sides close in.`,
      steps: [looked],
    };
  };
}

/** How much of the time price spent in the lowest 40% of a dip. A straight V spends 40%, a round one far more. */
export function roundness(candles: readonly Candle[], a: number, b: number, low: number, rim: number): number {
  const bars = candles.slice(a, b + 1), line = low + (rim - low) * 0.4;
  return bars.filter((c) => (rim > low ? c.close <= line : c.close >= line)).length / (bars.length || 1);
}
const ROUND = 0.5;

const cup: Finder = ({ candles }) => {
  const usual = usualRange(candles), looked = 'Looked for a round dip between two equal highs, then a smaller dip';
  const highs = turns(candles).filter((t) => t.kind === 'high'), pairs = highs.flatMap((b, j) => highs.slice(0, j).map((a) => [a, b] as const)).reverse();
  for (const [a, b] of pairs) {
    if (b.index - a.index < 25) continue;
    // Everything between the two rims is the cup, whatever small turns it has.
    const between = candles.slice(a.index, b.index + 1), deepest = between.reduce((m, c, i) => (c.low < between[m]!.low ? i : m), 0), low = { index: a.index + deepest, price: between[deepest]!.low };
    if (highs.some((t) => t.index > a.index && t.index < b.index && t.price > Math.min(a.price, b.price))) continue;
    const rim = Math.min(a.price, b.price), deep = rim - low.price;
    if (deep < usual * 5 || Math.abs(a.price - b.price) > deep * 0.2 || roundness(candles, a.index, b.index, low.price, rim) < ROUND) continue;
    const out = closeBeyond(candles, b.index, true, () => Math.max(a.price, b.price)), rest = candles.slice(b.index + 1, out < 0 ? undefined : out);
    if (rest.length < 3) continue;
    const dip = rest.reduce((m, c, i) => (c.low < rest[m]!.low ? i : m), 0), depth = b.price - rest[dip]!.low;
    if (depth > deep * 0.5) continue;
    const pen = pens('cup', candles), middle = (a.index + b.index) / 2, half = (b.index - a.index) / 2, points: Array<[number, number]> = [];
    for (let i = a.index; i <= b.index; i++) points.push([i, low.price + deep * ((i - middle) / half) ** 2]);
    return {
      drawings: [pen.curve(points, 'Cup'), pen.line(at(b), [b.index + 1 + dip, rest[dip]!.low], 'Handle'), pen.level(rim, a.index, `Rim ${price(rim)}`, 'neutral', true)],
      say: `A round base from ${price(a.price)} down to ${price(low.price)} and back, then a smaller dip. ${out >= 0 ? 'Price has closed above the rim.' : 'Price has not closed above the rim yet.'}`,
      steps: [looked],
    };
  }
  return nothing('I don’t see a cup and handle on these bars, so I have not drawn anything.', looked);
};

const turnShape: Finder = ({ candles }) => {
  const all = turns(candles, 4), looked = 'Measured how long price stayed near the turn';
  // The turn with the biggest moves on both sides.
  let best = -1, size = 0;
  for (let i = 1; i < all.length; i++) {
    const after = all[i + 1]?.price ?? candles.at(-1)!.close, s = Math.min(Math.abs(all[i]!.price - all[i - 1]!.price), Math.abs(after - all[i]!.price));
    if (s >= size * 0.98) { best = i; size = Math.max(s, size); }
  }
  if (best < 0 || size < usualRange(candles) * 5) return nothing('There is no big turn on these bars to judge.', looked);
  const t = all[best]!, before = all[best - 1]!, low = t.kind === 'low', next = all[best + 1];
  const end = next?.index ?? candles.length - 1, edge = next?.price ?? candles.at(-1)!.close;
  const rim = low ? Math.min(before.price, edge) : Math.max(before.price, edge);
  // Both sides are cut at the same height, or one long side would hide the other.
  const from = candles.findLastIndex((c, i) => i < t.index && (low ? c.high >= rim : c.low <= rim)), reached = candles.findIndex((c, i) => i > t.index && (low ? c.high >= rim : c.low <= rim)), part = roundness(candles, Math.max(0, from), reached < 0 ? end : reached, t.price, rim);
  const round = part >= ROUND, pen = pens('turn-shape', candles);
  return {
    drawings: [pen.line(at(before), at(t), undefined, low ? 'bearish' : 'bullish'), pen.line(at(t), [end, edge], undefined, low ? 'bullish' : 'bearish'), pen.note(at(t), low ? 'below' : 'above', round ? 'Round' : `One sharp ${t.kind}`)],
    say: round ? `A round turn: price spent ${Math.round(part * 100)}% of the time near the ${t.kind} at ${price(t.price)}.` : `A V: one sharp ${t.kind} at ${price(t.price)}, with no base around it.`,
    steps: [looked, `${Math.round(part * 100)}% of the bars in the outer part; a straight V has about 40%`],
  };
};

export const PATTERN_FINDERS = {
  'double-top': sameHighs('double-top', 2, true),
  'double-bottom': sameHighs('double-bottom', 2, false),
  'triple-top': sameHighs('triple-top', 3, true),
  'triple-bottom': sameHighs('triple-bottom', 3, false),
  'head-shoulders': headShoulders('head-shoulders', true),
  'inverse-head-shoulders': headShoulders('inverse-head-shoulders', false),
  channel: twoSides('channel', 'channel', ['rising channel', 'falling channel']),
  triangle: twoSides('triangle', 'triangle', ['ascending triangle', 'descending triangle', 'symmetrical triangle']),
  wedge: twoSides('wedge', 'wedge', ['rising wedge', 'falling wedge']),
  rectangle: twoSides('rectangle', 'box', ['rectangle']),
  flag: flag('flag'),
  pennant: flag('pennant'),
  cup,
  'turn-shape': turnShape,
} satisfies Partial<Record<StudyId, Finder>>;
