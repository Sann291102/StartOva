import { bestFit, swings, turns, usualRange, type Swing } from './bars';
import { endsAt, nothing, pens, percent, plural, price, shapesOf, type Finder } from './kit';
import type { StudyId } from './catalogue';

/** Levels and lines: what holds price from below or above, and measures of a move. */

const at = (s: Swing) => [s.index, s.price] as const;
/** A swing here has five bars on both sides that do not go further. */
const SWING_BARS = 5;

/** The nearest swing on one side of the price that no later bar has closed beyond. */
function nearestSwing(id: StudyId, side: 'low' | 'high'): Finder {
  return ({ candles, lastPrice }) => {
    const now = lastPrice ?? candles.at(-1)?.close ?? 0, word = side === 'low' ? 'support' : 'resistance';
    const beyond = (close: number, level: number) => (side === 'low' ? close < level : close > level);
    const all = swings(candles, SWING_BARS).filter((s) => s.kind === side);
    const whole = all.filter((s) => (side === 'low' ? s.price < now : s.price > now) && !candles.slice(s.index + 1).some((c) => beyond(c.close, s.price)));
    const looked = `Found ${plural(all.length, `swing ${side}`)}, ${whole.length} that no later bar closed ${side === 'low' ? 'below' : 'above'}`;
    const best = whole.sort((a, b) => Math.abs(a.price - now) - Math.abs(b.price - now))[0];
    if (!best) return nothing(`I see no ${word} on these bars: price is ${side === 'low' ? 'below every swing low' : 'above every swing high'} that still counts.`, looked);
    const near = usualRange(candles) * 0.5;
    const times = all.filter((s) => Math.abs(s.price - best.price) <= near).length;
    const pen = pens(id, candles), direction = side === 'low' ? 'bullish' : 'bearish';
    const drawings = [pen.dots([at(best)], direction), pen.level(best.price, best.index, `Swing ${side} ${price(best.price)}`, direction)];
    return {
      drawings,
      facts: [{ type: `Nearest ${word}`, direction, shapes: shapesOf(...drawings), settledAt: pen.time(best.index + SWING_BARS), settledBy: 'swing', points: [{ role: `Swing ${side}`, price: best.price, time: pen.time(best.index) }], seen: [`${SWING_BARS} bars on both sides did not go beyond it, and no later bar closed beyond it. Price turned near it ${plural(times, 'time')}`], ends: [{ side: side === 'low' ? 'below' : 'above', price: best.price, by: 'close', makes: 'over' }], strength: times >= 3 ? 'strong' : times === 2 ? 'medium' : 'weak' }],
      say: `The nearest swing ${side} is ${price(best.price)}, ${price(Math.abs(now - best.price))} ${side === 'low' ? 'below' : 'above'} the last price. ${times === 1 ? 'It has turned price once so far.' : `Price turned near it ${times} times.`}`,
      steps: [looked],
    };
  };
}

/** The last swing high and the last swing low, together. */
const swingRange: Finder = ({ candles }) => {
  const all = swings(candles, SWING_BARS), high = all.findLast((s) => s.kind === 'high'), low = all.findLast((s) => s.kind === 'low');
  const looked = `Found ${plural(all.length, 'swing')} with ${SWING_BARS} bars on both sides`;
  if (!high || !low) return nothing('These bars do not have both a swing high and a swing low yet.', looked);
  const pen = pens('swing-range', candles);
  return {
    drawings: [
      pen.note(at(high), 'above', `Swing high ${price(high.price)}`, 'bearish'), pen.level(high.price, high.index, undefined, 'bearish'),
      pen.note(at(low), 'below', `Swing low ${price(low.price)}`, 'bullish'), pen.level(low.price, low.index, undefined, 'bullish'),
    ],
    say: `Last swing high ${price(high.price)}, last swing low ${price(low.price)}. The distance is ${price(high.price - low.price)}.`,
    steps: [looked],
  };
};

/**
 * A trend line joins two turns on one side, the later one higher (or lower), and no bar in
 * between closes beyond it. Price has to have come to it a third time, or any two turns
 * would do. Of all such lines the one that the most turns sit on is taken, then the newest. A close through it afterwards is said, because then it is broken.
 */
