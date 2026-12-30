import type { ChartDrawing } from '../drawings';
import { span } from '../levelDrawings';
import { readLevels, SIDES } from '../levels';
import { swings, turns, usualRange } from './bars';
import { dayName, daysOf, hasIndianHours, indianDay, indianMinute, NEEDS_SHORT_BARS, nothing, pens, percent, plural, price, shapesOf, type DrawingFacts, type Finder } from './kit';
import { breakFacts, breaks, findRange, findRetest, named, orderOf, ORDER_WORDS, rangeFacts } from './structure';
import type { StudyId } from './catalogue';
import { vwapFrom } from './volume';

/** Longer walkthroughs: several drawings that tell one story, in the order they are drawn. */

const at = (s: { index: number; price: number }) => [s.index, s.price] as const;

/** Where the edges are, in one sentence, for the story of the chart. */
function edges(candles: Parameters<Finder>[0]['candles'], view: Parameters<Finder>[0]['view']): string {
  const read = readLevels(candles, view);
  if (!('zones' in read)) return '';
  const [r, s] = SIDES.map((side) => read.zones.find((z) => z.side === side && z.outermost));
  return r && s ? ` On the part you see, resistance is ${span(r)} and support is ${span(s)}.` : '';
}

const explain: Finder = ({ candles, view }) => {
  const all = named(turns(candles)), looked = `Read ${plural(all.length, 'turn')} on ${plural(candles.length, 'bar')}`;
  const range = findRange(candles), pen = pens('explain', candles);
  if (range) {
    const box = pen.zone(range.from, null, range.top, range.bottom, 'Range');
    return {
      drawings: [box],
      facts: [rangeFacts(range, candles, [box.id])],
      say: `This chart moves sideways. For ${candles.length - range.from} bars price has stayed between ${price(range.bottom)} and ${price(range.top)}. A close outside those two prices would change that.${edges(candles, view)}`,
      steps: [looked],
    };
  }
  const last = breaks(candles).at(-1), newest = all.slice(-6);
  if (newest.length < 4) return nothing('There are too few turns on these bars to tell a story. A longer chart has more.', looked);
  const highs = newest.filter((t) => t.kind === 'high'), lows = newest.filter((t) => t.kind === 'low');
  const drawings: ChartDrawing[] = [], parts: string[] = [], facts: DrawingFacts[] = [];
  const step = (a: (typeof all)[number], b: (typeof all)[number], line: ChartDrawing): DrawingFacts => {
    const up = b.price > a.price, high = b.kind === 'high';
    return { type: `${up ? 'Higher' : 'Lower'} ${b.kind}`, direction: up ? 'bullish' : 'bearish', shapes: shapesOf(line), settledAt: pen.time(b.index), settledBy: 'swing', points: [{ role: `Earlier ${b.kind}`, price: a.price, time: pen.time(a.index) }, { role: `Newest ${b.kind}`, price: b.price, time: pen.time(b.index) }], seen: ['Price came back from each of them by more than two usual bars'], ends: [{ side: high ? 'above' : 'below', price: b.price, by: 'close', makes: 'passed' }] };
  };
  const [h0, h1] = [highs.at(-2), highs.at(-1)], [l0, l1] = [lows.at(-2), lows.at(-1)];
  if (h0 && h1) { const up = h1.price > h0.price, line = pen.line(at(h0), at(h1), up ? 'Higher high' : 'Lower high', up ? 'bullish' : 'bearish'); drawings.push(line); facts.push(step(h0, h1, line)); parts.push(`the newest high, ${price(h1.price)}, is ${up ? 'above' : 'below'} the one before it`); }
  if (l0 && l1) { const up = l1.price > l0.price, line = pen.line(at(l0), at(l1), up ? 'Higher low' : 'Lower low', up ? 'bullish' : 'bearish'); drawings.push(line); facts.push(step(l0, l1, line)); parts.push(`the newest low, ${price(l1.price)}, is ${up ? 'above' : 'below'} the one before it`); }
  if (last) { const type = last.before === (last.up ? 'down' : 'up') ? 'CHoCH' : 'BOS', line = pen.line(at(last.level), [last.index, last.level.price], type, last.up ? 'bullish' : 'bearish', { dashed: true }); drawings.push(line); facts.push(breakFacts(type, last, candles, [line])); parts.push(`a bar closed ${last.up ? 'above' : 'below'} ${price(last.level.price)}, ${plural(candles.length - 1 - last.index, 'bar')} ago`); }
  const ends = last?.up ? l1 && `A close below ${price(l1.price)} would change that last part.` : h1 && `A close above ${price(h1.price)} would change that last part.`;
  const words = ['', 'One part', 'Two parts', 'Three parts'][parts.length] ?? 'In parts';
  return { drawings, say: `${words}: ${parts.join('; ')}. ${ends ?? ''}`.trim() + edges(candles, view), steps: [looked], facts };
};

