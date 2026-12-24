import type { Candle } from '@startova/types';

/**
 * TEST DATA: the sample markets of the plan "Tara draws on charts", 100 bars of 15 minutes
 * over four Indian trading days. Each is shaped to hold one pattern, so every finder can be
 * tried on the chart that has it and on all the charts that do not.
 */
const N = 100;
/** Points per unit in the hand-made candles. */
const UNIT = 20;
type Corners = Array<[bar: number, price: number]>;
const mirror = (w: Corners): Corners => w.map(([b, p]) => [b, 49600 - p]);

const BASE = {
  up: [[0, 24500], [12, 24680], [22, 24590], [36, 24850], [48, 24740], [64, 25010], [76, 24900], [92, 25120], [99, 25080]],
  range: [[0, 24780], [8, 24900], [19, 24700], [31, 24902], [44, 24698], [56, 24898], [69, 24702], [82, 24900], [99, 24790]],
  doubleTop: [[0, 24600], [34, 25000], [50, 24800], [66, 24998], [86, 24700], [99, 24750]],
  tripleTop: [[0, 24600], [20, 25000], [32, 24800], [46, 24996], [58, 24805], [72, 25002], [90, 24700], [99, 24730]],
  headShoulders: [[0, 24560], [18, 24900], [30, 24740], [46, 25060], [62, 24745], [76, 24905], [92, 24640], [99, 24680]],
  ascending: [[0, 24600], [14, 24900], [26, 24690], [40, 24902], [53, 24770], [66, 24900], [76, 24840], [90, 25040], [99, 25010]],
  symmetrical: [[0, 24600], [12, 25020], [26, 24640], [40, 24960], [52, 24710], [64, 24900], [74, 24770], [82, 24860], [99, 24960]],
  risingWedge: [[0, 24500], [16, 24800], [28, 24640], [42, 24890], [54, 24760], [66, 24950], [77, 24860], [86, 24985], [99, 24720]],
  bullFlag: [[0, 24560], [10, 24540], [36, 24980], [44, 24890], [52, 24940], [60, 24850], [68, 24905], [74, 24815], [92, 25130], [99, 25100]],
  pennant: [[0, 24560], [10, 24540], [36, 24980], [44, 24860], [52, 24955], [59, 24885], [66, 24935], [72, 24905], [90, 25160], [99, 25140]],
  cup: [[0, 24700], [14, 25000], [28, 24790], [44, 24720], [60, 24800], [74, 24996], [84, 24910], [96, 25080], [99, 25070]],
  risingChannel: [[0, 24500], [12, 24690], [24, 24570], [38, 24830], [50, 24700], [64, 24960], [76, 24830], [90, 25090], [99, 25010]],
  sharpLow: [[0, 25000], [14, 24960], [42, 24560], [70, 24980], [99, 25040]],
  breakout: [[0, 24740], [14, 24900], [26, 24720], [40, 24898], [52, 24760], [66, 25040], [76, 24905], [92, 25140], [99, 25110]],
  sweep: [[0, 24800], [16, 24940], [30, 24700], [46, 24900], [58, 24704], [70, 24850], [78, 24640], [92, 24930], [99, 24910]],
  impulse: [[0, 24640], [10, 24690], [22, 24610], [38, 24650], [60, 24760], [72, 24710], [99, 24860]],
  turn: [[0, 25000], [10, 25060], [20, 24900], [30, 24980], [42, 24760], [54, 24870], [64, 24660], [76, 24900], [84, 24830], [96, 25000], [99, 24980]],
} satisfies Record<string, Corners>;

const CORNERS = {
  ...(BASE as Record<keyof typeof BASE, Corners>),
  down: mirror(BASE.up as Corners),
  doubleBottom: mirror(BASE.doubleTop as Corners),
  tripleBottom: mirror(BASE.tripleTop as Corners),
  inverseHeadShoulders: mirror(BASE.headShoulders as Corners),
  descending: mirror(BASE.ascending as Corners),
  fallingWedge: mirror(BASE.risingWedge as Corners),
  bearFlag: mirror(BASE.bullFlag as Corners),
  fallingChannel: mirror(BASE.risingChannel as Corners),
  sharpHigh: mirror(BASE.sharpLow as Corners),
};
export type TestMarket = keyof typeof CORNERS;
export const TEST_MARKETS = Object.keys(CORNERS) as TestMarket[];

