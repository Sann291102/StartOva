import type { Candle } from '@startova/types';
import { turns } from './bars';
import { lastLeg, lastMove } from './levels';
import { breaks } from './structure';
import { nothing, pens, plural, price, type Finder } from './kit';
import type { StudyId } from './catalogue';

/** Volume, and an oscillator set against price. */

const NO_VOLUME = 'This market sends no volume with its bars, so I cannot measure that.';
const hasVolume = (candles: readonly Candle[]) => candles.some((c) => c.volume > 0);
/** The bars a volume is compared with. */
const USUAL_BARS = 20;
/** A bar's volume against the average of the 20 before it, or null without enough of them. */
export function volumeRatio(candles: readonly Candle[], i: number): number | null {
  const before = candles.slice(Math.max(0, i - USUAL_BARS), i);
  const usual = before.reduce((s, c) => s + c.volume, 0) / (before.length || 1);
  return before.length < 5 || !(usual > 0) ? null : candles[i]!.volume / usual;
}

const spike: Finder = ({ candles }) => {
  if (!hasVolume(candles)) return nothing(NO_VOLUME, 'No volume');
  const from = Math.max(0, candles.length - 120);
  let best = -1, most = 2;
  for (let i = from; i < candles.length; i++) { const r = volumeRatio(candles, i); if (r !== null && r >= most) { best = i; most = r; } }
  const looked = `Compared ${plural(candles.length - from, 'bar')} with the ${USUAL_BARS} before each`;
  if (best < 0) return nothing(`No bar here traded twice its usual volume. Nothing stands out.`, looked);
  return {
    drawings: [pens('volume-spike', candles).ring(best, best, 'Heavy volume')],
    say: `The bar ${plural(candles.length - 1 - best, 'bar')} ago traded ${most.toFixed(1)} times the average of the ${USUAL_BARS} bars before it. I can show that it happened, not why.`,
    steps: [looked],
  };
};

/** The average price paid since one bar, weighted by volume. */
export function vwapFrom(candles: readonly Candle[], from: number): Array<[number, number]> {
  let money = 0, volume = 0;
  const out: Array<[number, number]> = [];
  for (let i = from; i < candles.length; i++) {
    const c = candles[i]!;
    money += ((c.high + c.low + c.close) / 3) * c.volume;
    volume += c.volume;
    if (volume > 0) out.push([i, money / volume]);
  }
  return out;
}

function anchored(id: 'vwap-low' | 'vwap-high'): Finder {
  const kind = id === 'vwap-low' ? 'low' : 'high';
  return ({ candles }) => {
    if (!hasVolume(candles)) return nothing(NO_VOLUME, 'No volume');
    const start = turns(candles).findLast((t) => t.kind === kind);
    if (!start) return nothing(`There is no turn at a ${kind} on these bars to start from.`, 'No such turn');
    const line = vwapFrom(candles, start.index), end = line.at(-1);
    if (!end) return nothing(NO_VOLUME, 'No volume since that turn');
    const pen = pens(id, candles);
    return {
      drawings: [pen.dots([[start.index, start.price]], 'neutral', 'Start here'), pen.curve(line, `VWAP from the ${kind}`)],
      say: `Everyone who traded since the ${kind} at ${price(start.price)} paid about ${price(end[1])} on average.`,
      steps: [`Weighted the price of ${plural(line.length, 'bar')} by volume`],
    };
  };
}

