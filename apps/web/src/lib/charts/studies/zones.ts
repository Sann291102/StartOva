import type { Candle } from '@startova/types';
import { findOrderBlocks, findSweeps, type Bar } from '@startova/strategy-core/dist/institutional';
import { turns, usualRange, type Swing } from './bars';
import { nothing, pens, plural, price, shapesOf, type Finder } from './kit';
import type { StudyId } from './catalogue';

/** Zones: where a fast move began, and where price turned or broke. A zone is a place on the chart, not a reason to trade. */

/** This many usual bars, inside three bars, make a fast move. */
export const FAST = 3;
export const FAST_BARS = 3;

/** Every place where price left quickly: the bar before the move and the end of it. */
export function fastMoves(candles: readonly Candle[], up: boolean): Array<{ start: number; end: number }> {
  const need = usualRange(candles) * FAST, out: Array<{ start: number; end: number }> = [];
  for (let i = 1; i < candles.length; i++) {
    for (let j = i; j < Math.min(candles.length, i + FAST_BARS); j++) {
      const bars = candles.slice(i, j + 1);
      const moved = up ? candles[j]!.close - candles[i]!.open : candles[i]!.open - candles[j]!.close;
      if (moved < need || !bars.every((c) => (up ? c.close > c.open : c.close < c.open))) continue;
      if ((out.at(-1)?.end ?? -1) < i) out.push({ start: i, end: j });
      i = j;
      break;
    }
  }
  return out;
}

function base(id: 'demand' | 'supply'): Finder {
  const up = id === 'demand';
  return ({ candles }) => {
    const usual = usualRange(candles), small = (c: Candle) => c.high - c.low <= usual * 1.6 && Math.abs(c.close - c.open) <= usual;
    const moves = fastMoves(candles, up), looked = `Found ${plural(moves.length, `fast ${up ? 'rise' : 'fall'}`)} of at least ${price(usual * FAST)} within ${FAST_BARS} bars`;
    for (const { start, end } of moves.reverse()) {
      let from = start;
      while (from > 0 && start - from < 3 && small(candles[from - 1]!)) from--;
      if (from === start) continue;
      const bars = candles.slice(from, start), top = Math.max(...bars.map((c) => c.high)), bottom = Math.min(...bars.map((c) => c.low));
      const later = candles.slice(end + 1);
      if (later.some((c) => (up ? c.close < bottom : c.close > top))) continue;
      const back = later.filter((c) => (up ? c.low <= top : c.high >= bottom)).length;
      const pen = pens(id, candles), direction = up ? 'bullish' : 'bearish';
      const drawings = [pen.zone(from, null, top, bottom, up ? 'Demand' : 'Supply', direction), pen.line([start, candles[start]!.open], [end, candles[end]!.close], 'Fast move away', direction)];
      return {
        drawings,
        facts: [{
          type: up ? 'Demand zone' : 'Supply zone', direction, shapes: shapesOf(...drawings), settledAt: pen.time(end), settledBy: 'shape',
          points: [{ role: 'Top of the pause', price: top, time: pen.time(from) }, { role: 'Bottom of the pause', price: bottom, time: pen.time(from) }, { role: 'End of the fast move', price: candles[end]!.close, time: pen.time(end) }],
          seen: [`A pause of ${plural(start - from, 'small bar')}, then ${price(Math.abs(candles[end]!.close - candles[start]!.open))} in ${plural(end - start + 1, 'bar')}. A usual bar here is ${price(usual)}`],
          ends: [{ side: up ? 'below' : 'above', price: up ? bottom : top, by: 'close', makes: 'over' }, { side: up ? 'below' : 'above', price: up ? top : bottom, by: 'touch', makes: 'used' }],
        }],
        say: `Price paused between ${price(bottom)} and ${price(top)}, then moved ${up ? 'up' : 'down'} fast. People call this a ${id} zone. It is where the move began, nothing more. ${back ? `Price has been back in it in ${plural(back, 'bar')}.` : 'Price has not come back to it.'}`,
        steps: [looked],
      };
    }
    return nothing(`I see no ${id} zone here: no short pause with a fast ${up ? 'rise' : 'fall'} out of it that still holds.`, looked);
  };
}

/** The bars as the rulebook reads them. */
const asBars = (candles: readonly Candle[]): Bar[] => candles.map((c) => ({ t: c.timestamp.getTime(), o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume }));