const breakdown: Finder = ({ candles }) => {
  const b = breaks(candles).at(-1);
  if (!b) return nothing('No bar here has closed beyond an earlier turn, so there is no break to tell about.', 'No break');
  const { level, index, up } = b, rest = candles.slice(index), pen = pens('breakdown', candles), direction = up ? 'bullish' : 'bearish';
  const k = rest.reduce((m, c, i) => ((up ? c.high > rest[m]!.high : c.low < rest[m]!.low) ? i : m), 0), far = up ? rest[k]!.high : rest[k]!.low, part = Math.abs((100 * (far - level.price)) / level.price).toFixed(1);
  const word = up ? 'Resistance' : 'Support', type = b.before === (up ? 'down' : 'up') ? 'CHoCH' : 'BOS';
  const drawings = [
    pen.note(at(level), up ? 'above' : 'below', `${word} ${price(level.price)}`), pen.line(at(level), [index, level.price], undefined),
    pen.note([index, level.price], up ? 'below' : 'above', 'Break', direction), pen.zone(index, candles.length - 1, Math.max(level.price, far), Math.min(level.price, far), undefined, direction),
    pen.note([index + k, far], up ? 'above' : 'below', `${part}% ${up ? 'above' : 'below'}`, direction),
  ];
  return {
    drawings, facts: [breakFacts(type, b, candles, drawings)],
    say: `${word} at ${price(level.price)} held, then a bar closed ${up ? 'above' : 'below'} it, ${plural(candles.length - 1 - index, 'bar')} ago. The ${up ? 'high' : 'low'} since then is ${price(far)}, ${part}% ${up ? 'higher' : 'lower'}.`,
    steps: ['Took the newest close beyond an earlier turn'],
  };
};

const morning: Finder = ({ candles, venue }) => {
  const days = daysOf(candles, venue), t = days?.at(-1), y = days?.at(-2);
  if (!days || !t) return nothing(NEEDS_SHORT_BARS, 'One bar is a day or more');
  if (!y) return nothing('This needs the day before as well, and the chart holds only one day.', 'One day on the chart');
  const pen = pens('morning', candles), parts = [`the high and low of ${dayName(y.date)}, ${price(y.high)} and ${price(y.low)}`];
  const drawings: ChartDrawing[] = [pen.level(y.high, t.from, `PDH ${price(y.high)}`, 'bearish'), pen.level(y.low, t.from, `PDL ${price(y.low)}`, 'bullish')];
  if (hasIndianHours(venue, t)) {
    const bars = candles.slice(t.from, t.to + 1).filter((c) => indianMinute(c.timestamp) < 9 * 60 + 45);
    if (bars.length) { drawings.push(pen.zone(t.from, t.from + bars.length - 1, Math.max(...bars.map((c) => c.high)), Math.min(...bars.map((c) => c.low)), 'First 30 min')); parts.push('the first 30 minutes'); }
  }
  const line = vwapFrom(candles, t.from);
  if (line.length > 1) { drawings.push(pen.curve(line, 'VWAP')); parts.push('VWAP of the day'); }
  return { drawings, say: `On your chart: ${parts.join('; ')}.`, steps: [`Read ${dayName(y.date)} and ${dayName(t.date)}`] };
};