/** Volume at each price, with each bar's volume spread evenly over its range. */
export function profileOf(candles: readonly Candle[], rows = 24) {
  const low = Math.min(...candles.map((c) => c.low)), high = Math.max(...candles.map((c) => c.high)), step = (high - low) / rows;
  const at = Array<number>(rows).fill(0);
  if (!(step > 0)) return null;
  const row = (p: number) => Math.max(0, Math.min(rows - 1, Math.floor((p - low) / step)));
  for (const c of candles) {
    const a = row(c.low), b = row(c.high);
    for (let j = a; j <= b; j++) at[j]! += c.volume / (b - a + 1);
  }
  const most = Math.max(...at), poc = at.indexOf(most), all = at.reduce((s, v) => s + v, 0);
  if (!(all > 0)) return null;
  // From the busiest price outwards, always to the busier side, until 70% is in.
  let a = poc, b = poc, sum = most;
  while (sum < all * 0.7) {
    const over = at[b + 1] ?? -1, under = at[a - 1] ?? -1;
    if (over >= under) sum += at[++b]!; else sum += at[--a]!;
  }
  return {
    poc: low + (poc + 0.5) * step, bottom: low + a * step, top: low + (b + 1) * step,
    rows: at.map((v, i) => ({ low: low + i * step, high: low + (i + 1) * step, share: v / most, inside: i >= a && i <= b })),
  };
}
const ESTIMATE = 'I spread each bar’s volume over its range, so this is an estimate.';

const profileMove = (id: StudyId, way?: 'up' | 'down'): Finder => ({ candles }) => {
  if (!hasVolume(candles)) return nothing(NO_VOLUME, 'No volume');
  const leg = way ? lastLeg(candles, way) : lastMove(candles), m = leg && { ...leg, up: leg.b.price > leg.a.price };
  if (!m) return nothing(`There is no ${way ? (way === 'up' ? 'rise' : 'fall') : 'finished move'} on these bars.`, 'No two turns');
  const bars = candles.slice(m.a.index, m.b.index + 1), p = bars.length < 8 ? null : profileOf(bars, 18);
  if (bars.length < 8) return nothing(`The last move has only ${bars.length} bars. A profile of so few says nothing.`, 'Fewer than 8 bars');
  if (!p) return nothing(NO_VOLUME, 'No volume in that move');
  const pen = pens(id, candles);
  return {
    drawings: [pen.zone(m.a.index, m.b.index, Math.max(m.a.price, m.b.price), Math.min(m.a.price, m.b.price), 'This move'), pen.profile(m.a.index, p.rows, ''), pen.level(p.poc, m.a.index, `Most traded ${price(p.poc)}`)],
    say: `In this ${m.up ? 'rise' : 'fall'} alone, most volume traded near ${price(p.poc)}. ${ESTIMATE}`,
    steps: [`Profile of ${plural(bars.length, 'bar')}, ${price(m.a.price)} to ${price(m.b.price)}`],
  };
};

const valueArea: Finder = ({ candles, lastPrice }) => {
  if (!hasVolume(candles)) return nothing(NO_VOLUME, 'No volume');
  const from = Math.max(0, candles.length - 150), p = profileOf(candles.slice(from)), now = lastPrice ?? candles.at(-1)!.close;
  if (!p) return nothing(NO_VOLUME, 'No volume');
  const pen = pens('value-area', candles);
  return {
    drawings: [pen.profile(from, p.rows, 'Volume by price'), pen.zone(from, null, p.top, p.bottom, 'Value area'), pen.level(p.poc, from, `Most traded ${price(p.poc)}`)],
    say: `The value area of the newest ${candles.length - from} bars is ${price(p.bottom)} to ${price(p.top)}: 70% of the volume traded there. The last price is ${now > p.top ? 'above' : now < p.bottom ? 'below' : 'inside'} it. ${ESTIMATE}`,
    steps: ['Added up the volume at each price, then went out from the busiest one'],
  };
};

const breakoutVolume: Finder = ({ candles }) => {
  if (!hasVolume(candles)) return nothing(NO_VOLUME, 'No volume');
  const b = breaks(candles).at(-1);
  if (!b) return nothing('No bar here has closed beyond an earlier turn, so there is no breakout to measure.', 'No break');
  const ratio = volumeRatio(candles, b.index), pen = pens('breakout-volume', candles), direction = b.up ? 'bullish' : 'bearish';
  if (ratio === null) return nothing('There are too few bars before the break to say what is usual.', 'Fewer than 5 bars before it');
  return {
    drawings: [pen.level(b.level.price, b.level.index, `${b.up ? 'Resistance' : 'Support'} ${price(b.level.price)}`), pen.ring(b.index, b.index, 'Break', direction)],
    say: `The bar that closed ${b.up ? 'above' : 'below'} ${price(b.level.price)} traded ${ratio.toFixed(1)} times the ${USUAL_BARS}-bar average.`,
    steps: ['Took the newest close beyond an earlier turn'],
  };
};