export function findTrendLine(candles: Parameters<typeof turns>[0], side: 'low' | 'high') {
  const points = turns(candles).filter((t) => t.kind === side).slice(-6);
  const slack = usualRange(candles) * 0.5;
  const good = (close: number, line: number) => (side === 'low' ? close >= line - slack : close <= line + slack);
  let best: { a: Swing; b: Swing; on: Swing[]; value: (bar: number) => number } | null = null;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i]!, b = points[j]!;
      if (side === 'low' ? b.price <= a.price : b.price >= a.price) continue;
      const value = (bar: number) => a.price + ((b.price - a.price) * (bar - a.index)) / (b.index - a.index);
      if (!candles.slice(a.index, b.index + 1).every((c, k) => good(c.close, value(a.index + k)))) continue;
      let touches = 0, last = -Infinity;
      candles.slice(a.index, b.index + 1).forEach((c, k) => {
        const near = Math.abs((side === 'low' ? c.low : c.high) - value(a.index + k)) <= slack;
        // Bars beside each other are one visit.
        if (near && k - last > 3) touches++;
        if (near) last = k;
      });
      if (touches < 3) continue;
      const on = points.filter((p) => p.index >= a.index && p.index <= b.index && Math.abs(p.price - value(p.index)) <= slack);
      if (!best || on.length > best.on.length || (on.length === best.on.length && b.index >= best.b.index)) best = { a, b, on, value };
    }
  }
  if (!best) return null;
  const { value, b } = best;
  const broken = candles.findIndex((c, i) => i > b.index && !good(c.close, value(i)));
  return { ...best, broken };
}

function trendLine(id: StudyId, wanted: 'low' | 'high' | 'either'): Finder {
  return ({ candles }) => {
    const looked = `Tried every line through two turns of ${plural(candles.length, 'bar')}`;
    const [low, high] = [wanted === 'high' ? null : findTrendLine(candles, 'low'), wanted === 'low' ? null : findTrendLine(candles, 'high')];
    // Asked for "the" trend line: the unbroken one, then the newer one.
    const rank = (l: typeof low) => (l ? (l.broken < 0 ? 1e6 : 0) + l.b.index : -1);
    const side = rank(low) >= rank(high) ? 'low' : 'high', found = side === 'low' ? low : high;
    if (!found) return nothing(`I see no ${wanted === 'low' ? 'rising' : wanted === 'high' ? 'falling' : ''} trend line here. It needs two ${wanted === 'high' ? 'lower highs' : wanted === 'low' ? 'higher lows' : 'turns that step up or down'}, a third touch, and no close beyond the line between them.`.replace('  ', ' '), looked);
    const pen = pens(id, candles), up = side === 'low', direction = up ? 'bullish' : 'bearish';
    const { a, b, on, broken } = found, slack = usualRange(candles) * 0.5;
    const drawings = [
        pen.dots(on.map(at), direction), pen.line(at(a), at(b), up ? 'Rising trend line' : 'Falling trend line', direction, { on: true }),
        ...(broken >= 0 ? [pen.note([broken, candles[broken]!.close], up ? 'below' : 'above', 'Closed through', 'neutral')] : []),
    ];
    return {
      drawings,
      facts: [{
        type: up ? 'Rising trend line' : 'Falling trend line', direction, shapes: shapesOf(...drawings), settledAt: pen.time(b.index), settledBy: 'visits',
        points: on.map((p, i) => ({ role: i ? `${up ? 'Low' : 'High'} on the line` : 'Start of the line', price: p.price, time: pen.time(p.index) })),
        seen: [`${plural(on.length, 'turn')} on the line, at least three touches, and no close beyond it between them`],
        ends: [{ side: up ? 'below' : 'above', price: b.price + (up ? -slack : slack), line: { a: { time: pen.time(a.index), price: a.price + (up ? -slack : slack) }, b: { time: pen.time(b.index), price: b.price + (up ? -slack : slack) } }, by: 'close', makes: 'over' }],
        strength: on.length > 3 ? 'strong' : on.length === 3 ? 'medium' : 'weak',
      }],
      say: `The line joins the ${up ? 'lows' : 'highs'} at ${price(a.price)} and ${price(b.price)}${on.length > 2 ? `, and ${plural(on.length - 2, 'more turn')} ${on.length === 3 ? 'sits' : 'sit'} on it` : ''}.${broken >= 0 ? ` A bar closed ${up ? 'below' : 'above'} it ${plural(candles.length - 1 - broken, 'bar')} ago, so it no longer holds.` : endsAt(up ? 'below' : 'above', 'the line')}`,
      steps: [looked, `${plural(on.length, 'turn')} on the line`],
    };
  };
}