/**
 * The order block of the rulebook the institutional traders use, so the zone she
 * marks is the zone they would trade: a move of 1.5 usual bars within six, a close
 * beyond the last swing, and the last bar the other way before it.
 */
const orderBlock: Finder = ({ candles }) => {
  const bars = asBars(candles), at = new Map(bars.map((b, i) => [b.t, i])), found = findOrderBlocks(bars);
  const looked = `Found ${plural(found.length, 'fast move')} that broke an earlier swing`;
  // Once price has been back, the block is used up.
  const z = found.filter((x) => x.returnedAt === null && x.brokenAt === null).at(-1);
  if (!z) return nothing('I see no order block here: that needs a fast move that broke an earlier turn, with a bar the other way right before it, and price must not have been back there.', looked);
  const up = z.side === 'long', pen = pens('order-block', candles), direction = up ? 'bullish' : 'bearish';
  const c = at.get(z.at)!, broke = at.get(z.structure.at)!;
  const drawings = [pen.zone(c, null, z.top, z.bottom, 'Order block', direction), pen.line([at.get(z.structure.swingAt)!, z.structure.price], [broke, z.structure.price], 'Structure broke', direction, { dashed: true })];
  return {
    drawings,
    facts: [{
      type: 'Order block', direction, shapes: shapesOf(...drawings), settledAt: pen.time(broke), settledBy: 'close-beyond',
      points: [{ role: `High of the last ${up ? 'falling' : 'rising'} bar`, price: z.top, time: pen.time(c) }, { role: 'Low of that bar', price: z.bottom, time: pen.time(c) }, { role: `Close beyond the earlier ${up ? 'high' : 'low'} of ${price(z.structure.price)}`, price: candles[broke]!.close, time: pen.time(broke) }],
      seen: ['The fast move after it closed beyond an earlier turn, and price had not been back when I drew it'],
      ends: [{ side: up ? 'below' : 'above', price: up ? z.bottom : z.top, by: 'close', makes: 'over' }, { side: up ? 'below' : 'above', price: up ? z.top : z.bottom, by: 'touch', makes: 'used' }],
    }],
    say: `The last ${up ? 'falling' : 'rising'} bar before the fast ${up ? 'rise' : 'fall'} that broke structure, ${price(z.bottom)} to ${price(z.top)}. Price has not come back to it yet.`,
    steps: [looked, 'The same rule the institutional traders use'],
  };
};

/** Two turns at the same price, with no close beyond them since. */
export function equalTurns(candles: readonly Candle[], kind: Swing['kind']) {
  const all = turns(candles).filter((t) => t.kind === kind), near = usualRange(candles) * 0.35;
  for (let j = all.length - 1; j > 0; j--) {
    const b = all[j]!, a = all[j - 1]!;
    if (Math.abs(a.price - b.price) > near) continue;
    const edge = kind === 'high' ? Math.max(a.price, b.price) : Math.min(a.price, b.price);
    if (!candles.slice(b.index + 1).some((c) => (kind === 'high' ? c.close > edge : c.close < edge))) return { a, b, edge };
  }
  return null;
}

const liquidity: Finder = ({ candles }) => {
  const found = [equalTurns(candles, 'high'), equalTurns(candles, 'low')].filter((x) => x !== null).sort((x, y) => y.b.index - x.b.index)[0];
  if (!found) return nothing('I see no two highs or lows at the same price that still stand.', 'Compared neighbouring turns');
  const { a, b, edge } = found, high = b.kind === 'high', pen = pens('liquidity', candles);
  const drawings = [pen.dots([[a.index, a.price], [b.index, b.price]]), pen.level(edge, a.index, `Equal ${b.kind}s ${price(edge)}`)];
  return {
    drawings,
    facts: [{
      type: high ? 'Liquidity above equal highs' : 'Liquidity below equal lows', direction: 'neutral', shapes: shapesOf(...drawings), settledAt: pen.time(b.index), settledBy: 'visits',
      points: [{ role: `First ${b.kind}`, price: a.price, time: pen.time(a.index) }, { role: `Second ${b.kind}`, price: b.price, time: pen.time(b.index) }],
      seen: [`They are ${price(Math.abs(a.price - b.price))} apart. That orders rest there is a common reading, the orders themselves cannot be seen`],
      ends: [{ side: high ? 'above' : 'below', price: edge, by: 'close', makes: 'over' }],
    }],
    say: `Two ${b.kind}s only ${price(Math.abs(a.price - b.price))} apart. Many stop orders often rest ${high ? 'above equal highs' : 'below equal lows'}. We cannot see the orders themselves.`,
    steps: ['Compared neighbouring turns, and every close after them'],
  };
};