/** A set is only its indicators. They are there when this is said. */
const set = (what: string): Finder => ({ lines }) => nothing(Object.keys(lines ?? {}).length ? `${what} A new set takes the place of the last one, so the chart never fills up.` : 'The chart did not take the set.', 'Added the indicators of the set');

const compareMoves: Finder = ({ candles }) => {
  const all = turns(candles), rises: Array<[(typeof all)[number], (typeof all)[number]]> = [];
  for (let i = 1; i < all.length; i++) if (all[i]!.kind === 'high') rises.push([all[i - 1]!, all[i]!]);
  const two = rises.slice(-2);
  if (two.length < 2) return nothing('There are not two finished rallies on these bars to compare.', `${plural(rises.length, 'rally', 'rallies')} found`);
  const pen = pens('compare-moves', candles), size = ([a, b]: (typeof two)[number]) => ({ points: b.price - a.price, bars: b.index - a.index }), [x, y] = [size(two[0]!), size(two[1]!)];
  return {
    drawings: two.map(([a, b]) => pen.line(at(a), at(b), price(b.price - a.price), 'bullish')),
    say: `The first rally was ${price(x.points)} in ${plural(x.bars, 'bar')}. The second was ${price(y.points)} in ${plural(y.bars, 'bar')}.`,
    steps: ['Took the two newest rises between turns'],
  };
};

/** Bars in the shape that is looked for. */
const SHAPE = 12;

const lookAlike: Finder = ({ candles }) => {
  const last = candles.length - SHAPE;
  if (last < SHAPE * 3) return nothing(`I compare the last ${SHAPE} bars with everything before them, and there is too little before them here.`, 'Too few bars');
  // Shapes are compared, not prices: each stretch is measured from its own middle, in its own size.
  const shape = (from: number) => {
    const c = candles.slice(from, from + SHAPE).map((b) => b.close), mid = c.reduce((a, b) => a + b, 0) / SHAPE, wide = Math.sqrt(c.reduce((a, b) => a + (b - mid) ** 2, 0) / SHAPE) || 1;
    return c.map((v) => (v - mid) / wide);
  };
  const now = shape(last);
  let best = 0, off = Infinity;
  for (let i = 0; i + SHAPE <= last - 2; i++) { const d = shape(i).reduce((a, v, j) => a + (v - now[j]!) ** 2, 0); if (d < off) { off = d; best = i; } }
  const alike = 1 - off / (2 * SHAPE), pen = pens('look-alike', candles);
  if (alike < 0.8) return nothing(`No earlier stretch on this chart looks much like the last ${SHAPE} bars.`, `The closest one agrees ${Math.round(Math.max(0, alike) * 100)}%`);
  const box = (from: number, label: string) => { const b = candles.slice(from, from + SHAPE); return pen.zone(from, from + SHAPE - 1, Math.max(...b.map((c) => c.high)), Math.min(...b.map((c) => c.low)), label); };
  return {
    drawings: [box(last, `Latest ${SHAPE} bars`), box(best, 'Closest match')],
    say: `I compared the last ${SHAPE} bars with every earlier stretch on this chart. The closest one began ${plural(candles.length - 1 - best, 'bar')} ago. One match is one example, not a pattern you can count on.`,
    steps: [`Tried ${last - SHAPE - 1} stretches; the closest agrees ${Math.round(alike * 100)}%`],
  };
};

const barAt = (candles: Parameters<Finder>[0]['candles'], when: Date) => candles.findLastIndex((c) => c.timestamp.getTime() <= when.getTime());