/** "The last move" is the newest leg that is not small beside the biggest one: smaller ones after it are its pullback. */
export function lastMove(candles: Parameters<typeof turns>[0]) {
  const all = turns(candles).slice(-7);
  let best: { a: Swing; b: Swing } | null = null;
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1]!, b = all[i]!;
    if (!best || Math.abs(b.price - a.price) >= Math.abs(best.b.price - best.a.price)) best = { a, b };
  }
  if (!best) return null;
  const big = Math.abs(best.b.price - best.a.price);
  for (let i = 1; i < all.length; i++) if (Math.abs(all[i]!.price - all[i - 1]!.price) >= big * 0.6) best = { a: all[i - 1]!, b: all[i]! };
  const { a, b } = best, up = b.price > a.price;
  // How far price came back before it went beyond the end of the move again.
  let back = b.index;
  for (let i = b.index + 1; i < candles.length; i++) {
    if (up ? candles[i]!.high > b.price : candles[i]!.low < b.price) break;
    if (back === b.index || (up ? candles[i]!.low < candles[back]!.low : candles[i]!.high > candles[back]!.high)) back = i;
  }
  return { a, b, up, size: Math.abs(b.price - a.price), back: { index: back, price: back === b.index ? b.price : up ? candles[back]!.low : candles[back]!.high } };
}

const fibonacci: Finder = ({ candles }) => {
  const m = lastMove(candles);
  if (!m) return nothing('There is no finished move on these bars to measure.', 'No two turns');
  const pen = pens('fibonacci', candles), d = m.b.price - m.a.price;
  return {
    drawings: [
      pen.line(at(m.a), at(m.b), undefined, 'neutral', { dashed: true }),
      ...[0.236, 0.382, 0.5, 0.618, 0.786].map((k) => pen.level(m.b.price - d * k, m.b.index, `${(k * 100).toFixed(1)}%  ${price(m.b.price - d * k)}`)),
    ],
    say: `Measured from ${price(m.a.price)} to ${price(m.b.price)}. The pullback went to ${price(m.back.price)}, which gave back ${((100 * Math.abs(m.b.price - m.back.price)) / m.size).toFixed(1)}% of the move.`,
    steps: ['Took the newest big move between two turns'],
  };
};

const fibExtension: Finder = ({ candles }) => {
  const m = lastMove(candles);
  if (!m || m.back.index === m.b.index) return nothing('An extension needs a move and a pullback after it. These bars do not have both.', 'No move with a pullback');
  const pen = pens('fib-extension', candles), d = m.b.price - m.a.price;
  return {
    drawings: [
      pen.line(at(m.a), at(m.b), undefined, 'neutral', { dashed: true }), pen.line(at(m.b), [m.back.index, m.back.price], undefined, 'neutral', { dashed: true }),
      ...[0.382, 0.618, 1].map((k) => pen.level(m.back.price + d * k, m.back.index, `${(k * 100).toFixed(1)}%  ${price(m.back.price + d * k)}`)),
    ],
    say: 'These are ratios of the first move, measured from the end of the pullback. They are measurements, not places price must reach.',
    steps: [`Move ${price(m.a.price)} to ${price(m.b.price)}, pullback to ${price(m.back.price)}`],
  };
};

/** 1, 2 or 5 with zeros, so that about four of them stand in the range. */
export function roundStep(range: number): number {
  const rough = range / 4, power = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 5, 10].find((k) => k * power >= rough) ?? 10) * power;
}

const roundNumbers: Finder = ({ candles }) => {
  const bars = candles.slice(-150), high = Math.max(...bars.map((c) => c.high)), low = Math.min(...bars.map((c) => c.low));
  if (!(high > low)) return nothing('Price has not moved on these bars.', 'No range');
  const step = roundStep(high - low), pen = pens('round-numbers', candles), drawings = [];
  for (let p = Math.ceil(low / step) * step; p <= high; p += step) drawings.push(pen.level(p, candles.length - bars.length, price(p), 'neutral', true));
  return { drawings, say: `Round numbers every ${price(step)}. They are drawn from the scale, not from how price behaved.`, steps: [`Range of the newest ${plural(bars.length, 'bar')}: ${price(low)} to ${price(high)}`] };
};

