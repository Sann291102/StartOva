import type { Candle } from '@startova/types';
import { price } from './studies/run';
import type { IndicatorReading } from './vela/readingRenderer';

/**
 * What Tara says when she has switched an indicator on.
 *
 * Every number is the one the chart paints (`ReadingRenderer`), so her words and the
 * screen cannot differ. A sentence says what is there and how the line is read. It never
 * says what to do, and a usual mark such as 70 is called a mark, not a signal.
 */
interface Shown {
  /** The newest value of a line of the indicator. */
  at: (line: string) => number | null;
  close: number;
  candles: readonly Candle[];
  /** A setting it runs with, when it is known. */
  bars: number | null;
}

const one = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const side = (n: number, than: number) => (n > than ? 'above' : n < than ? 'below' : 'exactly at');

/** Null when a value it needs is not there yet: then the general sentence is used. */
const SENTENCES: Record<string, (s: Shown) => string | null> = {
  sma: (s) => ma(s, 'SMA', ''),
  ema: (s) => ma(s, 'EMA', ' It follows new prices faster than a simple average.'),
  'moving-average': (s) => ma(s, 'SMA', ''),
  'hull-average': (s) => { const v = s.at('HMA'); return v === null ? null : `The Hull average is ${price(v)}. It turns sooner than a simple one of the same length. It also gives more early turns that do not last.`; },
  'average-ribbon': (s) => {
    const [a, b, c] = [s.at('EMA 8'), s.at('EMA 21'), s.at('EMA 34')];
    if (a === null || b === null || c === null) return null;
    if (a > b && b > c) return 'All three averages are in order, the fastest on top. That is how a steady rise looks.';
    if (a < b && b < c) return 'All three averages are in order, the fastest at the bottom. That is how a steady fall looks.';
    return 'The three averages are not in order, so they do not agree right now.';
  },
  'bollinger-bands': (s) => { const u = s.at('Upper'), l = s.at('Lower'); return u === null || l === null ? null : `The bands are 2 standard deviations around the 20-bar average. Right now they are ${price(u - l)} apart.`; },
  'keltner-channels': (s) => { const u = s.at('Upper'), l = s.at('Lower'); return u === null || l === null ? null : `The channel stands around the 20-bar average, wider when bars are bigger. It goes from ${price(l)} to ${price(u)}.`; },
  'donchian-channels': (s) => { const u = s.at('Upper'), l = s.at('Lower'); return u === null || l === null ? null : `Highest in 20 bars: ${price(u)}. Lowest: ${price(l)}.`; },
  supertrend: (s) => {
    // One of the two lines ends where the other goes on: the newer one counts.
    const v = s.at('now');
    return v === null ? null : `SuperTrend is ${price(v)}, ${side(v, s.close)} the price. It changes side only when a bar closes past it.`;
  },
  'parabolic-sar': (s) => { const v = s.at('SAR'); return v === null ? null : `The newest dot is at ${price(v)}, ${side(v, s.close)} the price.`; },
  'ichimoku-cloud': () => 'Two lines and a cloud. The cloud is made from older prices moved 26 bars ahead, so it changes slowly.',
  'average-true-range': (s) => { const v = s.at('ATR'); return v === null ? null : `A usual bar covers about ${price(v)}, measured over 14 bars.`; },
  'chandelier-exit': () => 'This line hangs 3 average ranges from the furthest price of 22 bars. I draw it as an indicator, not as a place for your stop.',
  'pivot-points': (s) => { const v = s.at('P'); return v === null ? null : `Standard pivots, worked out from the period before. The middle one is ${price(v)}.`; },
  vwap: (s) => { const v = s.at('VWAP'); return v === null ? null : `VWAP is ${price(v)}. The last price is ${side(s.close, v)} it. It starts again with every trading day.`; },
  vpvr: () => 'The volume profile is on the chart. It shows how much was traded at each price of the bars you see. Each bar’s volume is spread over its range, so this is an estimate.',
  volume: (s) => {
    const last = s.candles.at(-1)?.volume, before = s.candles.slice(-21, -1);
    const usual = before.reduce((sum, c) => sum + c.volume, 0) / (before.length || 1);
    return !last || !usual ? null : `The last bar traded ${one(last / usual)} times the average of the ${before.length} bars before it.`;
  },
  rsi: (s) => { const v = s.at('RSI'); return v === null ? null : `RSI 14 is ${one(v)}. The lines at 30 and 70 are the usual marks, not signals.`; },
  macd: (s) => { const m = s.at('MACD'), g = s.at('Signal'); return m === null || g === null ? null : `MACD is ${side(m, g)} its signal line by ${two(Math.abs(m - g))}.`; },
  stochastic: (s) => { const v = s.at('%K'); return v === null ? null : `It is ${one(v)}: that is where the close sits between the 14-bar low (0) and high (100).`; },
  'stochastic-rsi': (s) => { const v = s.at('%K'); return v === null ? null : `It is ${one(v)}. It moves faster than RSI, so it reaches its ends often.`; },
  'commodity-channel-index': (s) => { const v = s.at('CCI'); return v === null ? null : `CCI 20 is ${one(v)}. It measures how far price is from its own average.`; },
  'williams-percent-r': (s) => { const v = s.at('first'); return v === null ? null : `%R is ${one(v)}, on a scale from −100 to 0.`; },
  'rate-of-change': (s) => { const v = s.at('first'); return v === null ? null : `Over the last ${s.bars ?? 9} bars price moved ${v > 0 ? '+' : ''}${two(v)}%.`; },
  'average-directional-index': (s) => {
    const v = s.at('ADX'), up = s.at('+DI'), down = s.at('-DI');
    return v === null || up === null || down === null ? null : `ADX is ${one(v)}. The rising side is ${up > down ? 'ahead' : 'behind'}. A common reading is that above 25 a trend is strong.`;
  },
  'awesome-oscillator': (s) => { const v = s.at('first'); return v === null ? null : `It is ${two(v)}: the 5-bar average minus the 34-bar average of the middle price.`; },
  aroon: (s) => { const v = s.at('first'); return v === null ? null : `Aroon up is ${one(v)}. Near 100 means the newest high is very recent.`; },
  trix: (s) => { const v = s.at('TRIX'); return v === null ? null : `TRIX is ${side(v, 0)} zero. It is an average smoothed three times, so small moves vanish.`; },
  'choppiness-index': (s) => { const v = s.at('first'); return v === null ? null : `It is ${one(v)}. Above 61.8 is usually read as choppy, below 38.2 as trending.`; },
  'on-balance-volume': () => 'OBV adds volume on rising bars and takes it away on falling bars. Look at its direction; the number itself means nothing.',
  'money-flow-index': (s) => { const v = s.at('MFI'); return v === null ? null : `MFI is ${one(v)}. It is like RSI but counts volume too, and runs from 0 to 100.`; },
  'chaikin-money-flow': (s) => { const v = s.at('first'); return v === null ? null : `CMF is ${two(v)}. ${v > 0 ? 'Above' : 'Below'} zero means bars closed nearer their ${v > 0 ? 'highs' : 'lows'} on volume.`; },
  zigzag: () => 'The zigzag joins the turning points and hides the small moves. Its last leg can still change while the newest bars form.',
  '52-week-high-low': (s) => {
    const last = s.candles.at(-1), first = s.candles[0];
    if (!last || !first) return null;
    const high = s.at('first');
    // Fewer than 52 weeks of bars cannot hold a 52-week high.
    const days = (last.timestamp.getTime() - first.timestamp.getTime()) / 86_400_000;
    if (days < 360 || high === null) return `This chart holds only ${Math.round(days)} days, so it cannot show a true 52-week high or low. Choose the 1D time for that.`;
    return `The last price is ${one((100 * (high - s.close)) / high)}% below the 52-week high of ${price(high)}.`;
  },
  'ma-envelope': (s) => {
    const u = s.at('Upper'), m = s.at('Basis');
    if (u === null || m === null) return null;
    return `The lines stand ${two((100 * (u - m)) / m)}% over and under the 20-bar average, from ${price(2 * m - u)} to ${price(u)}.`;
  },
};

