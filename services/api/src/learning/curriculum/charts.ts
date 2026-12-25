import { seededRng, round } from './rng';
import type { ChartAnnotation, ChartCandle, ChartSpec, Rng } from './types';

/**
 * Synthetic charts for lessons and questions. Every one is built from a
 * script (or a seeded generator), carries `synthetic: true` and a caption, and
 * is drawn with the word "Illustration". None is market data.
 */

export const ILLUSTRATION_NOTE = 'Illustration: synthetic prices drawn to show the idea, not a market chart.';

/** Builds candles from a script of closes, with optional wick overrides and markers. */
export class Script {
  readonly candles: ChartCandle[] = [];
  readonly annotations: ChartAnnotation[] = [];
  private price: number;

  constructor(
    start: number,
    private readonly rng: Rng = seededRng(7),
    private readonly wick = 0.5,
  ) {
    this.price = start;
  }

  get index(): number {
    return this.candles.length - 1;
  }

  /** One candle closing at `close`; `h`/`l` override the wick ends. */
  bar(close: number, opts: { h?: number; l?: number; o?: number; mark?: string; below?: boolean } = {}): this {
    const o = opts.o ?? this.price;
    const top = Math.max(o, close);
    const bottom = Math.min(o, close);
    const h = opts.h ?? round(top + this.rng.next() * this.wick, 2);
    const l = opts.l ?? round(bottom - this.rng.next() * this.wick, 2);
    this.candles.push({ o: round(o, 2), h: round(Math.max(h, top), 2), l: round(Math.min(l, bottom), 2), c: round(close, 2) });
    this.price = close;
    if (opts.mark) this.annotations.push({ kind: 'marker', index: this.index, label: opts.mark, position: opts.below ? 'below' : 'above' });
    return this;
  }

  /** Several candles moving in steps to `target`. */
  move(target: number, bars: number): this {
    const start = this.price;
    for (let i = 1; i <= bars; i++) {
      const base = start + ((target - start) * i) / bars;
      const noise = (this.rng.next() - 0.5) * Math.abs(target - start) * 0.08;
      this.bar(round(i === bars ? target : base + noise, 2));
    }
    return this;
  }

  note(a: ChartAnnotation): this {
    this.annotations.push(a);
    return this;
  }

  spec(caption: string): ChartSpec {
    return { synthetic: true, caption, candles: this.candles, annotations: this.annotations };
  }
}

// ------------------------------------------------------------ illustrations

function candleAnatomy(): ChartSpec {
  const s = new Script(100, seededRng(1), 0);
  s.bar(100, { o: 100, h: 100.6, l: 99.4 });
  s.bar(103, { o: 100.5, h: 104, l: 99.8, mark: 'Up candle: close above open' });
  s.bar(101.5, { o: 101.5, h: 102.2, l: 101 });
  s.bar(99, { o: 102.5, h: 103.3, l: 98.2, mark: 'Down candle: close below open', below: true });
  s.bar(99.4, { o: 99.2, h: 99.9, l: 98.8 });
  return s.spec('The body runs from open to close; the wicks reach the session high and low.');
}

function candlePatterns(): ChartSpec {
  const s = new Script(100, seededRng(2), 0);
  s.bar(98, { o: 100, h: 100.3, l: 97.8 });
  s.bar(96.5, { o: 98, h: 98.3, l: 96.3 });
  s.bar(97, { o: 96.8, h: 97.2, l: 93.5, mark: 'Hammer: long lower wick', below: true });
  s.bar(97.05, { o: 97.1, h: 98.2, l: 96, mark: 'Doji: open ≈ close' });
  s.bar(96.4, { o: 97.3, h: 97.5, l: 96.2 });
  s.bar(98.6, { o: 96.2, h: 98.9, l: 96, mark: 'Engulfing: body covers the previous body' });
  s.bar(100.2, { o: 98.7, h: 100.6, l: 98.5 });
  s.bar(99.9, { o: 100.3, h: 103.2, l: 99.7, mark: 'Shooting star: long upper wick' });
  s.bar(99, { o: 99.8, h: 100, l: 98.7 });
  return s.spec('Shapes describe what happened inside one or two sessions. Where they appear matters as much as the shape.');
}

