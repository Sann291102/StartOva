import { breachesDrawdown, breachesExposure, type DrawdownRead, type ExposureRead } from './execution-drawdown';
import { SESSION_OPEN_MINUTE, rejectCheckLabel, type PolicyCheck } from './execution-policy';

/**
 * The zone agent's decision (M4-B), pure.
 *
 * ## What it acts on
 *
 * One append-only `DecisionRecord` entry written by the Intelligence structure
 * scan: a record that has just moved into **Retest in progress** for the first
 * time (the first retest of a fresh zone). It never reads candles itself; the
 * one scan already did, once, for every customer and agent.
 *
 * ## Why every entry is revalidated here
 *
 * The record says what the last closed candle showed. By the time the agent
 * acts, the price has moved on, the feed may have stalled, or the record may
 * already have changed. So an entry needs ALL of these to be true at the
 * moment of the order, and each is a named check so a refusal is groupable:
 *
 *   - the entry is the record's newest entry, still Retest in progress;
 *   - it is the record's FIRST retest (no earlier Retest in progress entry);
 *   - its candle is the latest closed 5-minute candle (no acting on an old read);
 *   - the three gating checks on that entry passed (latest break of structure,
 *     zone fresh, unbroken zone);
 *   - the zone row is still unbroken;
 *   - the stock's own live quote is current and the session is open;
 *   - the live price is still at the zone, not through it and not run away.
 *
 * The remaining checks (board rank, VWAP side, gap, sweep, sector, timeframes) are carried
 * on the trade as evidence and do not gate it, so outcome statistics can later
 * show which of them matter.
 *
 * ## Levels
 *
 * Entry at market. The stop sits beyond the zone's far edge plus a buffer: the
 * zone's bottom for a long (demand zone), its top for a short (supply zone).
 * The target is `ZONE_R_MULTIPLE` times the entry-to-stop distance. Quantity
 * comes from the account's risk budget over that distance, capped by the
 * capital allocation. No leverage is assumed: notional never exceeds the
 * allocation, even though MIS would allow more.
 */

/** The agent identity zone trades are placed under. */
export const ZONE_AGENT = 'zone-structure';
/** Recorded as the intent's strategy, so the console and journal can group by it. */
export const ZONE_STRATEGY_ID = 'zone-first-retest';
export const ZONE_STRATEGY_NAME = 'First retest of a fresh zone';

/**
 * The checks on the record entry that must have passed.
 *
 * `board_rank` (top 25 of its side's strength board) gated entries until
 * 2026-12-22. The owner widened the agent to every stock on the F&O list, so it
 * is now evidence only: still recorded on every trade, and still split out in
 * the paper book, so its effect on outcomes stays measurable.
 */
export const ZONE_GATING_CHECKS = ['latest_bos', 'zone_fresh', 'zone_unbroken'] as const;

/** Reward as a multiple of the entry-to-stop distance (spec: 3R). */
export const ZONE_R_MULTIPLE = 3;

/**
 * How far behind the clock a record entry's candle may be.
 *
 * `candleAt` is the OPEN time of the last closed 5-minute candle, so a current
 * read is between 5 and 10 minutes old plus the scan's own delay. Twelve
 * minutes admits the latest closed candle and refuses the one before it.
 */
export const MAX_RECORD_CANDLE_AGE_MS = 12 * 60_000;

/**
 * How far AHEAD of this server's clock a quote's timestamp may be and still
 * count as current.
 *
 * The feed bridge stamps a quote with its own clock, and two machines' clocks
 * are never exactly equal. On 2026-12-22 a quote stamped 816 ms ahead read as
 * "-816 ms old" and was refused as stale, when it was the newest quote there
 * was. A small lead is clock skew, so it counts as 0 ms old. A larger lead
 * means a clock is badly wrong, and the age cannot be trusted, so it is
 * still refused.
 */
export const MAX_QUOTE_CLOCK_SKEW_MS = 2_000;

/** Stop buffer beyond the zone edge: this fraction of the zone's height ... */
export const ZONE_STOP_BUFFER_FRACTION = 0.1;
/** ... and never less than this fraction of the price (5 basis points). */
export const ZONE_STOP_MIN_BUFFER_FRACTION = 0.0005;

