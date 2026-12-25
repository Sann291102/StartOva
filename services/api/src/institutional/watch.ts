import {
  INSTITUTIONAL_RULES_VERSION, RULEBOOK, biggerPicture, findInstitutionalSetups, indiaDay, planSetup, setupSteps,
  type Bar, type InstitutionalSetupRead, type SetupStep,
} from '@startova/strategy-core';
import { LAST_ENTRY, minuteOfDay, simulate, type SimResult } from './measure';

/** What the watcher stores of one setup. Pure: closed candles in, rows out. */
export interface WatchedSetup {
  setupKey: string; side: 'long' | 'short'; state: InstitutionalSetupRead['state']; endedReason: string | null;
  sweepAt: number; candleAt: number; returnedAt: number | null; stepsDone: number; steps: SetupStep[];
  levels: { atr: number; extreme: number; blockTop: number | null; blockBottom: number | null; nextPool: number | null };
  biggerResult: string;
  watchResult: SimResult | 'no_plan' | null; watchR: number | null; watchPlan: { entry: number; stop: number; target: number } | null;
}

export const setupKey = (symbol: string, side: string, sweepAt: number): string => `${symbol}|${side}|${new Date(sweepAt).toISOString()}|${INSTITUTIONAL_RULES_VERSION}`;

/** The nearest pool on the other side, where price may stop before the target. */
function nextPool(bars: readonly Bar[], long: boolean, from: number): number | null {
  const sign = long ? 1 : -1, side = (b: Bar) => (long ? b.h : b.l);
  const turns = bars.slice(-RULEBOOK.poolBars).flatMap((b, i, all) => (i >= 2 && i + 2 < all.length && [1, 2].every((k) => sign * (side(b) - side(all[i - k])) > 0 && sign * (side(b) - side(all[i + k])) > 0) ? [side(b)] : []));
  const ahead = turns.filter((p) => sign * (p - from) > 0).sort((a, b) => sign * (a - b));
  return ahead[0] ?? null;
}

/** Every setup of the newest trading day of these closed candles. */
export function watchedSetups(symbol: string, bars: readonly Bar[]): WatchedSetup[] {
  const last = bars[bars.length - 1];
  if (!last) return [];
  const today = indiaDay(last.t);
  return findInstitutionalSetups(bars).filter((s) => indiaDay(s.sweep.at) === today).map((s) => {
    const until = s.returnedAt ?? s.ended?.at ?? last.t, cut = bars.findIndex((b) => b.t === until) + 1, seen = bars.slice(0, cut);
    const bigger = biggerPicture(seen, s.side), steps = setupSteps(s, bigger), long = s.side === 'long';
    let watch: Pick<WatchedSetup, 'watchResult' | 'watchR' | 'watchPlan'> = { watchResult: null, watchR: null, watchPlan: null };
    const next = s.returnedAt !== null && bigger.result === 'pass' ? bars[cut] : undefined;
    if (next && indiaDay(next.t) === today && minuteOfDay(next.t) < LAST_ENTRY) {
      const p = planSetup(s, next.o), t = p.ok ? simulate(bars, cut, s.side, p.plan.stop, p.plan.target) : null;
      watch = p.ok && t ? { watchResult: t.result, watchR: t.result === 'open' ? null : Math.round(t.r * 1000) / 1000, watchPlan: { entry: p.plan.entry, stop: p.plan.stop, target: p.plan.target } } : { watchResult: 'no_plan', watchR: null, watchPlan: null };
    }
    return {
      setupKey: setupKey(symbol, s.side, s.sweep.at), side: s.side, state: s.state, endedReason: s.ended?.reason ?? null,
      sweepAt: s.sweep.at, candleAt: until, returnedAt: s.returnedAt, stepsDone: steps.filter((x) => x.result === 'pass').length, steps,
      levels: { atr: s.atr, extreme: s.sweep.extreme, blockTop: s.block?.top ?? null, blockBottom: s.block?.bottom ?? null, nextPool: s.block ? nextPool(seen, long, long ? s.block.top : s.block.bottom) : null },
      biggerResult: bigger.result, ...watch,
    };
  });
}