function supportResistance(): ChartSpec {
  const s = new Script(101, seededRng(3), 0.35);
  s.move(109.4, 7);
  s.bar(108.6, { h: 110.6, mark: 'Reaction at resistance' });
  s.move(101, 6);
  s.bar(101.2, { l: 99.6, mark: 'Reaction at support', below: true });
  s.move(109.6, 7);
  s.bar(108.4, { h: 110.4, mark: 'Second reaction' });
  s.move(101.5, 5);
  s.bar(102.4, { l: 99.8, mark: 'Second reaction', below: true });
  s.move(109.2, 5);
  const fb = s.index + 1;
  s.bar(111.2, { h: 111.8, mark: 'Closes above…' });
  s.bar(108.3, { mark: '…and back inside: false breakout' });
  s.move(104, 3);
  s.move(109.4, 4);
  const bo = s.index + 1;
  s.bar(111.9, { mark: 'Breakout: closes above and holds' });
  s.bar(113);
  s.bar(112.1, { l: 110.3, mark: 'Retest from above', below: true });
  s.move(115.5, 3);
  const end = s.index;
  s.note({ kind: 'zone', top: 110.6, bottom: 109.4, from: 0, to: end, label: 'Resistance zone', tone: 'resistance' });
  s.note({ kind: 'zone', top: 100.6, bottom: 99.6, from: 0, to: end, label: 'Support zone', tone: 'support' });
  s.note({ kind: 'span', from: fb, to: fb + 1, label: 'False breakout' });
  s.note({ kind: 'span', from: bo, to: bo + 2, label: 'Breakout and retest' });
  return s.spec('Zones are areas price turned at more than once. A close beyond that returns inside is a false breakout; a close beyond that holds is a breakout.');
}

function roleReversal(): ChartSpec {
  const s = new Script(95, seededRng(4), 0.3);
  s.move(99.5, 5);
  s.bar(98.4, { h: 100.5, mark: 'Resistance' });
  s.move(96, 3);
  s.move(99.6, 3);
  s.bar(98.8, { h: 100.4, mark: 'Resistance again' });
  s.move(101.5, 3);
  s.bar(102.8, { mark: 'Closes above' });
  s.move(100.9, 3);
  s.bar(101.6, { l: 99.8, mark: 'Old resistance holds as support', below: true });
  s.move(105, 4);
  s.note({ kind: 'zone', top: 100.5, bottom: 99.5, from: 0, to: s.index, label: 'The same zone, two roles', tone: 'neutral' });
  return s.spec('Once price closes beyond a zone and stays there, the zone often acts from the other side.');
}

function trendSwings(): ChartSpec {
  const s = new Script(100, seededRng(5), 0.3);
  s.move(104, 4);
  s.bar(103.6, { mark: 'High' });
  s.move(101.5, 3);
  s.bar(101.8, { mark: 'Higher low', below: true });
  s.move(106.5, 4);
  s.bar(106, { mark: 'Higher high' });
  s.move(103.6, 3);
  s.bar(104, { mark: 'Higher low', below: true });
  s.move(109, 4);
  s.bar(108.6, { mark: 'Higher high' });
  s.move(106.2, 3);
  s.bar(106.5, { mark: 'Higher low', below: true });
  s.move(110.5, 3);
  return s.spec('An uptrend is a sequence of higher highs and higher lows. A downtrend is the mirror image.');
}

function structureBreak(): ChartSpec {
  const s = new Script(100, seededRng(6), 0.3);
  s.move(105, 4);
  s.bar(104.6, { mark: 'Swing high' });
  const sh = 104.6 + 0.3;
  s.move(102, 3);
  s.bar(102.3, { mark: 'Swing low', below: true });
  s.move(104.4, 3);
  s.bar(106, { mark: 'Break of structure: close above the swing high' });
  s.move(107.5, 2);
  s.bar(107.2, { mark: 'Swing high' });
  s.move(104.5, 3);
  s.bar(104.8, { mark: 'Higher low', below: true });
  s.move(106.5, 2);
  s.move(103.8, 3);
  s.bar(103.4, { mark: 'Change of character: close below the last higher low', below: true });
  s.move(101.5, 3);
  s.note({ kind: 'level', price: round(sh, 2), label: 'Swing high', tone: 'neutral' });
  return s.spec('A break of structure continues the trend; the first break against it is called a change of character.');
}