/** Price has to be back inside within this many bars, or it was a break and no sweep. */
const SWEEP_BARS = 8;

/** Looser than the rulebook: one single turn, passed and won back over several bars. For “what was that spike”, and said as such. */
const looseSweep: Finder = ({ candles }) => {
  const all = turns(candles), usual = usualRange(candles), looked = `Looked for a turn that was passed by a little and taken back within ${SWEEP_BARS} bars`;
  let best: { level: Swing; start: number; far: number; back: number } | null = null;
  for (const level of all) {
    const low = level.kind === 'low';
    const start = candles.findIndex((c, i) => i > level.index + 2 && (low ? c.low < level.price : c.high > level.price));
    if (start < 0) continue;
    const back = candles.findIndex((c, i) => i >= start && i <= start + SWEEP_BARS && (low ? c.close > level.price : c.close < level.price) && (i > start || true));
    if (back < 0) continue;
    let far = start;
    for (let i = start; i <= back; i++) if (low ? candles[i]!.low < candles[far]!.low : candles[i]!.high > candles[far]!.high) far = i;
    const depth = low ? level.price - candles[far]!.low : candles[far]!.high - level.price;
    // A few points are the noise of one bar; a long way is a move of its own.
    if (depth < usual * 0.6 || depth > usual * 4) continue;
    if (!best || start > best.start) best = { level, start, far, back };
  }
  if (!best) return nothing('I see no sweep here: no turn that price passed by a little and took back soon after.', looked);
  const { level, start, far, back } = best, low = level.kind === 'low', pen = pens('sweep', candles), edge = low ? candles[far]!.low : candles[far]!.high;
  const drawings = [pen.level(level.price, level.index, `Earlier ${level.kind} ${price(level.price)}`), pen.ring(start, Math.max(far, start), 'Sweep'), pen.note([back, candles[back]!.close], low ? 'above' : 'below', low ? 'Back above' : 'Back below', low ? 'bullish' : 'bearish')];
  return {
    drawings,
    facts: [{
      type: 'Liquidity sweep', direction: low ? 'bullish' : 'bearish', shapes: shapesOf(...drawings), settledAt: pen.time(back), settledBy: 'close-beyond',
      points: [{ role: `Earlier ${level.kind}`, price: level.price, time: pen.time(level.index) }, { role: 'Furthest price', price: edge, time: pen.time(far) }, { role: 'Close back inside', price: candles[back]!.close, time: pen.time(back) }],
      seen: [`Price passed it by ${price(Math.abs(level.price - edge))} and closed back within ${SWEEP_BARS} bars`], ends: [{ side: low ? 'below' : 'above', price: edge, by: 'close', makes: 'over' }],
    }],
    say: `Price went ${low ? 'under the low' : 'over the high'} near ${price(level.price)}, reached ${price(edge)}, and then came back ${low ? 'above' : 'below'} it.`,
    steps: [looked],
  };
};