/**
 * How far past the zone's near edge the price may already be at entry, in
 * zone heights. Beyond it the move has left the zone and the retest is over.
 */
export const ZONE_MAX_RUN_HEIGHTS = 1;

/**
 * Account-wide notional ceiling across EVERY agent on the account, as a
 * percentage of wallet equity. The per-profile exposure bound cannot see the
 * other agents' positions; this one can. 100 means no leverage: the agents
 * together never hold more notional than the account's equity.
 */
export const DEFAULT_ACCOUNT_MAX_EXPOSURE_PCT = 100;

export type ZoneSide = 'bull' | 'bear';

export interface RecordEntryCheck {
  key: string;
  result: string;
  detail?: string;
}

export interface ZoneEntryFacts {
  now: Date;
  side: ZoneSide;
  /** The candidate entry. */
  entry: { seq: number; state: string; candleAt: Date; checks: RecordEntryCheck[] };
  /** The record's newest entry (may be the candidate itself). */
  newest: { seq: number; state: string };
  /** Whether any earlier entry of this record was already Retest in progress. */
  earlierRetest: boolean;
  /** The zone row the record follows; null when it could not be read. */
  zone: { kind: string; top: number; bottom: number; status: string; brokenAt: Date | null } | null;
  /** The stock's own live quote; null when the bridge does not carry one. */
  quote: { ltp: number; bid: number; ask: number; updatedAt: Date | null; marketOpen: boolean } | null;
  maxQuoteAgeMs: number;
  /** The index feed's liveness, from `assessFreshness`. */
  feedFresh: boolean;
  feedDetail: string;
}

export interface ZoneEntryAssessment {
  ok: boolean;
  checks: PolicyCheck[];
  reason: string | null;
  failedCheckId: string | null;
}

/** New check ids and labels, added to the shared label map by `zoneCheckLabel`. */
export const ZONE_CHECK_LABELS: Record<string, string> = {
  'record-current': 'Record still at its first retest',
  'record-first-retest': 'First retest of the zone',
  'record-candle-fresh': 'Record from the latest closed candle',
  'record-check-latest_bos': 'Latest break of structure agrees',
  'record-check-zone_fresh': 'Zone fresh',
  'record-check-zone_unbroken': 'Zone unbroken on a closed candle',
  'record-check-board_rank': 'On its strength board',
  'zone-intact': 'Zone still unbroken',
  'stock-quote-fresh': 'Stock quote is current',
  'price-at-zone': 'Price still at the zone',
  'account-exposure': 'Account exposure limit (all agents)',
  'symbol-already-open': 'No open position on this symbol',
};

export function zoneCheckLabel(id: string): string {
  return ZONE_CHECK_LABELS[id] ?? rejectCheckLabel(id);
}

/**
 * Is this record entry still a valid, current entry right now?
 *
 * Pure. Every check is evaluated (not short-circuited) so the stored record
 * of a refusal shows the whole picture; the first failing check is the reason.
 */