interface Options {
  /** Candles set by hand: open, high, low, close, in units from the close before them. */
  candles?: { at: number; rows: Array<[number, number, number, number]> };
  /** A jump at the open of one bar, in points. */
  gap?: [bar: number, points: number];
  /** Volume of single bars, as a multiple. */
  volume?: Record<number, number>;
}

/** The start of a bar: 25 bars a day from 9:15 Indian time, Monday 21 to Thursday 24 December 2026. */
export const barStart = (i: number) => new Date(Date.UTC(2026, 11, 21 + Math.floor(i / 25), 3, 45) + (i % 25) * 900_000);

export function testMarket(name: TestMarket, options: Options = {}): Candle[] {
  const w = CORNERS[name];
  // The same numbers every time: a test that changes with the clock proves nothing.
  let seed = 97 + (Object.keys(CORNERS).indexOf(name) + 3) * 131 + w[1]![1];
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const { gap } = options;
  const bars: Array<{ o: number; h: number; l: number; c: number }> = [];
  let before = w[0]![1];
  for (let i = 0, s = 0; i < N; i++) {
    while (s < w.length - 2 && i > w[s + 1]![0]) s++;
    const [b0, p0] = w[s]!, [b1, p1] = w[s + 1]!, f = (i - b0) / (b1 - b0);
    let c = p0 + (p1 - p0) * (f * f * (3 - 2 * f) * 0.5 + f * 0.5) + (random() - 0.5) * 34;
    if (gap && i >= gap[0]) c += gap[1];
    const o = gap && i === gap[0] ? before + gap[1] : before;
    bars.push({ o, c, h: Math.max(o, c) + random() * 15, l: Math.min(o, c) - random() * 15 });
    before = c;
  }
  // Around a corner no other bar may go further than the corner itself.
  w.forEach(([b, corner], k) => {
    if (k && k < w.length - 1 && corner > w[k - 1]![1] !== corner > w[k + 1]![1]) return;
    const p = gap && b >= gap[0] ? corner + gap[1] : corner;
    const top = p > w[k ? k - 1 : 1]![1], d = top ? 1 : -1;
    const from = Math.max(0, b - 5, k ? w[k - 1]![0] + 1 : 0), to = Math.min(N - 1, b + 5, k < w.length - 1 ? w[k + 1]![0] - 1 : N);
    for (let j = from; j <= to; j++) {
      if (gap && j >= gap[0] !== b >= gap[0]) continue;
      const x = bars[j]!, cap = p - d * (j === b ? 9 : 5 + Math.abs(j - b) * 3);
      x.o = top ? Math.min(x.o, cap) : Math.max(x.o, cap);
      x.c = top ? Math.min(x.c, cap) : Math.max(x.c, cap);
      x.h = Math.max(x.o, x.c, top ? Math.min(x.h, cap + 4) : x.h);
      x.l = Math.min(x.o, x.c, top ? x.l : Math.max(x.l, cap - 4));
    }
    if (top) bars[b]!.h = p; else bars[b]!.l = p;
  });
  const join = (i: number) => { const x = bars[i], y = bars[i - 1]; if (x && y) { x.o = y.c; x.h = Math.max(x.h, x.o, x.c); x.l = Math.min(x.l, x.o, x.c); } };
  for (let i = 1; i < N; i++) if (!gap || i !== gap[0]) join(i);
  if (options.candles) {
    const { at, rows } = options.candles, base = bars[at - 1]!.c, end = at + rows.length, was = bars[end - 1]!.c;
    rows.forEach((r, j) => { const [o, h, l, c] = r.map((z) => base + z * UNIT) as [number, number, number, number]; bars[at + j] = { o, h, l, c }; });
    const moved = bars[end - 1]!.c - was;
    for (let j = end; j < N; j++) { const x = bars[j]!; x.o += moved; x.h += moved; x.l += moved; x.c += moved; }
    join(end);
  }
  return bars.map((x, i) => ({
    timestamp: barStart(i), open: x.o, high: x.h, low: x.l, close: x.c,
    volume: Math.round((500 + random() * 420) * (1 + Math.abs(x.c - x.o) / 26) * (options.volume?.[i] ?? 1)),
  }));
}

/** The corners themselves, to compare what a finder found with what is really there. */
export const cornersOf = (name: TestMarket): Corners => CORNERS[name];
