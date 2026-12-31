import { planSetup, type SetupPlan, type SetupSide } from '@startova/strategy-core';
import type { PolicyCheck } from './execution-policy';
import { MAX_QUOTE_CLOCK_SKEW_MS, zoneCheckLabel } from './zone-execution';

/**
 * The institutional traders' decision, pure. Paper only.
 *
 * They act on one thing: a setup whose seven steps happened in order and whose
 * price has just come back into the order block for the first time. The watcher
 * judged that on a closed candle; here it is checked once more against the live
 * price, because minutes may have passed.
 */
export const INSTITUTIONAL_STOCKS = 'institutional-stocks';
export const INSTITUTIONAL_OPTIONS = 'institutional-options';
export const INSTITUTIONAL_AGENTS: readonly string[] = [INSTITUTIONAL_STOCKS, INSTITUTIONAL_OPTIONS];
export const INSTITUTIONAL_STRATEGY_ID = 'institutional-seven-steps';
export const INSTITUTIONAL_STRATEGY_NAME = 'Return to the order block after a sweep';

/** `returnedAt` is the OPEN of the candle: a current one is 5 to 10 minutes old, plus the scan. */
export const MAX_RETURN_AGE_MS = 12 * 60_000;
/** How far past the block, in heights of it, price may already be. */
const MAX_RUN_HEIGHTS = 1;

const LABELS: Record<string, string> = {
  'setup-returned': 'Price came back to the block for the first time',
  'setup-fresh': 'The return is from the newest closed candle',
  'setup-bigger-picture': 'The larger charts allow this side',
  'setup-before-cutoff': 'Early enough in the day',
  'price-at-block': 'Price is still at the block',
  'setup-risk': 'The distance to the stop makes sense',
  'contract-available': 'A contract that can carry the setup',
};
export const institutionalCheckLabel = (id: string): string => LABELS[id] ?? zoneCheckLabel(id);

export interface SetupLevels { atr: number; extreme: number; blockTop: number | null; blockBottom: number | null; nextPool: number | null }
export interface SetupEntryFacts {
  now: Date;
  lastEntryMinute: number;
  minuteOfDay: number;
  setup: { side: SetupSide; state: string; returnedAt: Date | null; biggerResult: string; levels: SetupLevels };
  quote: { ltp: number; updatedAt: Date | null; marketOpen: boolean } | null;
  /** What the order is modelled to fill at, on the stock or index. */
  entry: number;
  maxQuoteAgeMs: number;
  feedFresh: boolean;
  feedDetail: string;
}

