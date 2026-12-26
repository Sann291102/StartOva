import { SESSION_SLOTS, rank, slotLabel, type StageStock } from './model';

/**
 * One trading day of every stock, moment by moment: the arithmetic behind the
 * stage. Pure. A moment is a closed 5-minute candle; while the market is open the
 * latest price follows as one more moment. A stock without a value at a moment is
 * not counted there; a missing candle keeps the last known one and leaves a gap in
 * its line.
 */
export interface Moment {
  up: number;
  down: number;
  same: number;
  /** The middle stock, and the edges of the middle half. Null when nothing is known. */
  middle: number | null;
  q1: number | null;
  q3: number | null;
  /** Stock indexes, best first. */
  order: number[];
  /** Place of each stock, from 0; -1 when it is not counted. */
  place: number[];
}

export interface StageDay {
  stocks: readonly StageStock[];
  /** Number of closed candles anybody has. */
  slots: number;
  /** One more moment after the candles: the latest price. */
  live: boolean;
  /** The last moment. */
  last: number;
  /** Move at a moment, or null. */
  at(i: number, k: number): number | null;
  moment(k: number): Moment;
  label(k: number): string;
}

const quantile = (sorted: readonly number[], q: number): number | null => {
  if (sorted.length === 0) return null;
  const z = (sorted.length - 1) * q;
  const l = Math.floor(z);
  const h = Math.ceil(z);
  return sorted[l]! + (sorted[h]! - sorted[l]!) * (z - l);
};
export const middleOf = (values: readonly number[]) => quantile([...values].sort((a, b) => a - b), 0.5);

function momentOf(values: ReadonlyArray<number | null>, symbols: readonly string[]): Moment {
  const order = values.map((_, i) => i).filter((i) => values[i] !== null);
  // Equal moves stand by name, so that places never flicker.
  order.sort((a, b) => values[b]! - values[a]! || (symbols[a]! < symbols[b]! ? -1 : 1));
  const place = new Array<number>(values.length).fill(-1);
  order.forEach((i, n) => { place[i] = n; });
  const rising = order.map((i) => values[i]!).reverse();
  const up = rising.filter((v) => v > 0).length;
  const down = rising.filter((v) => v < 0).length;
  return { up, down, same: rising.length - up - down, middle: quantile(rising, 0.5), q1: quantile(rising, 0.25), q3: quantile(rising, 0.75), order, place };
}

export function dayOf(stocks: readonly StageStock[], live: boolean): StageDay {
  const slots = Math.min(SESSION_SLOTS, stocks.reduce((n, s) => Math.max(n, s.path?.length ?? 0), 0));
  const last = Math.max(0, slots - 1 + (live || slots === 0 ? 1 : 0));
  // Filled forward once: a gap keeps the last known move for the places.
  const known = stocks.map((s) => {
    if (!s.path) return null;
    let v: number | null = null;
    return Array.from({ length: slots }, (_, k) => (v = s.path![k] ?? v));
  });
  const at = (i: number, k: number): number | null => (k >= last ? stocks[i]!.pct : (known[i]?.[k] ?? null));
  const symbols = stocks.map((s) => s.symbol);
  const kept = new Map<number, Moment>();
  return {
    stocks,
    slots,
    live: live && slots > 0,
    last,
    at,
    moment(k) {
      const n = Math.max(0, Math.min(last, k));
      let m = kept.get(n);
      if (!m) kept.set(n, (m = momentOf(stocks.map((_, i) => at(i, n)), symbols)));
      return m;
    },
    label: (k) => (k >= last && (live || slots === 0) ? 'Now' : slotLabel(Math.min(k, slots - 1))),
  };
}

/** Who fills the panels: the leaders of each side at the last moment, inside a filter. */
export function leaders(day: StageDay, keep: ReadonlySet<string> | null): { bull: StageStock[]; bear: StageStock[] } {
  const { bull, bear } = rank(keep ? day.stocks.filter((s) => keep.has(s.symbol)) : day.stocks);
  return { bull, bear };
}

/** "1st", "2nd", "113th". */
export function nth(n: number): string {
  const teens = n % 100 > 10 && n % 100 < 14;
  return `${n}${teens ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

export const rupees = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Whole rupees where the paise say nothing. */
export const whole = (n: number) => (n < 200 ? rupees(n) : Math.round(n).toLocaleString('en-IN'));

/** "+1.20%", "−0.40%", "0.00%". */
export const move = (v: number | null, digits = 2): string => (v === null ? 'not known' : `${v >= 0.5 / 10 ** digits ? '+' : v <= -0.5 / 10 ** digits ? '−' : ''}${Math.abs(v).toFixed(digits)}%`);
