import type { FootprintSeriesBar } from '../footprint/rows';
import { SESSION_SLOTS, slotLabel, type StageStock } from '../stage/model';

/**
 * The made-up market of the page a customer sees before buying StartOva Intelligence
 * (`components/intelligence/offer`). It is drawn only there, always beside the words
 * "Sample data", because somebody without a pass is shown no market data. No real name
 * or price belongs in here, and no other screen may import it (a test holds that).
 *
 * The figures come from fixed seeds, so every visit draws the same. What the pictures
 * claim ("an order block", "a gap", "a sweep") is checked against the engine's own
 * functions in sample.test.ts.
 */

/** Open, high, low, close, in percent of a price that was 100. */
export type Candle4 = readonly [open: number, high: number, low: number, close: number];

function dice(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

// ------------------------------------------------------------------ the order block

const FALL: readonly Candle4[] = [[106, 106.6, 104.8, 105.2], [105.2, 105.5, 103.6, 104], [104, 104.6, 102.8, 103.1], [103.1, 103.6, 101.4, 101.8], [101.8, 102.2, 100.2, 100.6]];
const REST: readonly Candle4[] = [[100.6, 101, 99.7, 100.2], [100.2, 100.9, 99.6, 100.5], [100.5, 100.8, 99.5, 100.1]];
const LEAVE: readonly Candle4[] = [[100.1, 103.4, 100, 103.2], [103.2, 106.2, 103, 105.9], [105.9, 108.4, 105.5, 108], [108, 109.6, 107.6, 109.2]];
const RETURN: readonly Candle4[] = [[109.2, 109.8, 108.2, 108.5], [108.5, 108.9, 106.9, 107.2], [107.2, 107.6, 105.4, 105.8], [105.8, 106.3, 104, 104.3], [104.3, 104.7, 102.2, 102.5], [102.5, 102.9, 100.6, 101.2]];
const HOLD: readonly Candle4[] = [[101.2, 102.4, 100.3, 102.1], [102.1, 104, 101.8, 103.7], [103.7, 105.6, 103.4, 105.2], [105.2, 107.2, 104.9, 106.8], [106.8, 108.6, 106.4, 108.2]];
const BREAK: readonly Candle4[] = [[101.2, 101.6, 99.8, 100.1], [100.1, 100.5, 98, 98.4], [98.4, 98.9, 96.8, 97.2], [97.2, 97.9, 96, 96.5], [96.5, 97, 95, 95.4]];

export type Ending = 'holds' | 'breaks';
export const orderBlockDay = (ending: Ending): readonly Candle4[] => [...FALL, ...REST, ...LEAVE, ...RETURN, ...(ending === 'holds' ? HOLD : BREAK)];
/** The resting candles: their highest and lowest price are the order block. */
export const BLOCK = { from: FALL.length, top: Math.max(...REST.map((c) => c[1])), bottom: Math.min(...REST.map((c) => c[2])) } as const;

export interface BlockStep {
  key: 'rests' | 'leaves' | 'returns' | 'holds' | 'breaks';
  name: string;
  /** How many candles there are by now. */
  candles: number;
  ending: Ending;
  title: string;
  text: string;
  /** The word the app uses for a record at this point. */
  state: string;
}
const left = FALL.length + REST.length;
const away = left + LEAVE.length;
const back = away + RETURN.length;
export const BLOCK_STEPS: readonly BlockStep[] = [
  { key: 'rests', name: 'Price rests', candles: left, ending: 'holds', state: 'No setup now', title: 'Price stops falling and rests', text: 'Up to three small candles, close together. Buyers and sellers are about even. Nothing to record yet, because this happens all day long.' },
  { key: 'leaves', name: 'It leaves fast', candles: away, ending: 'holds', state: 'Waiting for retest', title: 'Then it leaves, fast', text: 'Price moves away by at least one and a half times its usual candle. Now the resting place matters. From its highest to its lowest price, that patch is the order block.' },
  { key: 'returns', name: 'It comes back', candles: back, ending: 'holds', state: 'Retest in progress', title: 'Later, price comes back', text: 'This first visit is the moment many traders wait for. While price has not been back, the setup is fresh. After the first visit, it is not.' },
  { key: 'holds', name: 'It holds', candles: back + HOLD.length, ending: 'holds', state: 'Watching', title: 'Sometimes it holds', text: 'Price touches the patch and turns away. The record keeps the time of the visit. It does not say this will happen again.' },
  { key: 'breaks', name: 'Or it breaks', candles: back + BREAK.length, ending: 'breaks', state: 'Invalidated', title: 'Sometimes it breaks', text: 'A candle closes beyond the far side. A wick alone does not count. The record is closed, and stays in the history where you can see it.' },
];

// ------------------------------------------------------------------ four more words

export interface Idea {
  key: 'break' | 'gap' | 'sweep' | 'average';
  name: string;
  text: string;
  candles: readonly Candle4[];
}
export const IDEAS: readonly Idea[] = [
  { key: 'break', name: 'Break of structure', text: 'Price closes past its last high. The pattern it was making has changed.', candles: [[3, 5, 2.6, 4.6], [4.6, 5.8, 4.2, 5.4], [5.4, 6.4, 5, 5.8], [5.8, 6, 4.4, 4.8], [4.8, 5.2, 3.2, 3.6], [3.6, 5, 3.3, 4.7], [4.7, 5.8, 4.4, 5.6], [5.6, 8.4, 5.4, 8.1], [8.1, 9.6, 7.8, 9.2]] },
  { key: 'gap', name: 'Gap', text: 'Price moved so fast that it skipped a stretch. Also called a fair value gap.', candles: [[2, 3, 1.6, 2.6], [2.6, 3.4, 2.2, 3.1], [3.1, 3.6, 2.6, 3.4], [3.4, 7.4, 3.2, 7.1], [7.1, 8.8, 6.2, 8.4], [8.4, 9.4, 8, 9.1], [9.1, 9.6, 8.2, 8.5], [8.5, 8.9, 7.6, 7.9], [7.9, 8.6, 7.4, 8.3]] },
  { key: 'sweep', name: 'Sweep', text: 'Price dips under a low where it had turned before, then closes back above it.', candles: [[7, 7.4, 5.4, 5.8], [5.8, 6, 3.6, 4], [4, 5.6, 3, 5.3], [5.3, 6.8, 5, 6.5], [6.5, 6.8, 4.9, 5.2], [5.2, 5.5, 3.2, 3.9], [3.9, 5.4, 3.7, 5.1], [5.1, 5.6, 4.2, 4.4], [4.4, 5, 1, 4.7], [4.7, 6.8, 4.4, 6.5], [6.5, 8.1, 6.2, 7.8]] },
  { key: 'average', name: 'Average traded price', text: 'What the day’s shares cost on average, also called VWAP. The agents note which side of it price is on.', candles: [[3, 4.2, 2.6, 3.9], [3.9, 4.6, 3.2, 3.5], [3.5, 5, 3.3, 4.8], [4.8, 6, 4.5, 5.7], [5.7, 6, 4.7, 5], [5, 6.6, 4.8, 6.3], [6.3, 7.8, 6, 7.5], [7.5, 8.2, 6.9, 7.2], [7.2, 8.8, 7, 8.5]] },
];

// ------------------------------------------------------------------ one stock, one morning

/** Where the close stood, in percent, at some candles. Between them the line runs on with a little noise. */
const STOPS: ReadonlyArray<readonly [candle: number, pct: number]> = [[0, 0.16], [4, 0.56], [8, 0.75], [13, 0.24], [18, 0.48], [23, -0.16], [26, -0.4], [29, 0.1], [32, -0.34], [34, 0.02], [36, -0.08], [37, 0.19], [38, 1.12], [39, 1.52], [41, 2.32], [42, 2.48], [45, 2.08], [47, 1.92]];

/** Two turns at the same low, the dip under it, and a fast candle whose neighbours leave a gap. */
const LOWS: Readonly<Record<number, number>> = { 26: -0.5, 32: -0.46, 36: -0.95, 38: 0.04, 39: 1.09 };
/** The last high before the move, and the end of the quiet candles. */
const HIGHS: Readonly<Record<number, number>> = { 34: 0.3, 36: 0.06, 37: 0.23 };
/** 48 finished 5-minute candles, 09:15 to 13:15. */
export const MORNING: readonly Candle4[] = (() => {
  const roll = dice(77);
  let open = 0;
  return Array.from({ length: 48 }, (_, k): Candle4 => {
    const j = STOPS.findIndex(([at]) => at >= k);
    const [to, b] = STOPS[j]!;
    const [from, a] = STOPS[Math.max(0, j - 1)]!;
    const close = to === k ? b : a + ((b - a) * (k - from)) / (to - from) + (roll() - 0.5) * 0.2;
    const top = Math.max(open, close);
    const low = Math.min(open, close);
    const candle: Candle4 = [open, HIGHS[k] ?? top + roll() * 0.09, LOWS[k] ?? low - roll() * 0.09, close];
    open = close;
    return candle;
  });
})();
export const MORNING_MARKS: ReadonlyArray<{ candle: number; name: string }> = [
  { candle: 36, name: 'Sweep of a swing' }, { candle: 36, name: 'Setup formed' }, { candle: 38, name: 'Break of structure' }, { candle: 38, name: 'Gap left' },
];

// ------------------------------------------------------------------ the whole market

/** The ten marks in the order of CHECK_ORDER. Sector and volume do not agree with the sample stock. */
const NAMED: ReadonlyArray<{ symbol: string; sector: string; state: string | null; marks: string | null; usual: number }> = [
  { symbol: 'Metal A', sector: 'Metal', state: 'Waiting for retest', marks: '1111011111', usual: 1.8 },
  { symbol: 'Pharma B', sector: 'Pharma', state: 'Retest in progress', marks: '1111101011', usual: 1.4 },
  { symbol: 'Auto C', sector: 'Auto', state: null, marks: null, usual: 0.9 },
  { symbol: 'IT E', sector: 'IT', state: null, marks: null, usual: 1.6 },
  { symbol: 'Media F', sector: 'Media', state: 'Waiting for retest', marks: '1111101101', usual: 2.1 },
];
export const SAMPLE_SYMBOL = 'Sample stock';
export const SAMPLE_COUNT = 160;

function stock(symbol: string, path: number[], more: Partial<StageStock>): StageStock {
  const pct = path[path.length - 1]!;
  return { symbol, name: symbol, sector: null, ltp: 100 + pct, previousClose: 100, open: null, high: null, low: null, pct, path, bars: null, profile: null, state: null, checks: null, ...more };
}
const held = (marks: string | null) => (marks ? { held: marks.split('').filter((m) => m === '1').length, of: marks.length } : null);

/** 160 stocks over one whole session. The first three, the last two and the sample stock have names. */
export const SAMPLE_MARKET: readonly StageStock[] = (() => {
  const roll = dice(4021);
  const paths = Array.from({ length: SAMPLE_COUNT - 1 }, () => {
    const goal = (roll() + roll() + roll() + roll() - 2) * 2.1 - 0.05;
    let sway = 0;
    return Array.from({ length: SESSION_SLOTS }, (_, k) => {
      const t = (k + 1) / SESSION_SLOTS;
      sway = sway * 0.9 + (roll() - 0.5) * 0.24;
      return goal * t ** 0.7 + sway * (1 - t * 0.6);
    });
  }).sort((a, b) => b[b.length - 1]! - a[a.length - 1]!);
  const names = new Map([[0, 0], [1, 1], [2, 2], [paths.length - 2, 3], [paths.length - 1, 4]]);
  const all = paths.map((path, i) => {
    const n = NAMED[names.get(i) ?? -1];
    return n ? stock(n.symbol, path, { sector: n.sector, state: n.state, marks: n.marks, checks: held(n.marks), volumeRatio: n.usual }) : stock(`Stock ${String(i + 1).padStart(3, '0')}`, path, {});
  });
  const own = '1111111010';
  // After the morning it only drifts, and ends where the morning ended.
  const afternoon = Array.from({ length: SESSION_SLOTS - MORNING.length }, (_, k) => 1.92 + Math.sin((k * Math.PI) / (SESSION_SLOTS - MORNING.length - 1)) * 0.22);
  return [...all, stock(SAMPLE_SYMBOL, [...MORNING.map((c) => c[3]), ...afternoon], { sector: 'Energy', state: 'Waiting for retest', marks: own, checks: held(own), volumeRatio: 0.8 })];
})();
export const LISTED: readonly string[] = ['Metal A', 'Pharma B', 'Auto C', SAMPLE_SYMBOL, 'IT E', 'Media F'];

// ------------------------------------------------------------------ the footprint

/** Seven candles around the fast move: open, high, low, close, the share bought, thousands of shares. */
const FLOW: ReadonlyArray<readonly [...Candle4, bought: number, thousands: number]> = [
  [1001, 1003, 998, 999, 0.47, 52], [999, 1002, 997, 1000, 0.5, 46], [1000, 1002, 996, 1001, 0.54, 60], [1001, 1011, 1000, 1010, 0.74, 148], [1010, 1015, 1008, 1014, 0.63, 104], [1014, 1016, 1010, 1011, 0.39, 92], [1011, 1013, 1008, 1009, 0.34, 70],
];
/** The candle that left the order block. */
export const FAST = 3;
export const FOOTPRINT: readonly FootprintSeriesBar[] = (() => {
  const roll = dice(913);
  return FLOW.map(([open, high, low, close, bought, thousands], time) => {
    const heart = open + (close - open) * 0.45;
    const wide = Math.max(2.2, (high - low) / 2.6);
    const rows = Array.from({ length: high - low + 1 }, (_, k): [number, number, number] => {
      const at = low + k;
      const volume = ((thousands * 1000) / (high - low + 1)) * (0.35 + 1.25 * Math.exp(-(((at - heart) / wide) ** 2))) * (0.75 + roll() * 0.5);
      const share = Math.min(0.93, Math.max(0.07, bought + (roll() - 0.5) * 0.22));
      return [at, Math.round(volume * (1 - share)), Math.round(volume * share)];
    });
    return { time, open, high, low, close, rows };
  });
})();
/** The time at the end of a candle. The fast one is the fast one of MORNING. */
export const footprintTime = (i: number) => slotLabel(38 - FAST + i);

// ------------------------------------------------------------------ the pass of the agents

export const PASS: ReadonlyArray<{ name: string; count: number; unit: string }> = [
  { name: 'Market scan', count: SAMPLE_COUNT, unit: 'read' }, { name: 'Market structure', count: 158, unit: 'with candles' }, { name: 'Order block and gap', count: 74, unit: 'with a setup' }, { name: 'Liquidity check', count: 31, unit: 'swept a swing' },
  { name: 'Longer charts', count: 42, unit: 'agree' }, { name: 'Setup validation', count: 38, unit: 'open records' }, { name: 'Risk checks', count: 22, unit: 'hold all three' }, { name: 'Decision', count: 6, unit: 'in a retest now' },
];
export const REPORTS: ReadonlyArray<readonly [agent: string, said: string]> = [
  ['Zone Detector', 'marked a new order block on Metal A.'], ['Liquidity Sweep', 'saw 31 stocks sweep an earlier swing in the last hour.'], ['Sector Strength', 'does not agree with the setup on Pharma B.'], ['Decision Synthesis', 'counted 6 setups in a retest now.'],
];