export function assessSetupEntry(f: SetupEntryFacts): { ok: boolean; plan: SetupPlan | null; checks: PolicyCheck[]; reason: string | null; failedCheckId: string | null } {
  const checks: PolicyCheck[] = [];
  const push = (id: string, passed: boolean, detail: string) => checks.push({ id, label: institutionalCheckLabel(id), passed, detail });
  const { setup: s, quote: q } = f, long = s.side === 'long', { blockTop: top, blockBottom: bottom } = s.levels;

  push('setup-returned', s.state === 'returned', s.state === 'returned' ? 'All steps happened in order, and price is back in the block.' : `The setup is ${s.state}.`);
  const age = s.returnedAt ? f.now.getTime() - s.returnedAt.getTime() : null, fresh = age !== null && age >= 0 && age <= MAX_RETURN_AGE_MS;
  push('setup-fresh', fresh, age === null ? 'No return is recorded.' : fresh ? 'The return is on the newest closed candle.' : `The return is ${Math.round(age / 60_000)} minutes old.`);
  push('setup-bigger-picture', s.biggerResult === 'pass', s.biggerResult === 'pass' ? 'The 15-minute and 1-hour charts do not run against it, and price is in the right half of its range.' : s.biggerResult === 'fail' ? 'A larger chart runs against it, or price is in the wrong half of its range.' : 'The larger charts could not be read, and a missing reading is never agreement.');
  push('setup-before-cutoff', f.minuteOfDay < f.lastEntryMinute, f.minuteOfDay < f.lastEntryMinute ? 'There is time left before the close.' : 'Too late in the day for a new trade.');

  const raw = q?.updatedAt ? f.now.getTime() - q.updatedAt.getTime() : null;
  const current = !!q && q.ltp > 0 && q.marketOpen && raw !== null && raw >= -MAX_QUOTE_CLOCK_SKEW_MS && raw <= f.maxQuoteAgeMs;
  push('stock-quote-fresh', current, !q ? 'There is no live price.' : !q.marketOpen ? 'The session is closed.' : raw === null ? 'The price has no time, so its age is not known.' : `The price is ${Math.max(0, raw)} ms old, ${f.maxQuoteAgeMs} ms are allowed.`);
  push('quote-freshness', f.feedFresh, f.feedDetail);

  let at = false;
  if (q && top !== null && bottom !== null && top > bottom) at = long ? q.ltp > s.levels.extreme && q.ltp <= top + MAX_RUN_HEIGHTS * (top - bottom) : q.ltp < s.levels.extreme && q.ltp >= bottom - MAX_RUN_HEIGHTS * (top - bottom);
  push('price-at-block', at, at ? 'Price is at the block.' : 'Price has already left the block, or gone through it.');

  const plan = planSetup({ side: s.side, sweep: { at: 0, extreme: s.levels.extreme }, atr: s.levels.atr }, f.entry);
  const why = { risk_too_small: 'The stop would be inside ordinary movement.', risk_too_large: 'The stop is too far away for this market.', entry_beyond_stop: 'Price is already past the stop.', target_below_zero: 'The target would be below zero.' };
  push('setup-risk', plan.ok, plan.ok ? `Stop ${plan.plan.stop.toFixed(2)}, target ${plan.plan.target.toFixed(2)}, ${plan.plan.riskAtr.toFixed(2)} ATR of risk.` : why[plan.reason]);

  const failed = checks.find((c) => !c.passed);
  return { ok: !failed, plan: plan.ok ? plan.plan : null, checks, reason: failed?.detail ?? null, failedCheckId: failed?.id ?? null };
}

export interface SizeInput { equity: number; riskPct: number; allocationPct: number; entry: number; stop: number; lotSize: number }
export interface Size { quantity: number; riskBudget: number; allocation: number; reason: string | null; checkId: string | null }

/** Whole lots inside the risk budget and the allocation; the stop is never moved to make a size fit. */
export function sizeByRisk(i: SizeInput): Size {
  const riskBudget = Math.round(i.equity * i.riskPct) / 100, allocation = Math.round(i.equity * i.allocationPct) / 100, distance = Math.abs(i.entry - i.stop);
  const lots = (n: number) => Math.floor(n / i.lotSize) * i.lotSize;
  if (!(i.equity > 0) || !(i.entry > 0) || !(distance > 0)) return { quantity: 0, riskBudget, allocation, reason: 'There is nothing to size a position from.', checkId: 'risk-plan' };
  const byRisk = lots(riskBudget / distance), byMoney = lots(allocation / i.entry), quantity = Math.min(byRisk, byMoney);
  return quantity > 0 ? { quantity, riskBudget, allocation, reason: null, checkId: null }
    : byRisk <= 0 ? { quantity: 0, riskBudget, allocation, reason: `One lot of ${i.lotSize} risks more than the ₹${riskBudget.toFixed(0)} allowed.`, checkId: 'risk-budget' }
      : { quantity: 0, riskBudget, allocation, reason: `One lot of ${i.lotSize} costs more than the ₹${allocation.toFixed(0)} allowed.`, checkId: 'allocation-ceiling' };
}

/** Has the stock or index reached the level its setup planned? The option is then closed whatever its premium says. */
export function levelReached(side: SetupSide, price: number, plan: { stop: number | null; target: number | null }): 'STOP' | 'TARGET' | null {
  const sign = side === 'long' ? 1 : -1;
  if (plan.stop !== null && sign * (price - plan.stop) <= 0) return 'STOP';
  if (plan.target !== null && sign * (price - plan.target) >= 0) return 'TARGET';
  return null;
}

/** One trade for one setup and profile, ever. */
export const institutionalKey = (profileId: string, setupKey: string): string => `institutional:${profileId}:${setupKey}`;