/** The newest rise, or the newest fall. The move that is still going counts too: from the last turn to the furthest bar since. */
export function lastLeg(candles: Parameters<typeof turns>[0], way: 'up' | 'down'): { a: Swing; b: Swing } | null {
  const all = turns(candles), open = all.at(-1);
  if (open) {
    const rest = candles.slice(open.index + 1);
    const far = rest.reduce((k, c, i) => (open.kind === 'high' ? (c.low < rest[k]!.low ? i : k) : c.high > rest[k]!.high ? i : k), 0);
    if (rest.length) all.push({ index: open.index + 1 + far, price: open.kind === 'high' ? rest[far]!.low : rest[far]!.high, kind: open.kind === 'high' ? 'low' : 'high' });
  }
  const j = all.findLastIndex((t, i) => i > 0 && (way === 'down' ? t.kind === 'low' : t.kind === 'high'));
  return j < 1 ? null : { a: all[j - 1]!, b: all[j]! };
}

function measureMove(id: StudyId, way: 'up' | 'down'): Finder {
  return ({ candles }) => {
    const last = candles.length - 1, leg = lastLeg(candles, way);
    const word = way === 'down' ? 'fall' : 'rise';
    if (!leg) return nothing(`There is no ${word} on these bars that is big enough to measure.`, 'No such move between two turns');
    const { a, b } = leg, pen = pens(id, candles), direction = way === 'down' ? 'bearish' : 'bullish', part = percent(100 * (b.price / a.price - 1));
    return {
      drawings: [pen.line(at(a), at(b), part, direction), pen.note(at(b), way === 'down' ? 'below' : 'above', `${price(Math.abs(b.price - a.price))} in ${plural(b.index - a.index, 'bar')}`, direction)],
      say: `From ${price(a.price)} to ${price(b.price)}: ${price(Math.abs(b.price - a.price))}, or ${part}, in ${plural(b.index - a.index, 'bar')}. It ended ${plural(last - b.index, 'bar')} ago.`,
      steps: [`The newest ${word} between two turns`],
    };
  };
}

const regression: Finder = ({ candles }) => {
  const from = Math.max(0, candles.length - 80), n = candles.length - from;
  if (n < 20) return nothing('A best-fit line needs at least 20 bars.', `${plural(n, 'bar')} here`);
  const fit = bestFit(candles.slice(from).map((c) => c.close)), wide = fit.spread * 2, pen = pens('regression', candles), end = candles.length - 1;
  const side = (d: number, label?: string) => pen.line([from, fit.at(0) + d], [end, fit.at(n - 1) + d], label, 'neutral', { dashed: d !== 0 });
  return {
    drawings: [side(0, 'Middle'), side(wide), side(-wide)],
    say: `The best-fit line over ${n} bars ${fit.slope >= 0 ? 'rises' : 'falls'} about ${price(Math.abs(fit.slope))} a bar. The dashed sides are 2 standard deviations away.`,
    steps: [`Fitted one line to ${n} closes`],
  };
};

const pitchfork: Finder = ({ candles }) => {
  const [a, b, c] = turns(candles).slice(-3);
  if (!a || !b || !c) return nothing('A pitchfork needs three turning points. These bars have fewer.', 'Fewer than three turns');
  const end = candles.length - 1, mid = [(b.index + c.index) / 2, (b.price + c.price) / 2] as const, slope = (mid[1] - a.price) / (mid[0] - a.index);
  const pen = pens('pitchfork', candles), ray = (s: Swing, label?: string) => pen.line(at(s), [end, s.price + slope * (end - s.index)], label);
  return {
    drawings: [pen.dots([a, b, c].map(at)), ray(a, 'Median'), ray(b), ray(c)],
    say: 'Three turning points set the fork. The middle line starts at the first and passes halfway between the other two.',
    steps: [`Turns at ${[a, b, c].map((t) => price(t.price)).join(', ')}`],
  };
};

export const LEVEL_FINDERS = {
  'nearest-support': nearestSwing('nearest-support', 'low'),
  'nearest-resistance': nearestSwing('nearest-resistance', 'high'),
  'swing-range': swingRange,
  'trend-line': trendLine('trend-line', 'either'),
  'rising-line': trendLine('rising-line', 'low'),
  'falling-line': trendLine('falling-line', 'high'),
  fibonacci,
  'fib-extension': fibExtension,
  'round-numbers': roundNumbers,
  'measure-fall': measureMove('measure-fall', 'down'),
  'measure-rise': measureMove('measure-rise', 'up'),
  regression,
  pitchfork,
} satisfies Partial<Record<StudyId, Finder>>;