function liquiditySweep(): ChartSpec {
  const s = new Script(100, seededRng(8), 0.25);
  s.move(104.8, 4);
  s.bar(104.2, { h: 105.1, mark: 'High' });
  s.move(102.5, 3);
  s.move(104.7, 3);
  s.bar(104.1, { h: 105.05, mark: 'Equal high' });
  s.move(102.8, 2);
  s.move(104.6, 2);
  s.bar(104.3, { h: 106.2, mark: 'Wick above the highs, close back below: a sweep' });
  s.move(101.5, 4);
  s.note({ kind: 'zone', top: 105.15, bottom: 104.95, from: 0, to: s.index, label: 'Resting orders above equal highs (buy-side liquidity)', tone: 'neutral' });
  return s.spec('Equal highs and lows attract resting orders. A sweep trades through them and closes back; a break closes beyond.');
}

function smcSequence(): ChartSpec {
  const s = new Script(104, seededRng(9), 0.25);
  s.move(101, 4);
  s.bar(101.4, { l: 100.1, mark: 'Swing low' });
  s.move(102.8, 3);
  s.move(101.3, 2);
  s.bar(101.5, { l: 99.4, mark: '1 Sweep below the low', below: true });
  const obIndex = s.index + 1;
  s.bar(100.9, { o: 101.5, h: 101.7, l: 100.7, mark: '2 Last down candle (order block)', below: true });
  s.bar(102.9, { o: 101, h: 103.1, l: 100.9 });
  s.bar(104.6, { o: 102.9, h: 104.8, l: 102.7, mark: '3 Displacement, leaving a gap' });
  s.bar(106, { o: 104.6, h: 106.3, l: 104.4, mark: '4 Break of structure' });
  s.move(105, 2);
  s.bar(104.1, { l: 102.9, mark: '5 Return into the gap', below: true });
  s.move(107, 3);
  s.note({ kind: 'zone', top: 101.7, bottom: 100.7, from: obIndex, to: s.index, label: 'Order block', tone: 'neutral' });
  s.note({ kind: 'zone', top: 102.7, bottom: 101.7, from: obIndex + 1, to: s.index, label: 'Fair value gap', tone: 'neutral' });
  return s.spec('The Smart Money Concepts sequence, as a description of what price did: liquidity, displacement, structure, then a return.');
}

function orderBlock(): ChartSpec {
  const s = new Script(106, seededRng(10), 0.2);
  s.move(103, 4);
  const ob = s.index + 1;
  s.bar(102.4, { o: 103, h: 103.2, l: 102.2, mark: 'Last down candle before the move', below: true });
  s.bar(104.4, { o: 102.5, h: 104.6, l: 102.4 });
  s.bar(106.3, { o: 104.4, h: 106.5, l: 104.2, mark: 'Displacement' });
  s.move(107.2, 2);
  s.move(103.6, 4);
  s.bar(104.2, { l: 102.9, mark: 'First return into the block', below: true });
  s.move(108, 4);
  s.note({ kind: 'zone', top: 103.2, bottom: 102.2, from: ob, to: s.index, label: 'Order block (high to low of that candle)', tone: 'neutral' });
  return s.spec('An order block is drawn on the last opposite candle before a strong move that breaks structure.');
}

function fairValueGap(): ChartSpec {
  const s = new Script(100, seededRng(11), 0.2);
  s.move(101, 3);
  const first = s.index + 1;
  s.bar(101.6, { o: 101, h: 101.8, l: 100.8, mark: 'Candle 1 high' });
  s.bar(104.2, { o: 101.6, h: 104.4, l: 101.5, mark: 'Candle 2: the fast move' });
  s.bar(104.9, { o: 104.2, h: 105.3, l: 103.1, mark: 'Candle 3 low', below: true });
  s.move(105.6, 2);
  s.move(103.4, 3);
  s.bar(103.9, { l: 102.6, mark: 'Price trades back into the gap', below: true });
  s.move(106, 3);
  s.note({ kind: 'zone', top: 103.1, bottom: 101.8, from: first + 1, to: s.index, label: 'Fair value gap (candle 1 high to candle 3 low)', tone: 'neutral' });
  return s.spec('A fair value gap is the price band between candle 1 and candle 3 that candle 2 moved through without overlap.');
}