/** A sweep by the rulebook of the institutional traders: two turns at one price, or the end of the day before, passed by a little and won back on the same bar. */
const sweep: Finder = (input) => {
  const { candles } = input, bars = asBars(candles), at = new Map(bars.map((b, i) => [b.t, i])), looked = 'Looked for a bar that went past equal turns, or past the day before, and closed back';
  const s = findSweeps(bars, bars.length > 1 && bars[1]!.t - bars[0]!.t < 86_400_000).at(-1);
  if (!s) { const loose = looseSweep(input); return loose.drawings.length ? { ...loose, say: `${loose.say} It is not a sweep by the rules of the institutional traders: those need equal turns, or the end of the day before, won back on one bar.` } : loose; }
  const low = s.side === 'long', i = at.get(s.at)!, first = at.get(s.pool.at[0]!)!, pen = pens('sweep', candles), what = s.pool.kind === 'equal' ? `${s.pool.at.length} ${low ? 'lows' : 'highs'} near` : `the ${low ? 'low' : 'high'} of the day before,`;
  const drawings = [pen.dots(s.pool.at.map((t) => [at.get(t)!, s.pool.price] as const)), pen.line([first, s.pool.price], [i, s.pool.price], `${s.pool.kind === 'equal' ? `Equal ${low ? 'lows' : 'highs'}` : `${low ? 'Low' : 'High'} of the day before`} ${price(s.pool.price)}`, 'neutral', { dashed: true }), pen.ring(i, i, 'Sweep', low ? 'bullish' : 'bearish')];
  return {
    drawings,
    facts: [{
      type: 'Liquidity sweep', direction: low ? 'bullish' : 'bearish', shapes: shapesOf(...drawings), settledAt: pen.time(i), settledBy: 'close-beyond',
      points: [...s.pool.at.map((t, k) => ({ role: s.pool.kind === 'equal' ? `Equal ${low ? 'low' : 'high'} ${k + 1}` : `${low ? 'Low' : 'High'} of the day before`, price: candles[at.get(t)!]![low ? 'low' : 'high'], time: pen.time(at.get(t)!) })), { role: 'Furthest price', price: s.extreme, time: pen.time(i) }, { role: 'Close back inside', price: candles[i]!.close, time: pen.time(i) }],
      seen: [`One bar passed it by ${price(Math.abs(s.pool.price - s.extreme))} and closed back`], ends: [{ side: low ? 'below' : 'above', price: s.extreme, by: 'close', makes: 'over' }],
    }],
    say: `One bar went ${low ? 'under' : 'over'} ${what} ${price(s.pool.price)}, reached ${price(s.extreme)}, and closed back ${low ? 'above' : 'below'}. Stop orders may have been taken there. We cannot see the orders themselves.`,
    steps: [looked, 'The same rule the institutional traders use'],
  };
};

const premium: Finder = ({ candles, lastPrice }) => {
  const from = Math.max(0, candles.length - 100), bars = candles.slice(from), now = lastPrice ?? candles.at(-1)?.close;
  const high = Math.max(...bars.map((c) => c.high)), low = Math.min(...bars.map((c) => c.low));
  if (now === undefined || !(high > low)) return nothing('Price has not moved on these bars, so there is no range to divide.', 'No range');
  const mid = (high + low) / 2, pen = pens('premium-discount', candles);
  const start = Math.min(bars.findIndex((c) => c.high === high), bars.findIndex((c) => c.low === low)) + from;
  return {
    drawings: [pen.zone(start, null, high, mid, 'Upper half', 'bearish'), pen.zone(start, null, mid, low, 'Lower half', 'bullish'), pen.level(mid, start, `Middle ${price(mid)}`, 'neutral', true)],
    say: `The range of the newest ${bars.length} bars is ${price(low)} to ${price(high)}. The last price sits at ${Math.round((100 * (now - low)) / (high - low))}% of it.`,
    steps: [`Highest and lowest of ${plural(bars.length, 'bar')}`],
  };
};

const breaker: Finder = ({ candles }) => {
  const usual = usualRange(candles), looked = 'Looked for a turn that held, was closed through, and has not been won back';
  for (const t of turns(candles).reverse()) {
    const low = t.kind === 'low', far = low ? t.price + usual * 1.2 : t.price - usual * 1.2;
    const cut = candles.findIndex((c, i) => i > t.index && (low ? c.close < t.price : c.close > t.price));
    if (cut < 0 || candles.slice(cut).some((c) => (low ? c.close > far : c.close < far))) continue;
    const pen = pens('breaker', candles), top = Math.max(t.price, far), bottom = Math.min(t.price, far);
    return {
      drawings: [pen.zone(t.index, cut, top, bottom, low ? 'Was support' : 'Was resistance', low ? 'bullish' : 'bearish'), pen.zone(cut, null, top, bottom, low ? 'Now above price' : 'Now below price', low ? 'bearish' : 'bullish')],
      say: `The turn at ${price(t.price)} held once and then broke. Price is now ${low ? 'below it, so the same area sits overhead' : 'above it, so the same area lies underneath'}.`,
      steps: [looked],
    };
  }
  return nothing('No zone has changed sides on these bars.', looked);
};

export const ZONE_FINDERS = {
  demand: base('demand'),
  supply: base('supply'),
  'order-block': orderBlock,
  liquidity,
  sweep,
  'premium-discount': premium,
  breaker,
} satisfies Partial<Record<StudyId, Finder>>;
