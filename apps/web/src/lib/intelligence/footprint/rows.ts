/** What a footprint candle shows, worked out from its saved prices. Pure: the chart layer only paints it. */

/** `volume`: the exchange's count for the whole candle, where the source gave one. */
export interface FootprintCandleBar { time: number; open: number; high: number; low: number; close: number; volume?: number }
/** A row is [price, sold, bought], from the lowest price up. No rows: a normal candle, nothing was recorded. */
export interface FootprintSeriesBar extends FootprintCandleBar { rows: [number, number, number][] }

export interface Cell {
  /** The prices the row covers, half a step beyond its first and last. */
  from: number;
  to: number;
  sell: number;
  buy: number;
  poc: boolean;
  /** Bought at least `ratio` times what was sold one row below. */
  buyImbalance: boolean;
  /** Sold at least `ratio` times what was bought one row above. */
  sellImbalance: boolean;
}

export interface Cells { cells: Cell[]; delta: number; total: number; most: number }

export function buildCells(bar: FootprintSeriesBar, { tick, steps, ratio }: { tick: number; steps: number; ratio: number }): Cells | null {
  const rows = new Map<number, { sell: number; buy: number }>();
  let sold = 0, bought = 0;
  for (const [price, sell, buy] of bar.rows) {
    // Whole price steps first: 1430.05 / 0.05 is not a whole number in a computer.
    const at = Math.floor(Math.round(price / tick) / steps);
    const row = rows.get(at) ?? { sell: 0, buy: 0 };
    rows.set(at, { sell: row.sell + sell, buy: row.buy + buy });
    sold += sell; bought += buy;
  }
  const total = sold + bought;
  if (total === 0) return null;
  const ids = Array.from(rows.keys()), low = Math.min(...ids), high = Math.max(...ids);
  const at = (i: number) => rows.get(i) ?? { sell: 0, buy: 0 };
  let poc = low, most = 0;
  for (let i = low; i <= high; i++) {
    if (at(i).sell + at(i).buy > at(poc).sell + at(poc).buy) poc = i;
    most = Math.max(most, at(i).sell, at(i).buy);
  }
  const cells = Array.from({ length: high - low + 1 }, (_, k): Cell => {
    const i = low + k, { sell, buy } = at(i);
    return {
      from: (i * steps - 0.5) * tick, to: ((i + 1) * steps - 0.5) * tick, sell, buy, poc: i === poc,
      buyImbalance: i > low && buy > 0 && buy >= ratio * at(i - 1).sell,
      sellImbalance: i < high && sell > 0 && sell >= ratio * at(i + 1).buy,
    };
  });
  return { cells, delta: bought - sold, total, most };
}

const NICE = [1, 2, 5];

/** The fewest price steps per row (1, 2, 5, 10, 20, 50, ...) that make a row at least `minPx` high. */
export function autoSteps(tick: number, pxPerRupee: number, minPx: number): number {
  if (!(pxPerRupee > 0) || !(tick > 0)) return 1;
  for (let power = 1; power <= 1e7; power *= 10) for (const n of NICE) if (n * power * tick * pxPerRupee >= minPx) return n * power;
  return 1;
}

/** The fewest price steps per row (as above) that show a whole candle in at most `most` rows. */
export function fitSteps(bar: FootprintSeriesBar, tick: number, most: number): number {
  const at = bar.rows.map((r) => Math.round(r[0] / tick));
  if (at.length === 0) return 1;
  const low = Math.min(...at), high = Math.max(...at);
  for (let power = 1; power <= 1e7; power *= 10) for (const n of NICE) if (Math.floor(high / (n * power)) - Math.floor(low / (n * power)) < most) return n * power;
  return 1;
}

/** Normal candles for all the time there is, with the recorded rows where they exist. */
export function mergeCandles(candles: readonly FootprintCandleBar[], recorded: readonly FootprintSeriesBar[]): FootprintSeriesBar[] {
  const out = new Map<number, FootprintSeriesBar>(candles.map((c) => [c.time, { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, rows: [] }]));
  const newest = recorded[recorded.length - 1]?.time, last = candles[candles.length - 1]?.time ?? 0;
  for (const r of recorded) {
    const c = out.get(r.time);
    // The exchange's candle is complete once a newer one stands beside it; the newest ones are the recorder's to finish.
    out.set(r.time, c ? { ...r, open: c.open, high: Math.max(c.high, r.high), low: Math.min(c.low, r.low), close: r.time === newest || r.time >= last ? r.close : c.close } : r);
  }
  return Array.from(out.values()).sort((a, b) => a.time - b.time);
}

/** 1.2K, 2.5L, 1.2Cr: a number that fits a cell. */
export function compact(n: number): string {
  const [size, unit] = n >= 9_950_000 ? [1e7, 'Cr'] : n >= 99_500 ? [1e5, 'L'] : n >= 1_000 ? [1e3, 'K'] : [1, ''];
  if (!unit) return String(Math.round(n));
  const v = n / Number(size);
  return `${v >= 9.95 ? Math.round(v) : v.toFixed(1)}${unit}`;
}
export const signed = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${compact(Math.abs(n))}`;