const myTrades: Finder = ({ candles, facts, now }) => {
  const fills = facts?.fills;
  if (!fills) return nothing('I cannot read your paper trades right now.', 'The trade record did not answer');
  const today = fills.filter((f) => indianDay(f.at) === indianDay(now)).sort((a, b) => a.at.getTime() - b.at.getTime());
  if (!today.length) return nothing('You have no paper trades of this instrument today.', `${plural(fills.length, 'trade')} of it in your record`);
  const seen = today.flatMap((f) => { const bar = barAt(candles, f.at); return bar < 0 ? [] : [{ ...f, bar }]; }), usual = usualRange(candles), pen = pens('my-trades', candles);
  if (!seen.length) return nothing('Your paper trades of today are before the first bar of this chart.', 'None on these bars');
  const place = (f: (typeof seen)[number]) => [f.bar, f.side === 'buy' ? candles[f.bar]!.low - usual * 0.4 : candles[f.bar]!.high + usual * 0.4] as const;
  const [first, last] = [seen[0]!, seen.at(-1)!];
  const pair = seen.length > 1 && first.side !== last.side, part = pair ? (100 * (last.price - first.price) * (first.side === 'buy' ? 1 : -1)) / first.price : 0;
  return {
    drawings: [...seen.map((f) => pen.dots([place(f)], f.side === 'buy' ? 'bullish' : 'bearish', f.side === 'buy' ? 'You bought' : 'You sold')), ...(pair ? [pen.line([first.bar, first.price], [last.bar, last.price], undefined, 'neutral', { dashed: true })] : [])],
    say: `${plural(seen.length, 'paper trade')} today.${pair ? ` From the first to the last, price moved ${percent(part)} your way over ${plural(last.bar - first.bar, 'bar')}, before charges.`.replace('your way', part >= 0 ? 'your way' : 'against you') : ''} These come from your own record.`,
    steps: [`Read ${plural(today.length, 'paper trade')} of today`],
    closer: { from: Math.max(0, first.bar - 25), to: candles.length - 1 },
  };
};

const ruleBreak: Finder = ({ candles, facts }) => {
  if (facts?.rule === undefined) return nothing('I cannot read your rules right now.', 'The record of your rules did not answer');
  if (!facts.rule) return nothing('You have not gone past a rule of yours today.', 'No rule was passed today');
  const { name, at: when } = facts.rule, bar = barAt(candles, when);
  if (bar < 0) return nothing(`You went past your ${name} today, before the first bar of this chart.`, 'Not on these bars');
  const after = (facts.fills ?? []).filter((f) => f.at.getTime() > when.getTime()).flatMap((f) => { const b = barAt(candles, f.at); return b < 0 ? [] : [[b, candles[b]!.low] as const]; }), pen = pens('rule-break', candles);
  return {
    drawings: [pen.mark(bar, `Your ${name} was reached`), ...(after.length ? [pen.dots(after, 'bearish', 'You traded again')] : [])],
    say: `You went past your ${name} here${after.length ? `, and traded this instrument ${after.length === 1 ? 'once more' : `${after.length} more times`}` : ''}. That is from your own rules and record.`,
    steps: ['Read your rules and paper trades of today'],
  };
};

const lesson: Finder = ({ candles }) => {
  const lows = swings(candles, 5).filter((s) => s.kind === 'low'), near = usualRange(candles) * 0.8;
  // The price that turned the market up most often is the best example on this chart.
  const group = lows.map((l) => lows.filter((x) => Math.abs(x.price - l.price) <= near)).sort((a, b) => b.length - a.length)[0];
  if (!group || group.length < 2) return nothing('No price on this chart turned the market up twice, so it is a poor example of support. Try another candle time.', 'Grouped the swing lows by price');
  const pen = pens('lesson', candles), level = Math.min(...group.map((s) => s.price)), words = ['First turn', 'Second turn', 'Third turn'];
  return {
    drawings: [...group.slice(0, 3).map((s, i) => pen.note(at(s), 'below', words[i]!, 'bullish')), pen.level(level, group[0]!.index, `Support ${price(level)}`, 'bullish')],
    say: `Support is an area where price turned up more than once. Here it did so ${group.length} times near ${price(level)}. Now you try: where did price turn down more than once? Then ask me to draw resistance and compare.`,
    steps: [`Grouped ${plural(lows.length, 'swing low')} by price`],
  };
};

