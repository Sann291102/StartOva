import { CANDLE_MS, sessionKey, type Candle, type Side } from '../../src/workstation/structure-engine';
import type { SideRead, StructureRead } from './engine';

/**
 * What happened after the structure engine saw something, and whether that
 * could be luck. Pure: candles and reads in, a table out. A year of every F&O
 * stock does not fit in memory at once, so stocks are handed over one by one.
 *
 * How it stays honest:
 *   - A case starts on the candle a condition FIRST holds in a session, is
 *     entered at the next candle's open and measured one hour later, the same
 *     day. Nothing is used before it was known.
 *   - The move is measured against the average move of all stocks in that same
 *     hour, so a rising market is not mistaken for a working rule.
 *   - Stocks move together, so a day counts once, not once per stock.
 *   - The first 70 % of the days are looked at; the last 30 % only confirm.
 *   - The number of questions asked is held against every answer.
 */

export const HOLD_CANDLES = 12;
export const FIRST_PART = 0.7;
/** Fewer stocks than this in one moment, and their average is not "the market". */
export const MIN_STOCKS = 20;
const LEVEL = 0.05;

export const CONDITIONS: ReadonlyArray<{ key: string; label: string; holds: (s: SideRead) => boolean }> = [
  { key: 'vwap', label: 'Price on this side of VWAP', holds: (s) => s.vwap === true },
  { key: 'bos', label: 'Break of structure', holds: (s) => s.bos },
  { key: 'fresh-zone', label: 'Fresh zone, untested', holds: (s) => s.state === 'fresh-untested' },
  { key: 'retest', label: 'Retest in progress', holds: (s) => s.state === 'retest-in-progress' },
  { key: 'gap', label: 'Open gap', holds: (s) => s.fvg === 'open' },
  { key: 'sweep', label: 'Liquidity sweep', holds: (s) => s.sweep },
  { key: 'zone-broken', label: 'Zone broken', holds: (s) => s.state === 'zone-broken' },
  { key: 'aligned', label: 'Retest, break and VWAP together', holds: (s) => s.state === 'retest-in-progress' && s.bos && s.vwap === true },
];
const SIDES: readonly Side[] = ['bull', 'bear'];
/** Every row of the table is one question asked of the same history. */
export const QUESTIONS = CONDITIONS.length * SIDES.length;

export interface Part {
  cases: number;
  days: number;
  /** Average move for the side, over the market's, in percent. A day counts once. */
  averagePct: number | null;
  /** Share of cases that beat the market. */
  aheadShare: number | null;
  t: number | null;
  /** Chance of a result this far from zero if there is nothing there. */
  p: number | null;
}

export interface Row {
  key: string;
  label: string;
  side: Side;
  first: Part;
  last: Part;
  /**
   * holds: clear in the first part after counting every question, and again,
   * the same way round, in the last. reversed: the same, against the side.
   */
  verdict: 'holds' | 'reversed' | 'not shown';
}

interface Case {
  day: string;
  excessPct: number;
}

/** Move in percent from the next open to the close one hour on; null when that hour is not whole. */
function hourAfter(candles: Candle[], i: number): number | null {
  const entry = candles[i + 1];
  const exit = candles[i + HOLD_CANDLES];
  if (!exit || exit.t - candles[i].t !== HOLD_CANDLES * CANDLE_MS || sessionKey(exit.t) !== sessionKey(candles[i].t)) return null;
  return (exit.c / entry.o - 1) * 100;
}

/** Hand every stock to `addToMarket` first, then every stock to `addCases`, then ask for the `table`. */
export class Study {
  private readonly market = new Map<number, { sum: number; stocks: number }>();
  private readonly days = new Set<string>();
  private readonly cases = new Map<string, Case[]>();

  addToMarket(candles: Candle[]): void {
    candles.forEach((c, i) => {
      this.days.add(sessionKey(c.t));
      const move = hourAfter(candles, i);
      if (move === null) return;
      const m = this.market.get(c.t) ?? { sum: 0, stocks: 0 };
      m.sum += move;
      m.stocks += 1;
      this.market.set(c.t, m);
    });
  }

  addCases(candles: Candle[], reads: StructureRead[]): void {
    for (const side of SIDES) {
      const held = CONDITIONS.map(() => false);
      let day = '';
      candles.forEach((c, i) => {
        const today = sessionKey(c.t);
        if (today !== day) held.fill(false);
        day = today;
        const read = reads[i]?.[side];
        const moment = this.market.get(c.t);
        CONDITIONS.forEach(({ key, holds }, k) => {
          const now = !!read && holds(read);
          const started = now && !held[k];
          held[k] = now;
          if (!started || !moment || moment.stocks < MIN_STOCKS) return;
          const move = hourAfter(candles, i);
          if (move === null) return;
          const excess = move - moment.sum / moment.stocks;
          const id = `${key}|${side}`;
          const list = this.cases.get(id);
          const found = { day, excessPct: side === 'bull' ? excess : -excess };
          if (list) list.push(found);
          else this.cases.set(id, [found]);
        });
      });
    }
  }

  table(): { rows: Row[]; from: string; checkedFrom: string; to: string; days: number } {
    const ordered = [...this.days].sort();
    const checkedFrom = ordered[Math.floor(ordered.length * FIRST_PART)];
    const rows = CONDITIONS.flatMap(({ key, label }) =>
      SIDES.map((side): Row => {
        const all = this.cases.get(`${key}|${side}`) ?? [];
        const first = measure(all.filter((c) => c.day < checkedFrom));
        const last = measure(all.filter((c) => c.day >= checkedFrom));
        return { key, label, side, first, last, verdict: verdict(first, last) };
      }),
    );
    return { rows, from: ordered[0], checkedFrom, to: ordered[ordered.length - 1], days: ordered.length };
  }
}

export function measure(cases: Case[]): Part {
  const byDay = new Map<string, { sum: number; n: number }>();
  for (const c of cases) {
    const d = byDay.get(c.day) ?? { sum: 0, n: 0 };
    d.sum += c.excessPct;
    d.n += 1;
    byDay.set(c.day, d);
  }
  const means = [...byDay.values()].map((d) => d.sum / d.n);
  const n = means.length;
  const averagePct = n ? means.reduce((a, b) => a + b, 0) / n : null;
  const aheadShare = cases.length ? cases.filter((c) => c.excessPct > 0).length / cases.length : null;
  // Below 20 days a t statistic says nothing worth printing.
  const spread = n >= 20 ? Math.sqrt(means.reduce((a, m) => a + (m - averagePct!) ** 2, 0) / (n - 1)) : 0;
  const t = spread > 0 ? averagePct! / (spread / Math.sqrt(n)) : null;
  return { cases: cases.length, days: n, averagePct, aheadShare, t, p: t === null ? null : twoSided(t) };
}

function verdict(first: Part, last: Part): Row['verdict'] {
  if (first.p === null || last.p === null || first.p * QUESTIONS >= LEVEL || last.p >= LEVEL) return 'not shown';
  if (Math.sign(first.t!) !== Math.sign(last.t!)) return 'not shown';
  return first.t! > 0 ? 'holds' : 'reversed';
}

/** Two-sided tail of the bell curve (Abramowitz and Stegun 26.2.17, error under 1e-7). */
export function twoSided(t: number): number {
  const x = Math.abs(t);
  const k = 1 / (1 + 0.2316419 * x);
  const poly = k * (0.31938153 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + k * 1.330274429))));
  return Math.min(1, 2 * poly * Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI));
}