export function assessZoneEntry(f: ZoneEntryFacts): ZoneEntryAssessment {
  const checks: PolicyCheck[] = [];
  const push = (id: string, passed: boolean, detail: string) =>
    checks.push({ id, label: zoneCheckLabel(id), passed, detail });

  const current = f.newest.seq === f.entry.seq && f.entry.state === 'retest_in_progress';
  push(
    'record-current',
    current,
    current
      ? `Entry #${f.entry.seq} is the record's newest and is Retest in progress.`
      : `The record has moved on: newest entry #${f.newest.seq} is ${f.newest.state}.`,
  );

  push(
    'record-first-retest',
    !f.earlierRetest,
    f.earlierRetest ? 'The zone was already retested earlier in this record.' : 'No earlier retest in this record.',
  );

  const candleAgeMs = f.now.getTime() - f.entry.candleAt.getTime();
  const candleFresh = candleAgeMs >= 0 && candleAgeMs <= MAX_RECORD_CANDLE_AGE_MS;
  push(
    'record-candle-fresh',
    candleFresh,
    candleFresh
      ? `Read from the ${istHm(f.entry.candleAt)} IST candle, the latest closed one.`
      : `Read from the ${istHm(f.entry.candleAt)} IST candle, ${Math.round(candleAgeMs / 60_000)} minutes ago: not the latest closed candle.`,
  );

  for (const key of ZONE_GATING_CHECKS) {
    const c = f.entry.checks.find((x) => x.key === key);
    const passed = c?.result === 'pass';
    push(
      `record-check-${key}`,
      passed,
      c ? `${c.result === 'pass' ? 'Passed' : c.result === 'fail' ? 'Failed' : 'Not assessed'}: ${c.detail ?? key}` : `No ${key} check on the entry.`,
    );
  }

  const wantKind = f.side === 'bull' ? 'demand' : 'supply';
  const intact = !!f.zone && f.zone.kind === wantKind && f.zone.status !== 'broken' && f.zone.brokenAt == null;
  push(
    'zone-intact',
    intact,
    !f.zone
      ? 'The zone row could not be read.'
      : f.zone.kind !== wantKind
        ? `The zone is a ${f.zone.kind} zone, not the ${wantKind} zone this side needs.`
        : intact
          ? `The ${wantKind} zone is ${f.zone.status} and unbroken.`
          : `The ${wantKind} zone is broken.`,
  );

  const rawQuoteAgeMs = f.quote?.updatedAt ? f.now.getTime() - f.quote.updatedAt.getTime() : null;
  // A quote stamped slightly ahead of this clock is skew, not the future: 0 ms old.
  const skewTooLarge = rawQuoteAgeMs != null && rawQuoteAgeMs < -MAX_QUOTE_CLOCK_SKEW_MS;
  const quoteAgeMs = rawQuoteAgeMs == null || skewTooLarge ? rawQuoteAgeMs : Math.max(0, rawQuoteAgeMs);
  const quoteFresh =
    !!f.quote && f.quote.ltp > 0 && f.quote.marketOpen && quoteAgeMs != null && !skewTooLarge && quoteAgeMs <= f.maxQuoteAgeMs;
  push(
    'stock-quote-fresh',
    quoteFresh,
    !f.quote
      ? 'The live feed carries no quote for this stock right now.'
      : !f.quote.marketOpen
        ? 'The live feed reports this stock\'s session closed.'
        : quoteAgeMs == null
          ? 'The stock quote has no timestamp, so its age cannot be measured. Refusing rather than assuming.'
          : skewTooLarge
            ? `Stock quote is stamped ${-quoteAgeMs} ms ahead of this server's clock, more than the ${MAX_QUOTE_CLOCK_SKEW_MS} ms clock-skew allowance, so its age cannot be trusted.`
            : quoteFresh
            ? `Stock quote ${quoteAgeMs} ms old, inside the ${f.maxQuoteAgeMs} ms allowance${rawQuoteAgeMs != null && rawQuoteAgeMs < 0 ? ` (stamped ${-rawQuoteAgeMs} ms ahead of this server's clock: clock skew)` : ''}.`
            : `Stock quote ${quoteAgeMs} ms old, past the ${f.maxQuoteAgeMs} ms allowance.`,
  );

  push('quote-freshness', f.feedFresh, f.feedDetail);

  let atZone = false;
  let atZoneDetail = 'No zone or no price to compare.';
  if (f.zone && f.quote && f.quote.ltp > 0) {
    const height = f.zone.top - f.zone.bottom;
    const p = f.quote.ltp;
    if (!(height > 0)) {
      atZoneDetail = 'The zone has no height.';
    } else if (f.side === 'bull') {
      const ceiling = f.zone.top + height * ZONE_MAX_RUN_HEIGHTS;
      atZone = p > f.zone.bottom && p <= ceiling;
      atZoneDetail = atZone
        ? `Price is above the zone's bottom and within ${ZONE_MAX_RUN_HEIGHTS} zone height of its top.`
        : p <= f.zone.bottom
          ? 'Price is at or below the demand zone\'s bottom: the zone is failing.'
          : 'Price has already run more than one zone height above the zone: the retest is over.';
    } else {
      const floor = f.zone.bottom - height * ZONE_MAX_RUN_HEIGHTS;
      atZone = p < f.zone.top && p >= floor;
      atZoneDetail = atZone
        ? `Price is below the zone's top and within ${ZONE_MAX_RUN_HEIGHTS} zone height of its bottom.`
        : p >= f.zone.top
          ? 'Price is at or above the supply zone\'s top: the zone is failing.'
          : 'Price has already run more than one zone height below the zone: the retest is over.';
    }
  }
  push('price-at-zone', atZone, atZoneDetail);

  const failed = checks.find((c) => !c.passed);
  return { ok: !failed, checks, reason: failed?.detail ?? null, failedCheckId: failed?.id ?? null };
}

export interface ZoneRiskInput {
  side: ZoneSide;
  /** The price the entry is modelled to fill at. */
  entryPrice: number;
  zoneTop: number;
  zoneBottom: number;
  walletEquity: number;
  capitalAllocationPct: number;
  riskPerTradePct: number;
}

export interface ZoneRiskPlan {
  ok: boolean;
  reason: string | null;
  failedCheckId: string | null;
  walletEquity: number;
  allocationCeiling: number;
  riskBudget: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  stopDistance: number;
  targetDistance: number;
  buffer: number;
  quantity: number;
  allocatedCapital: number;
  riskAtStop: number;
  rewardAtTarget: number;
  rMultiple: number;
  bindingConstraint: 'risk-budget' | 'allocation-ceiling' | 'none';
  steps: { id: string; label: string; detail: string }[];
}

/**
 * Size a zone trade from the zone itself.
 *
 * The stop is a STRUCTURAL level (beyond the zone), not a percentage, so the
 * position size is what adapts: risk budget / stop distance, floored to whole
 * shares, then capped so the notional fits the capital allocation.
 */
export function planZoneRisk(input: ZoneRiskInput): ZoneRiskPlan {
  const steps: ZoneRiskPlan['steps'] = [];
  const step = (id: string, label: string, detail: string) => steps.push({ id, label, detail });
  const { side, entryPrice, zoneTop, zoneBottom, walletEquity, capitalAllocationPct, riskPerTradePct } = input;

  const allocationCeiling = round2(walletEquity * (capitalAllocationPct / 100));
  const riskBudget = round2(walletEquity * (riskPerTradePct / 100));
  const height = zoneTop - zoneBottom;
  const buffer = round2(Math.max(0.05, height * ZONE_STOP_BUFFER_FRACTION, entryPrice * ZONE_STOP_MIN_BUFFER_FRACTION));
  const stopPrice = round2(side === 'bull' ? zoneBottom - buffer : zoneTop + buffer);
  const stopDistance = round2(side === 'bull' ? entryPrice - stopPrice : stopPrice - entryPrice);
  const targetDistance = round2(stopDistance * ZONE_R_MULTIPLE);
  const targetPrice = round2(side === 'bull' ? entryPrice + targetDistance : entryPrice - targetDistance);

  const base = {
    walletEquity, allocationCeiling, riskBudget, entryPrice, stopPrice, targetPrice, stopDistance,
    targetDistance, buffer, rMultiple: ZONE_R_MULTIPLE, steps,
  };
  const fail = (failedCheckId: string, reason: string): ZoneRiskPlan => ({
    ...base, ok: false, reason, failedCheckId, quantity: 0, allocatedCapital: 0, riskAtStop: 0, rewardAtTarget: 0,
    bindingConstraint: 'none',
  });

  if (!(walletEquity > 0)) return fail('risk-equity', 'Cannot size a position against non-positive equity.');
  if (!(entryPrice > 0)) return fail('risk-entry-price', 'Cannot size a position against a non-positive price.');
  if (!(height > 0)) return fail('risk-zone-height', 'The zone has no height, so there is no structural stop.');
  if (!(riskPerTradePct > 0) || !(capitalAllocationPct > 0)) {
    return fail('risk-percent', 'Risk per trade and capital allocation must be positive percentages.');
  }
  if (!(stopDistance > 0)) {
    return fail('stop-distance', `The entry ${entryPrice.toFixed(2)} is already beyond the stop ${stopPrice.toFixed(2)}.`);
  }
  if (side === 'bear' ? !(targetPrice > 0) : false) {
    return fail('target-price', 'The 3R target would be at or below zero.');
  }

  step(
    'stop',
    'Stop beyond the zone',
    `Zone ${zoneBottom.toFixed(2)}–${zoneTop.toFixed(2)}; stop ${buffer.toFixed(2)} beyond its ${side === 'bull' ? 'bottom' : 'top'} at ` +
      `${stopPrice.toFixed(2)}, ${stopDistance.toFixed(2)} from the ${entryPrice.toFixed(2)} entry.`,
  );

  const byRisk = Math.floor(riskBudget / stopDistance);
  const byAllocation = Math.floor(allocationCeiling / entryPrice);
  const quantity = Math.min(byRisk, byAllocation);
  step(
    'size',
    'Position size',
    `Risk budget ${riskBudget.toFixed(0)} (${riskPerTradePct}% of equity) over ${stopDistance.toFixed(2)} permits ${byRisk} shares; ` +
      `the allocation ceiling ${allocationCeiling.toFixed(0)} (${capitalAllocationPct}%) permits ${byAllocation}.`,
  );
  if (quantity < 1) {
    return fail(
      byAllocation < 1 ? 'allocation-ceiling' : 'risk-budget',
      byAllocation < 1
        ? `One share at ${entryPrice.toFixed(2)} does not fit the ${allocationCeiling.toFixed(0)} allocation.`
        : `The ${stopDistance.toFixed(2)} stop distance is wider than the ${riskBudget.toFixed(0)} risk budget allows for one share.`,
    );
  }

  const allocatedCapital = round2(entryPrice * quantity);
  const riskAtStop = round2(stopDistance * quantity);
  const rewardAtTarget = round2(targetDistance * quantity);
  step(
    'target',
    'Target',
    `Target ${targetPrice.toFixed(2)}, ${ZONE_R_MULTIPLE}× the stop distance. ${quantity} shares: risk ${riskAtStop.toFixed(0)}, reward ${rewardAtTarget.toFixed(0)}.`,
  );

  return {
    ...base,
    ok: true,
    reason: null,
    failedCheckId: null,
    quantity,
    allocatedCapital,
    riskAtStop,
    rewardAtTarget,
    bindingConstraint: byRisk <= byAllocation ? 'risk-budget' : 'allocation-ceiling',
  };
}

/** One trade per evidence record, at most: the record key is the decision's identity. */
export function zoneIdempotencyKey(profileId: string, recordKey: string): string {
  return `zone:${profileId}:${recordKey}`;
}

export interface ZonePolicyInput {
  enabled: boolean;
  environment: string;
  minuteOfDay: number;
  marketOpen: boolean;
  squareOffMinute: number;
  maxOpenPositions: number;
  maxOrdersPerDay: number;
  maxLossPerDay: number;
  openPositions: number;
  ordersToday: number;
  /** Realized P&L today on the whole ACCOUNT (every agent and the holder). */
  realizedPnlToday: number;
  drawdown: DrawdownRead;
  maxDrawdownPct: number | null;
  /** This profile's own open notional plus the proposed one. */
  exposure: ExposureRead;
  maxPortfolioExposurePct: number | null;
  /** Every agent's open notional on the account plus the proposed one. */
  accountExposure: ExposureRead;
  accountMaxExposurePct: number;
  /** Whether any agent already holds an open position on this stock on this account. */
  symbolOpenOnAccount: boolean;
  riskPlanOk: boolean;
  riskPlanReason: string | null;
  riskPlanCheckId: string | null;
  estimatedCost: number;
  availableCash: number;
}

/**
 * The account and profile limits for a zone entry.
 *
 * The same limits, under the same check ids, as the Sentinel loop's
 * `evaluatePolicy` (so the console's refusal breakdown groups them together),
 * minus the two that are option-specific (index direction, confidence floor:
 * the zone agent has no confidence model and is not gated on one), plus two
 * account-wide ones that see every agent on the account.
 */
export function evaluateZonePolicy(input: ZonePolicyInput): { allowed: boolean; checks: PolicyCheck[]; reason: string | null; failedCheckId: string | null } {
  const checks: PolicyCheck[] = [];
  const push = (id: string, passed: boolean, detail: string) => checks.push({ id, label: zoneCheckLabel(id), passed, detail });

  push('profile-enabled', input.enabled, input.enabled ? 'Profile is enabled for execution.' : 'Profile is disabled; no order may be produced.');
  const paper = input.environment === 'PAPER';
  push('environment-paper', paper, paper ? 'Executing against the paper engine.' : `Refused: environment is "${input.environment}", not PAPER.`);
  const sessionOk = input.marketOpen && input.minuteOfDay >= SESSION_OPEN_MINUTE;
  push('market-open', sessionOk, sessionOk ? 'The session is open.' : 'The market is closed; no entry is taken outside the session.');
  const beforeSquareOff = input.minuteOfDay < input.squareOffMinute;
  push(
    'before-square-off',
    beforeSquareOff,
    beforeSquareOff
      ? `${hm(input.minuteOfDay)} is before the ${hm(input.squareOffMinute)} square-off.`
      : `${hm(input.minuteOfDay)} is at or past the ${hm(input.squareOffMinute)} square-off; entries are closed for the day.`,
  );
  push('max-open-positions', input.openPositions < input.maxOpenPositions, `${input.openPositions} open against a ${input.maxOpenPositions} limit.`);
  push('max-orders-per-day', input.ordersToday < input.maxOrdersPerDay, `${input.ordersToday} placed today against a ${input.maxOrdersPerDay} limit.`);
  const lossOk = input.realizedPnlToday > -Math.abs(input.maxLossPerDay);
  push(
    'daily-loss-limit',
    lossOk,
    `Account realized ${input.realizedPnlToday.toFixed(0)} today against a -${Math.abs(input.maxLossPerDay).toFixed(0)} floor` +
      (lossOk ? '.' : '. Trading is stopped for the day.'),
  );
  push(
    'daily-drawdown',
    !breachesDrawdown(input.drawdown, input.maxDrawdownPct),
    input.maxDrawdownPct == null
      ? 'No drawdown limit is configured for this profile.'
      : `${input.drawdown.drawdown.toFixed(0)} given back from a ${input.drawdown.peak.toFixed(0)} peak against a ${input.maxDrawdownPct}% limit.`,
  );
  push(
    input.riskPlanCheckId ?? 'risk-plan',
    input.riskPlanOk,
    input.riskPlanOk ? 'A position was sized from the zone inside the risk budget and allocation.' : (input.riskPlanReason ?? 'No position could be sized.'),
  );
  push('affordable', input.estimatedCost <= input.availableCash, `Estimated ${input.estimatedCost.toFixed(0)} against ${input.availableCash.toFixed(0)} available.`);
  push(
    'portfolio-exposure',
    !breachesExposure(input.exposure, input.maxPortfolioExposurePct),
    input.maxPortfolioExposurePct == null
      ? 'No portfolio exposure limit is configured for this profile.'
      : `This agent: ${input.exposure.totalExposure.toFixed(0)} after this fill (${input.exposure.exposurePct?.toFixed(2) ?? 'unknown'}% of equity) against ${input.maxPortfolioExposurePct}%.`,
  );
  push(
    'account-exposure',
    !breachesExposure(input.accountExposure, input.accountMaxExposurePct),
    `All agents on the account: ${input.accountExposure.totalExposure.toFixed(0)} after this fill ` +
      `(${input.accountExposure.exposurePct?.toFixed(2) ?? 'unknown'}% of equity) against ${input.accountMaxExposurePct}%.`,
  );
  push(
    'symbol-already-open',
    !input.symbolOpenOnAccount,
    input.symbolOpenOnAccount ? 'An agent already holds an open position on this stock on this account.' : 'No agent holds this stock on this account.',
  );

  const failed = checks.find((c) => !c.passed);
  return { allowed: !failed, checks, reason: failed?.detail ?? null, failedCheckId: failed?.id ?? null };
}

function istHm(d: Date): string {
  const m = Math.floor((d.getTime() + 330 * 60_000) / 60_000) % (24 * 60);
  return hm(m);
}

function hm(minuteOfDay: number): string {
  return `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(minuteOfDay % 60).padStart(2, '0')}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Why there is nothing to act on. A scan that is late and a market without a retest look the
 * same from here, and on 30 December 2026 the agent said the second 1,806 times while the first was true.
 */
export const waitReason = (recordsInTime: number): string =>
  recordsInTime > 0
    ? 'No evidence record reached its first retest on the latest closed candle.'
    : `No evidence record rests on a candle of the last ${MAX_RECORD_CANDLE_AGE_MS / 60_000} minutes: the scan is late or read nothing.`;