/** Price makes one more high (or low) and the oscillator does not go along. */
function divergence(id: 'divergence-high' | 'divergence-low'): Finder {
  const high = id === 'divergence-high', kind = high ? 'high' : 'low';
  return ({ candles, lines }) => {
    const rsi = lines?.rsi?.RSI;
    if (!rsi?.some((v) => v !== null)) return nothing('RSI has no values on these bars yet.', 'No RSI');
    // The oscillator may turn a bar or two before or after the price.
    const near = (i: number) => {
      const around = rsi.slice(Math.max(0, i - 3), i + 4).filter((v): v is number => v !== null);
      return around.length ? (high ? Math.max(...around) : Math.min(...around)) : null;
    };
    const all = turns(candles).filter((t) => t.kind === kind && near(t.index) !== null);
    const looked = `Compared RSI at ${plural(all.length, `turn`)} at a ${kind}`;
    for (let j = all.length - 1; j > Math.max(0, all.length - 4); j--) {
      const b = all[j]!;
      for (const a of all.slice(Math.max(0, j - 2), j)) {
        const [x, y] = [near(a.index)!, near(b.index)!];
        const goes = high ? b.price > a.price && y < x - 2 : b.price < a.price && y > x + 2;
        if (!goes) continue;
        return {
          drawings: [pens(id, candles).line([a.index, a.price], [b.index, b.price], high ? 'Price: higher high' : 'Price: lower low', high ? 'bearish' : 'bullish')],
          say: `Yes. Price made a ${high ? 'higher high' : 'lower low'}, while RSI went from ${x.toFixed(1)} to ${y.toFixed(1)}. The push was weaker. That is all it says.`,
          steps: [looked],
        };
      }
    }
    return nothing(`No. RSI went along with the ${kind}s of price here.`, looked);
  };
}

const eitherDivergence: Finder = (input) => {
  const found = [divergence('divergence-high')(input), divergence('divergence-low')(input)].find((r) => r.drawings.length);
  if (!found) return nothing('No. RSI went along with the highs and the lows of price here.', 'Compared RSI at the turns of price');
  return { ...found, drawings: found.drawings.map((d) => ({ ...d, source: 'divergence', id: `divergence:${d.id}` })) };
};

const bestAverage: Finder = ({ candles, lines }) => {
  const touches = (as: string) => { const v = lines?.[as]?.EMA; return v?.some((x) => x !== null) ? candles.filter((c, i) => v[i] != null && c.low <= v[i]! && c.high >= v[i]!).length : null; };
  const a = touches('ema21'), b = touches('ema50');
  if (a === null || b === null) return nothing('This chart has too few bars to try both averages.', 'An average has no values');
  const last = candles.length - 1, v = lines!.ema21!.EMA![last];
  return {
    drawings: v == null ? [] : [pens('best-average', candles).note([last, v], v > candles[last]!.close ? 'above' : 'below', 'EMA 21')],
    say: `I tested two common lengths. Bars that touched EMA 21: ${a}. EMA 50: ${b}. That describes these bars only.`,
    steps: ['A small fixed set is tried, never every number: with enough tries something always fits'],
  };
};

export const VOLUME_FINDERS = {
  'volume-spike': spike,
  'vwap-low': anchored('vwap-low'),
  'vwap-high': anchored('vwap-high'),
  'profile-fall': profileMove('profile-fall', 'down'),
  'profile-rise': profileMove('profile-rise', 'up'),
  'profile-move': profileMove('profile-move'),
  'value-area': valueArea,
  'breakout-volume': breakoutVolume,
  'divergence-high': divergence('divergence-high'),
  'divergence-low': divergence('divergence-low'),
  divergence: eitherDivergence,
  'best-average': bestAverage,
} satisfies Partial<Record<StudyId, Finder>>;
