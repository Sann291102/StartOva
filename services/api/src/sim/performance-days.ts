import { istDateKey } from '../discipline/market-calendar';

/**
 * The days of an account, worked out from one read of its trades and one of its
 * captured closes. Pure, so that it can be compared with a hand-made account.
 *
 * It replaces a read of all earlier trades FOR EACH day: a year on the chart was
 * about a thousand queries.
 */
export interface DayTrade {
  executedAt: Date;
  /** Null for a fill that only opened. */
  realizedPnl: number | null;
  charges: number;
  symbol: string;
}

export interface CapturedDay {
  dateKey: string;
  openingValue: number;
  closingValue: number;
  realizedPnl: number;
  unrealizedPnl: number;
  charges: number;
  tradesCount: number;
  winCount: number;
  lossCount: number;
}

export interface Mover {
  symbol: string;
  pnl: number;
}

export interface DayEntry extends CapturedDay {
  dailyReturnPct: number;
  /** Always 0: the paper wallet has no way to put money in or out. */
  fundsInOut: number;
  bestPerformer: Mover | null;
  worstPerformer: Mover | null;
  source: 'snapshot' | 'derived';
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Percent from `from` to `to`; 0 when there is nothing to divide by. */
export function pctReturn(from: number, to: number): number {
  return from === 0 ? 0 : round2(((to - from) / from) * 100);
}

/**
 * @param keys     the wanted days, oldest first
 * @param trades   every trade since the last reset, in any order
 * @param epochDay the day of the last reset: a close captured on or before it describes the old account
 */
export function buildDays(keys: readonly string[], startingBalance: number, trades: readonly DayTrade[], captured: readonly CapturedDay[], epochDay: string | null): DayEntry[] {
  const snapshots = new Map(captured.filter((c) => !epochDay || c.dateKey > epochDay).map((c) => [c.dateKey, c]));
  const byDay = new Map<string, DayTrade[]>();
  for (const t of trades) {
    const key = istDateKey(t.executedAt);
    const list = byDay.get(key);
    if (list) list.push(t);
    else byDay.set(key, [t]);
  }
  const tradeDays = [...byDay.keys()].sort();
  let next = 0;
  let realized = 0;
  let charged = 0;

  return keys.map((dateKey) => {
    // Everything up to and with this day, also what happened on a day that is not on the list.
    for (; next < tradeDays.length && tradeDays[next] <= dateKey; next += 1) {
      for (const t of byDay.get(tradeDays[next])!) {
        realized += t.realizedPnl ?? 0;
        charged += t.charges;
      }
    }
    const today = byDay.get(dateKey) ?? [];
    const closing = today.filter((t) => t.realizedPnl !== null);
    const { best, worst } = moversOf(closing);
    const snapshot = snapshots.get(dateKey);
    if (snapshot) {
      return { ...snapshot, dailyReturnPct: pctReturn(snapshot.openingValue, snapshot.closingValue), fundsInOut: 0, bestPerformer: best, worstPerformer: worst, source: 'snapshot' };
    }
    const dayRealized = round2(closing.reduce((a, t) => a + t.realizedPnl!, 0));
    const dayCharges = round2(today.reduce((a, t) => a + t.charges, 0));
    const closingValue = round2(startingBalance + round2(realized) - round2(charged));
    const openingValue = round2(closingValue - dayRealized + dayCharges);
    return {
      dateKey,
      openingValue,
      closingValue,
      dailyReturnPct: pctReturn(openingValue, closingValue),
      realizedPnl: dayRealized,
      // What an open position was worth on a past day is not stored anywhere.
      unrealizedPnl: 0,
      fundsInOut: 0,
      tradesCount: today.length,
      winCount: closing.filter((t) => t.realizedPnl! > 0).length,
      lossCount: closing.filter((t) => t.realizedPnl! < 0).length,
      charges: dayCharges,
      bestPerformer: best,
      worstPerformer: worst,
      source: 'derived',
    };
  });
}

/** The contracts that made and lost most on a day. */
export function moversOf(closing: readonly DayTrade[]): { best: Mover | null; worst: Mover | null } {
  const by = new Map<string, number>();
  for (const t of closing) by.set(t.symbol, (by.get(t.symbol) ?? 0) + (t.realizedPnl ?? 0));
  const list = [...by].map(([symbol, pnl]) => ({ symbol, pnl: round2(pnl) })).sort((a, b) => b.pnl - a.pnl);
  return { best: list[0] ?? null, worst: list[list.length - 1] ?? null };
}

export interface TradeFigures {
  totalTrades: number;
  winCount: number;
  lossCount: number;
  /** Mean of the trades that made money, before charges. Null without one. */
  averageWin: number | null;
  /** Mean of those that lost, as a positive amount, before charges. */
  averageLoss: number | null;
  /** What one closed trade brought on average, before charges. */
  expectancy: number | null;
  longestLosingRun: number;
}

/** @param results the realized result of every closed trade, oldest first */
export function tradeFigures(results: readonly number[]): TradeFigures {
  const wins = results.filter((r) => r > 0);
  const losses = results.filter((r) => r < 0);
  const mean = (list: readonly number[]) => (list.length ? round2(list.reduce((a, b) => a + b, 0) / list.length) : null);
  let run = 0;
  let longest = 0;
  for (const r of results) {
    run = r < 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  const loss = mean(losses);
  return { totalTrades: results.length, winCount: wins.length, lossCount: losses.length, averageWin: mean(wins), averageLoss: loss === null ? null : Math.abs(loss), expectancy: mean(results), longestLosingRun: longest };
}

/** The deepest fall from an earlier high of the account's daily value, in percent (0 or below). */
export function largestFallPct(startingBalance: number, closes: readonly number[]): number {
  let high = startingBalance;
  let worst = 0;
  for (const v of closes) {
    high = Math.max(high, v);
    if (high > 0) worst = Math.min(worst, ((v - high) / high) * 100);
  }
  return round2(worst);
}

/**
 * The closes that say what the account was worth. A day whose close was missed is
 * worked out from closed trades alone; while positions were carried that is not the
 * account's value, and a fall seen in it never happened.
 */
export function knownCloses(days: readonly Pick<DayEntry, 'closingValue' | 'unrealizedPnl' | 'source'>[]): number[] {
  let carried = false;
  return days.flatMap((d) => {
    if (d.source === 'snapshot') carried = d.unrealizedPnl !== 0;
    return d.source === 'derived' && carried ? [] : [d.closingValue];
  });
}