/** Bars that are hidden and played again. */
const REPLAY_BARS = 50;

const replay: Finder = ({ candles }) => {
  if (candles.length < REPLAY_BARS * 1.5) return nothing('There are too few bars here to hide some and play them again.', 'Too few bars');
  const from = candles.length - REPLAY_BARS, r = findRetest(candles, true) ?? findRetest(candles, false), pen = pens('replay', candles);
  const shown = r && r.retest >= from ? [pen.level(r.level.price, r.level.index, `Old ${r.level.kind} ${price(r.level.price)}`), pen.note([r.retest, r.price], r.up ? 'below' : 'above', 'Retest', r.up ? 'bullish' : 'bearish')]
    : turns(candles).filter((t) => t.index >= from).map((t) => pen.note(at(t), t.kind === 'high' ? 'above' : 'below', t.kind === 'high' ? 'Turned down' : 'Turned up', t.kind === 'high' ? 'bearish' : 'bullish'));
  return { drawings: shown, say: `I hid the newest ${REPLAY_BARS} bars and played them one by one, so you could look before you knew.`, steps: ['Every bar came from the chart itself'], replayFrom: from, sayStill: `Motion is off, so I did not play the bars. I marked what is worth seeing in the newest ${REPLAY_BARS} instead.` };
};

const sinceYesterday: Finder = ({ candles, venue }) => {
  const days = daysOf(candles, venue), t = days?.at(-1), y = days?.at(-2);
  if (!days || !t) return nothing(NEEDS_SHORT_BARS, 'One bar is a day or more');
  if (!y) return nothing('This needs the day before as well, and the chart holds only one day.', 'One day on the chart');
  const pen = pens('since-yesterday', candles), drawings: ChartDrawing[] = [pen.mark(t.from, `${dayName(t.date)} starts`)], news: string[] = [];
  const find = (value: number, side: 'high' | 'low') => candles.findIndex((c, i) => i >= t.from && c[side] === value);
  if (t.high > y.high) { drawings.push(pen.note([find(t.high, 'high'), t.high], 'above', 'New high', 'bullish')); news.push(`a high of ${price(t.high)}, above ${price(y.high)}`); }
  if (t.low < y.low) { drawings.push(pen.note([find(t.low, 'low'), t.low], 'below', 'New low', 'bearish')); news.push(`a low of ${price(t.low)}, below ${price(y.low)}`); }
  const fresh = named(turns(candles)).filter((s) => s.index >= t.from && s.up !== null).slice(-2);
  for (const s of fresh) { drawings.push(pen.note(at(s), s.kind === 'high' ? 'above' : 'below', s.name, s.up ? 'bullish' : 'bearish')); news.push(`a ${s.up ? 'higher' : 'lower'} ${s.kind} at ${price(s.price)}`); }
  const [was, is] = [orderOf(candles.slice(0, y.to + 1)).order, orderOf(candles).order];
  const compared = was && is ? ` At the end of ${dayName(y.date)} the turns were ${ORDER_WORDS[was]}; now they are ${was === is ? 'still ' : ''}${ORDER_WORDS[is]}.` : '';
  return { drawings, say: (news.length ? `New since ${dayName(y.date)}: ${news.join('; ')}.` : `Nothing new in the structure: price is still inside the range of ${dayName(y.date)}, ${price(y.low)} to ${price(y.high)}.`) + compared, steps: [`Compared ${dayName(t.date)} with ${dayName(y.date)}`] };
};

export const WALK_FINDERS = {
  explain,
  breakdown,
  morning,
  'trend-set': set('Two averages and ADX, for a chart that moves in one direction.'),
  'range-set': set('Bollinger Bands and RSI, for a chart that moves sideways.'),
  'compare-moves': compareMoves,
  'look-alike': lookAlike,
  'my-trades': myTrades,
  'rule-break': ruleBreak,
  lesson,
  replay,
  'since-yesterday': sinceYesterday,
} satisfies Partial<Record<StudyId, Finder>>;
