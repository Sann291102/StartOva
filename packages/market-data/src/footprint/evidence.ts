import { inSession, sessionStart, summarizeBar, type FootprintBar } from './footprint';

/**
 * What the saved minutes of one instrument say, for the agents that explain the
 * market. Every figure is counted from the rows; none of them is a forecast, a
 * signal or a level to trade. The side of a trade is an estimate, so all that is
 * built on it (delta, imbalance, absorption) is one too.
 */

export interface FootprintSession {
  /** The day in India, YYYY-MM-DD. */
  day: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  bought: number;
  sold: number;
  delta: number;
  /** The price with the most volume. */
  busiestPrice: number;
  openInterest: number | null;
  openInterestChange: number | null;
  /** Counted by the exchange while nothing was recorded; null where it is not known. */
  missed: number | null;
  minutes: number;
}

export interface FootprintZone { from: number; to: number; bought: number; sold: number; delta: number }
export interface FootprintRun { time: number; side: 'bought' | 'sold'; from: number; to: number; rows: number }
export interface FootprintAbsorption {
  time: number;
  /** Who was more aggressive and did not move the price. */
  side: 'bought' | 'sold';
  volume: number;
  delta: number;
  open: number;
  close: number;
}

export interface FootprintEvidence {
  /** The newest last, five at most. */
  sessions: FootprintSession[];
  /** Bought minus sold, added up through the newest session. */
  cumulative: { now: number; highest: number; lowest: number };
  /** Of the newest session: where one side was the most ahead, three each at most. */
  zones: { bought: FootprintZone[]; sold: FootprintZone[] };
  /** Three or more rows in a row where one side was at least three times the other, one row away. The newest first. */
  imbalances: FootprintRun[];
  /** Much volume from one side, and a price that did not follow. The newest first. */
  absorption: FootprintAbsorption[];
  /** The newest session beside the one before it; null when there is only one. */
  change: { volume: number; delta: number; openInterest: number | null } | null;
}

const RATIO = 3;
const ROWS = 12;
const ZONES = 20;
const MOST = 5;
const IST = 330 * 60_000;

const sessionOf = (bars: readonly FootprintBar[]): FootprintSession => {
  const at = new Map<number, number>();
  let bought = 0, sold = 0, change: number | null = null, openInterest: number | null = null, missed: number | null = null;
  for (const b of bars) {
    for (const l of b.levels) {
      bought += l.buyVolume;
      sold += l.sellVolume;
      at.set(l.price, (at.get(l.price) ?? 0) + l.buyVolume + l.sellVolume);
    }
    if (b.openInterest !== undefined) openInterest = b.openInterest;
    if (b.oiDelta !== undefined) change = (change ?? 0) + b.oiDelta;
    if (b.missedVolume !== undefined) missed = (missed ?? 0) + b.missedVolume;
  }
  const first = bars[0]!, last = bars[bars.length - 1]!;
  return {
    day: new Date(first.time + IST).toISOString().slice(0, 10),
    open: first.open,
    high: Math.max(...bars.map((b) => b.high)),
    low: Math.min(...bars.map((b) => b.low)),
    close: last.close,
    volume: bought + sold,
    bought,
    sold,
    delta: bought - sold,
    busiestPrice: [...at].reduce((a, b) => (b[1] > a[1] ? b : a), [first.close, -1])[0],
    openInterest,
    openInterestChange: change,
    missed,
    minutes: bars.length,
  };
};

const cents = (n: number) => Math.round(n * 100) / 100;