function riskReward(): ChartSpec {
  const s = new Script(100, seededRng(12), 0.25);
  s.move(98.5, 4);
  s.move(100, 3);
  const at = s.index;
  s.move(103.5, 6);
  s.note({ kind: 'level', price: 100, label: 'Reference price', tone: 'neutral' });
  s.note({ kind: 'level', price: 98, label: 'Idea wrong here (1R below)', tone: 'neutral' });
  s.note({ kind: 'level', price: 104, label: '2R above', tone: 'neutral' });
  s.note({ kind: 'span', from: at, to: s.index, label: 'Risk is fixed before reward is measured' });
  return s.spec('R is the distance to the price where the idea is wrong. Reward is measured in multiples of it.');
}

function volatility(): ChartSpec {
  const quiet = new Script(100, seededRng(13), 0.15);
  quiet.move(101, 8);
  for (const [c, h, l] of [
    [103.5, 104.6, 100.4],
    [101.2, 104, 100.6],
    [104.8, 105.9, 100.9],
    [102.1, 105.6, 101.3],
    [105.5, 106.8, 101.8],
  ] as const) {
    quiet.bar(c, { h, l });
  }
  quiet.note({ kind: 'span', from: 0, to: 7, label: 'Small true ranges: low ATR' });
  quiet.note({ kind: 'span', from: 8, to: quiet.index, label: 'Large true ranges: high ATR' });
  return quiet.spec('ATR averages how far price travels per bar, gaps included. It measures movement, not direction.');
}

/** The seven steps, on candles the rulebook itself reads as one complete long setup (asserted in the lesson's spec). */
function sevenSteps(): ChartSpec {
  const s = new Script(107, seededRng(14), 0);
  const quiet = 15;
  for (let i = 0; i < quiet; i++) s.bar(i % 2 ? 106.6 : 107, { o: i % 2 ? 107 : 106.6, h: i % 2 ? 108 : 107.9, l: i % 2 ? 106 : 106.1 });
  const rows: Array<[o: number, h: number, l: number, c: number, mark?: string]> = [
    [106, 106.6, 104.8, 105], [105, 105.4, 102.6, 103], [103, 103.4, 100.1, 101], [101, 103.6, 100.8, 103.2], [103.2, 105, 102.8, 104.6],
    [104.6, 105.2, 103.8, 104], [104, 104.3, 102, 102.4], [102.4, 102.8, 100, 100.9, '1 Equal lows'], [100.9, 102.9, 100.7, 102.4], [102.4, 102.8, 101.2, 101.5],
    [101.5, 101.8, 98.2, 100.8, '2 Sweep, closed back'], [100.8, 101.6, 100.3, 100.6], [100.6, 103.6, 100.5, 103.4, '3 Strong move'], [103.4, 106.8, 103.2, 106.5, '4 Structure breaks'],
    [106.5, 108, 105.9, 107.6], [107.6, 108.2, 106.4, 106.8], [106.8, 107, 104.6, 104.9], [104.9, 105.1, 102.6, 102.9], [102.9, 103.2, 101.2, 102.6, '7 First return'],
    [102.6, 104.6, 102.3, 104.4], [104.4, 106.2, 104, 105.9],
  ];
  const above = ['3 Strong move', '4 Structure breaks'];
  for (const [o, h, l, c, mark] of rows) s.bar(c, { o, h, l, ...(mark ? { mark, below: !above.includes(mark) } : {}) });
  s.note({ kind: 'zone', top: 105.9, bottom: 103.6, from: quiet + 13, to: quiet + 17, label: '5 Fair value gap', tone: 'neutral' });
  s.note({ kind: 'zone', top: 101.6, bottom: 100.3, from: quiet + 11, to: quiet + 18, label: '6 Order block', tone: 'neutral' });
  return s.spec('The seven steps of the rulebook on one stretch of candles. A short is the same picture upside down.');
}

const BUILDERS: Record<string, () => ChartSpec> = {
  'candle-anatomy': candleAnatomy,
  'candle-patterns': candlePatterns,
  'support-resistance': supportResistance,
  'role-reversal': roleReversal,
  'trend-swings': trendSwings,
  'structure-break': structureBreak,
  'liquidity-sweep': liquiditySweep,
  'smc-sequence': smcSequence,
  'seven-steps': sevenSteps,
  'order-block': orderBlock,
  'fair-value-gap': fairValueGap,
  'risk-reward': riskReward,
  volatility,
};

export const ILLUSTRATION_IDS = Object.keys(BUILDERS);

export function illustration(id: string): ChartSpec | null {
  const build = BUILDERS[id];
  return build ? build() : null;
}