function ma(s: Shown, name: string, more: string): string | null {
  const v = s.at(name);
  return v === null ? null : `${name}${s.bars ? ` ${s.bars}` : ''} is ${price(v)}. The last price is ${side(s.close, v)} it.${more}`;
}

/** The line the star follows, where it is not the first one. */
export const MAIN_LINE: Readonly<Record<string, string>> = { macd: 'MACD', 'average-directional-index': 'ADX' };

export function readIndicator(name: string, label: string, reading: IndicatorReading | null, candles: readonly Candle[], bars: number | null): string {
  const lines = reading?.lines ?? [];
  const newest = (points: IndicatorReading['lines'][number]['points']) => points.findLast((p) => p.value !== null) ?? null;
  const at = (line: string): number | null => {
    if (line === 'first') return lines[0] ? (newest(lines[0].points)?.value ?? null) : null;
    if (line === 'now') {
      const ends = lines.flatMap((l) => { const p = newest(l.points); return p ? [p] : []; });
      return ends.sort((a, b) => b.time - a.time)[0]?.value ?? null;
    }
    const found = lines.find((l) => l.name === line);
    return found ? (newest(found.points)?.value ?? null) : null;
  };
  const close = candles.at(-1)?.close;
  const said = close === undefined ? null : SENTENCES[name]?.({ at, close, candles, bars });
  if (said) return said;
  const value = at('first');
  return value === null ? `${label} is on the chart.` : `${label} is on the chart. Its newest value is ${two(value)}.`;
}