/** Rows of one height from the lowest price up. Empty ones are in it: a gap ends a run. */
function rowsOf(bars: readonly FootprintBar[], tick: number, most: number): FootprintZone[] {
  const steps = new Map<number, { bought: number; sold: number }>();
  for (const b of bars) {
    for (const l of b.levels) {
      const at = Math.round(l.price / tick), row = steps.get(at) ?? { bought: 0, sold: 0 };
      steps.set(at, { bought: row.bought + l.buyVolume, sold: row.sold + l.sellVolume });
    }
  }
  if (steps.size === 0) return [];
  const all = [...steps.keys()], low = all.reduce((a, b) => Math.min(a, b)), high = all.reduce((a, b) => Math.max(a, b));
  const height = Math.max(1, Math.ceil((high - low + 1) / most));
  const out: FootprintZone[] = Array.from({ length: Math.floor((high - low) / height) + 1 }, (_, i) => ({ from: cents((low + i * height) * tick), to: cents((low + (i + 1) * height - 1) * tick), bought: 0, sold: 0, delta: 0 }));
  for (const [at, v] of steps) {
    const row = out[Math.floor((at - low) / height)]!;
    row.bought += v.bought;
    row.sold += v.sold;
    row.delta = row.bought - row.sold;
  }
  return out;
}

function runsOf(bar: FootprintBar, tick: number): FootprintRun[] {
  const rows = rowsOf([bar], tick, ROWS), out: FootprintRun[] = [];
  const ahead = {
    bought: (i: number) => i > 0 && rows[i]!.bought > 0 && rows[i]!.bought >= RATIO * rows[i - 1]!.sold,
    sold: (i: number) => i < rows.length - 1 && rows[i]!.sold > 0 && rows[i]!.sold >= RATIO * rows[i + 1]!.bought,
  };
  for (const side of ['bought', 'sold'] as const) {
    let from = -1;
    for (let i = 0; i <= rows.length; i += 1) {
      if (i < rows.length && ahead[side](i)) { if (from < 0) from = i; continue; }
      if (from >= 0 && i - from >= 3) out.push({ time: bar.time, side, from: rows[from]!.from, to: rows[i - 1]!.to, rows: i - from });
      from = -1;
    }
  }
  return out;
}

/** `minutes` in time order. Null when there is nothing in them. */
export function footprintEvidence(minutes: readonly FootprintBar[], tick: number): FootprintEvidence | null {
  const days = new Map<number, FootprintBar[]>();
  for (const b of minutes) {
    if (!inSession(b.time) || summarizeBar(b).totalVolume === 0) continue;
    const day = sessionStart(b.time), list = days.get(day);
    if (list) list.push(b); else days.set(day, [b]);
  }
  const all = [...days.values()], newest = all[all.length - 1];
  if (!newest || !(tick > 0)) return null;
  const sessions = all.slice(-MOST).map(sessionOf);

  let sum = 0, highest = 0, lowest = 0;
  const totals = newest.map((b) => {
    const t = summarizeBar(b);
    sum += t.delta;
    highest = Math.max(highest, sum);
    lowest = Math.min(lowest, sum);
    return t;
  });
  const middle = totals.map((t) => t.totalVolume).sort((a, b) => a - b)[Math.floor(totals.length / 2)]!;
  const absorption = newest.flatMap((b, i): FootprintAbsorption[] => {
    const { totalVolume: volume, delta } = totals[i]!;
    // Half as much again as a usual minute, a quarter of it one-sided, and no step in that direction.
    if (volume < middle * 1.5 || Math.abs(delta) < volume / 4) return [];
    const side = delta > 0 ? 'bought' as const : 'sold' as const;
    if (side === 'bought' ? b.close > b.open : b.close < b.open) return [];
    return [{ time: b.time, side, volume, delta, open: b.open, close: b.close }];
  });
  const zones = rowsOf(newest, tick, ZONES);
  const [last, before] = [sessions[sessions.length - 1]!, sessions[sessions.length - 2]];
  return {
    sessions,
    cumulative: { now: sum, highest, lowest },
    zones: {
      bought: zones.filter((z) => z.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 3),
      sold: zones.filter((z) => z.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 3),
    },
    imbalances: newest.flatMap((b) => runsOf(b, tick)).slice(-MOST).reverse(),
    absorption: absorption.slice(-MOST).reverse(),
    change: before ? { volume: last.volume - before.volume, delta: last.delta - before.delta, openInterest: last.openInterest !== null && before.openInterest !== null ? last.openInterest - before.openInterest : null } : null,
  };
}
