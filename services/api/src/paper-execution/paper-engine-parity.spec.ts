/**
 * Behavioural parity of the three paper engines (Task 6, before any
 * consolidation).
 *
 *   Path A     Sentinel index options   `paper-execution.service.ts`
 *   Zone agent NSE stocks, MIS          `zone-execution.service.ts`
 *   Path B     the autonomous brain     `autonomous/*`
 *
 * Each test feeds the SAME facts to each engine's own decision code and pins
 * down where they agree and, just as deliberately, where they differ. A
 * divergence written here is not a bug report: it is the current behaviour,
 * recorded so a consolidation cannot change it by accident. Changing one of
 * these on purpose means changing the test in the same PR, with the owner's
 * decision behind it.
 *
 * Pure: no database, no network, no clock.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRAILING, updateTrailingStop } from '@startova/strategy-core';
import { evaluatePolicy, type PolicyInput } from './execution-policy';
import { evaluateZonePolicy, planZoneRisk, ZONE_AGENT, type ZonePolicyInput } from './zone-execution';
import { decidePosition, type PositionFacts } from './position-decision';
import { computeTrail, planRisk } from './execution-risk';
import { sizeFromRisk } from '../autonomous/autonomous-sizing';
import { decideAutonomousExit, type AutonomousExitFacts } from '../autonomous/autonomous-exit-decision';
import { AUTONOMOUS_AGENT, NON_SCHEDULER_AGENTS, classifyAgentOwnership } from './execution-ownership';
import { AUTONOMOUS_AGENT as BRAIN_AGENT } from '../autonomous/autonomous-execution.service';
import { DEFAULT_ALLOWED_AGENTS } from './execution-account';

const SRC = resolve(__dirname, '..');
const source = (rel: string): string => readFileSync(resolve(SRC, rel), 'utf8');

// ─── 1. Entry checks ────────────────────────────────────────────────────────
//
// Path A and Path B share `evaluatePolicy`; the zone agent has its own copy,
// `evaluateZonePolicy`. The shared limits must refuse the same facts under the
// same check id, or the console's refusal breakdown splits one reason in two.

const sharedEntry = {
  enabled: true,
  environment: 'PAPER',
  minuteOfDay: 11 * 60,
  marketOpen: true,
  squareOffMinute: 15 * 60 + 10,
  maxOpenPositions: 2,
  maxOrdersPerDay: 5,
  maxLossPerDay: 25_000,
  openPositions: 0,
  ordersToday: 0,
  realizedPnlToday: 0,
  drawdown: { peak: 0, current: 0, drawdown: 0, drawdownPct: 0 },
  maxDrawdownPct: 30,
  exposure: { openExposure: 0, proposedExposure: 50_000, totalExposure: 50_000, exposurePct: 5 },
  maxPortfolioExposurePct: 50,
  riskPlanOk: true,
  riskPlanReason: null,
  riskPlanCheckId: null,
  estimatedCost: 50_000,
  availableCash: 500_000,
};

function pathAEntry(over: Partial<PolicyInput> = {}) {
  return evaluatePolicy({
    ...sharedEntry,
    minConfidence: 75,
    confidence: 80,
    quoteFresh: true,
    quoteFreshnessDetail: 'The feed is ticking.',
    indexDirection: 'bullish',
    optionSide: 'CE',
    calibrationAdjustment: 0,
    ...over,
  });
}

function zoneEntry(over: Partial<ZonePolicyInput> = {}) {
  return evaluateZonePolicy({
    ...sharedEntry,
    accountExposure: { ...sharedEntry.exposure },
    accountMaxExposurePct: 80,
    symbolOpenOnAccount: false,
    ...over,
  });
}

describe('entry checks: evaluatePolicy (Paths A and B) against evaluateZonePolicy (zone agent)', () => {
  it('both allow the same clean facts', () => {
    expect(pathAEntry().allowed).toBe(true);
    expect(zoneEntry().allowed).toBe(true);
  });

  const sharedRefusals: [string, Partial<PolicyInput & ZonePolicyInput>][] = [
    ['profile-enabled', { enabled: false }],
    ['environment-paper', { environment: 'LIVE' }],
    ['market-open', { marketOpen: false }],
    ['before-square-off', { minuteOfDay: 15 * 60 + 10 }],
    ['max-open-positions', { openPositions: 2 }],
    ['max-orders-per-day', { ordersToday: 5 }],
    ['daily-loss-limit', { realizedPnlToday: -25_000 }],
    ['daily-drawdown', { drawdown: { peak: 50_000, current: 30_000, drawdown: 20_000, drawdownPct: 30 } }],
    ['risk-plan', { riskPlanOk: false, riskPlanReason: 'No position could be sized.' }],
    ['affordable', { estimatedCost: 600_000 }],
    ['portfolio-exposure', { exposure: { openExposure: 460_000, proposedExposure: 50_000, totalExposure: 510_000, exposurePct: 51 } }],
  ];

  it.each(sharedRefusals)('both refuse under the same id: %s', (id, over) => {
    const a = pathAEntry(over);
    const z = zoneEntry(over);
    expect(a.allowed).toBe(false);
    expect(z.allowed).toBe(false);
    expect(a.failedCheckId).toBe(id);
    expect(z.failedCheckId).toBe(id);
  });

  it('agree on the limit boundaries: AT the limit refuses, one under passes', () => {
    expect(pathAEntry({ openPositions: 1 }).allowed).toBe(true);
    expect(zoneEntry({ openPositions: 1 }).allowed).toBe(true);
    expect(pathAEntry({ realizedPnlToday: -24_999 }).allowed).toBe(true);
    expect(zoneEntry({ realizedPnlToday: -24_999 }).allowed).toBe(true);
    expect(pathAEntry({ minuteOfDay: 15 * 60 + 9 }).allowed).toBe(true);
    expect(zoneEntry({ minuteOfDay: 15 * 60 + 9 }).allowed).toBe(true);
  });

  it('DIVERGES on which checks exist: options-only checks in A/B, account-wide checks in the zone agent', () => {
    const aIds = new Set(pathAEntry().checks.map((c) => c.id));
    const zIds = new Set(zoneEntry().checks.map((c) => c.id));
    expect([...aIds].filter((id) => !zIds.has(id)).sort()).toEqual(['confidence-floor', 'index-direction', 'quote-freshness']);
    expect([...zIds].filter((id) => !aIds.has(id)).sort()).toEqual(['account-exposure', 'symbol-already-open']);
  });

  it('DIVERGES before 09:15: A/B trust the quote\'s market-open flag, the zone agent also needs the session clock', () => {
    const preOpen = { minuteOfDay: 9 * 60 + 10, marketOpen: true };
    expect(pathAEntry(preOpen).allowed).toBe(true);
    const z = zoneEntry(preOpen);
    expect(z.allowed).toBe(false);
    expect(z.failedCheckId).toBe('market-open');
  });

  it('DIVERGES on a stale feed: only A/B carry quote-freshness (the zone agent checks freshness before the gate)', () => {
    const a = pathAEntry({ quoteFresh: false, quoteFreshnessDetail: 'The feed stopped ticking.' });
    expect(a.failedCheckId).toBe('quote-freshness');
    expect(zoneEntry().checks.some((c) => c.id === 'quote-freshness')).toBe(false);
  });
});

// ─── 2. Exit decisions ──────────────────────────────────────────────────────
//
// Path A and the zone agent decide with `decidePosition`; Path B with
// `decideAutonomousExit`. Same position (entry 100, stop 90, target 130),
// same tick. NSE closes at 15:30 (minute 930); Path A's square-off is the
// profile's 15:10 (910) and Path B's is 20 minutes before the close, also
// 15:10, so the two clocks agree by configuration, not by construction.

const NSE_CLOSE = 15 * 60 + 30;
const SQUARE_OFF = 15 * 60 + 10;

interface Tick {
  price: number | null;
  minute?: number;
  /** The quote's own market-open flag. */
  marketOpen?: boolean;
  direction?: 'long' | 'short';
  stop?: number;
  target?: number;
  /** Path A: best price so far, and the trail already booked. */
  highWater?: number;
  trailPrice?: number | null;
  trailSteps?: number;
  /** Path B: the stop in force and whether the trail has moved it. */
  currentStop?: number;
  trailActivated?: boolean;
}

function decideBoth(t: Tick) {
  const minute = t.minute ?? 11 * 60;
  const direction = t.direction ?? 'long';
  const stop = t.stop ?? (direction === 'long' ? 90 : 110);
  const target = t.target ?? (direction === 'long' ? 130 : 70);
  const marketOpen = t.marketOpen ?? true;
  const a: PositionFacts = {
    entryPrice: 100,
    stopPrice: stop,
    targetPrice: target,
    quantity: 75,
    trailStepPoints: 10,
    trailPrice: t.trailPrice ?? null,
    trailSteps: t.trailSteps ?? 0,
    highWaterPrice: t.highWater ?? 100,
    lastPrice: t.price,
    feedFresh: true,
    marketOpen,
    minuteOfDay: minute,
    squareOffMinute: SQUARE_OFF,
    firedExitRules: [],
    direction,
  };
  const b: AutonomousExitFacts = {
    direction,
    ltp: t.price,
    currentStop: t.currentStop ?? stop,
    target,
    trailActivated: t.trailActivated ?? false,
    venueOpen: minute >= 9 * 60 + 15 && minute < NSE_CLOSE,
    minutesToClose: minute < NSE_CLOSE ? NSE_CLOSE - minute : null,
    marketOpen,
  };
  const pa = decidePosition(a);
  const pb = decideAutonomousExit(b);
  return {
    a: pa.kind === 'exit' ? pa.reason : pa.kind,
    b: pb.kind === 'exit' ? pb.reason : pb.kind === 'hold' ? `hold:${pb.why}` : pb.kind,
  };
}

describe('exit decisions: decidePosition (Path A, zone) against decideAutonomousExit (Path B)', () => {
  it('agree mid-session: stop, target, and no exit between them', () => {
    expect(decideBoth({ price: 89 })).toEqual({ a: 'STOP', b: 'STOP' });
    expect(decideBoth({ price: 90 })).toEqual({ a: 'STOP', b: 'STOP' });
    expect(decideBoth({ price: 131 })).toEqual({ a: 'TARGET', b: 'TARGET' });
    expect(decideBoth({ price: 130 })).toEqual({ a: 'TARGET', b: 'TARGET' });
    // Path A says hold; Path B says "no exit, go on to ratchet". Same outcome.
    expect(decideBoth({ price: 110 })).toEqual({ a: 'hold', b: 'manage' });
  });

  it('agree on a short, mirrored', () => {
    expect(decideBoth({ direction: 'short', price: 111 })).toEqual({ a: 'STOP', b: 'STOP' });
    expect(decideBoth({ direction: 'short', price: 69 })).toEqual({ a: 'TARGET', b: 'TARGET' });
    expect(decideBoth({ direction: 'short', price: 95 })).toEqual({ a: 'hold', b: 'manage' });
  });

  it('agree on the 15:10 square-off minute', () => {
    expect(decideBoth({ price: 110, minute: SQUARE_OFF })).toEqual({ a: 'SQUARE_OFF', b: 'SQUARE_OFF' });
    expect(decideBoth({ price: 110, minute: SQUARE_OFF - 1 })).toEqual({ a: 'hold', b: 'manage' });
  });

  it('agree on a trail exit when the trail sits at the same level', () => {
    // Path A: a 125 high with 10-point steps books 2 steps, trail at 110.
    // Path B: the stop already moved to 110 by its own ratchet.
    expect(
      decideBoth({ price: 109, highWater: 125, trailPrice: 110, trailSteps: 2, currentStop: 110, trailActivated: true }),
    ).toEqual({ a: 'TRAIL', b: 'TRAIL' });
  });

  it('DIVERGE on a missing price: Path A exits as EMERGENCY, Path B holds', () => {
    expect(decideBoth({ price: null })).toEqual({ a: 'EMERGENCY', b: 'hold:absent-price' });
    expect(decideBoth({ price: 0 })).toEqual({ a: 'EMERGENCY', b: 'hold:absent-price' });
  });

  it('DIVERGE when the quote says the market is not open mid-session: A exits as EMERGENCY, B holds', () => {
    expect(decideBoth({ price: 110, marketOpen: false })).toEqual({ a: 'EMERGENCY', b: 'hold:market-not-open' });
  });

  it('DIVERGE on precedence inside the square-off window: A books the price level, B squares off first', () => {
    expect(decideBoth({ price: 131, minute: SQUARE_OFF + 2 })).toEqual({ a: 'TARGET', b: 'SQUARE_OFF' });
    expect(decideBoth({ price: 89, minute: SQUARE_OFF + 2 })).toEqual({ a: 'STOP', b: 'SQUARE_OFF' });
  });

  it('DIVERGE after the close: A exits as EMERGENCY, B squares off', () => {
    expect(decideBoth({ price: 110, minute: NSE_CLOSE + 5, marketOpen: false })).toEqual({ a: 'EMERGENCY', b: 'SQUARE_OFF' });
  });

  it('DIVERGE on what each engine can see: only Path A has a feed-freshness fact', () => {
    const a = decidePosition({
      entryPrice: 100, stopPrice: 90, targetPrice: 130, quantity: 75, trailStepPoints: 10,
      trailPrice: null, trailSteps: 0, highWaterPrice: 100, lastPrice: 110, feedFresh: false,
      marketOpen: true, minuteOfDay: 11 * 60, squareOffMinute: SQUARE_OFF, firedExitRules: [],
    });
    expect(a.kind === 'exit' && a.reason).toBe('EMERGENCY');
    // Path B's facts have no such field (the typecheck enforces it); the brain
    // checks freshness at entry only, so the same tick is managed as normal.
    const b = decideAutonomousExit({
      direction: 'long', ltp: 110, currentStop: 90, target: 130, trailActivated: false,
      venueOpen: true, minutesToClose: 240, marketOpen: true,
      // @ts-expect-error Path B's exit decision has no feed-freshness input.
      feedFresh: false,
    });
    expect(b.kind).toBe('manage');
  });
});

// ─── 3. Trailing stops ──────────────────────────────────────────────────────
//
// Path A: `computeTrail`, whole steps of `trailStepPoints` from entry, the
// first step to breakeven. Path B: strategy-core `updateTrailingStop`, R-based,
// active from 1R, locking 0.5R behind each whole 1R step. Compared at entry
// 100, initial stop 90 (1R = 10 points) with Path A's step set to 1R.

describe('trailing: computeTrail (Path A, zone) against updateTrailingStop (Path B)', () => {
  const a = (high: number) => computeTrail({ entryPrice: 100, highWaterPrice: high, stepPoints: 10 }).trailPrice;
  const b = (high: number, currentStop = 90) =>
    updateTrailingStop({ direction: 'long', entry: 100, initialRisk: 10, currentStop, highWaterPrice: high, config: DEFAULT_TRAILING });

  it('uses the defaults the audit recorded', () => {
    expect(DEFAULT_TRAILING).toEqual({ initialRRMin: 3, activationR: 1, lockR: 0.5, stepR: 1 });
  });

  it('agree that nothing trails before one full step (1R)', () => {
    expect(a(105)).toBeNull();
    expect(b(105).moved).toBe(false);
    expect(a(109.99)).toBeNull();
    expect(b(109.99).moved).toBe(false);
  });

  it('agree that both are quantised to whole steps', () => {
    expect(a(119.99)).toBe(a(110));
    expect(b(119.99).stop).toBe(b(110).stop);
  });

  it('DIVERGE on where the trail sits: A trails one step behind (breakeven first), B locks half a step more', () => {
    const rows = [110, 120, 125, 130].map((high) => ({ high, a: a(high), b: b(high).stop }));
    expect(rows).toEqual([
      { high: 110, a: 100, b: 105 },
      { high: 120, a: 110, b: 115 },
      { high: 125, a: 110, b: 115 },
      { high: 130, a: 120, b: 125 },
    ]);
  });

  it('AGREE exactly once B is configured as A: activation = step = lock = trailStepPoints / initial risk', () => {
    // A's rule is a special case of strategy-core's: trail = entry + (steps − 1) × step
    // is the R ratchet with lockR equal to stepR. Consolidating the trail need
    // not change behaviour; changing the defaults is a separate decision.
    for (const step of [5, 10, 7.5]) {
      const stepR = step / 10;
      const config = { initialRRMin: 3, activationR: stepR, stepR, lockR: stepR };
      for (const high of [104, 105, 109.99, 110, 117.5, 123, 131, 160]) {
        const fromA = computeTrail({ entryPrice: 100, highWaterPrice: high, stepPoints: step }).trailPrice;
        const fromB = updateTrailingStop({ direction: 'long', entry: 100, initialRisk: 10, currentStop: 90, highWaterPrice: high, config });
        // Before A's first step, B holds the initial stop (90): no trail in either.
        if (fromA == null || fromA <= 90) expect(fromB.moved).toBe(false);
        else expect(fromB.stop).toBe(fromA);
      }
    }
  });

  it('agree a trail never loosens: A reads the high-water mark, B refuses a backward move', () => {
    const held = b(120, 125);
    expect(held.moved).toBe(false);
    expect(held.stop).toBe(125);
    // decidePosition ratchets from max(highWater, price), so a retrace keeps the 120 trail.
    const retrace = decidePosition({
      entryPrice: 100, stopPrice: 90, targetPrice: 140, quantity: 75, trailStepPoints: 10,
      trailPrice: 120, trailSteps: 3, highWaterPrice: 130, lastPrice: 122, feedFresh: true,
      marketOpen: true, minuteOfDay: 11 * 60, squareOffMinute: SQUARE_OFF, firedExitRules: [],
    });
    expect(retrace.kind).toBe('hold');
    expect(retrace.trail).toBeNull();
  });
});

// ─── 4. Sizing ──────────────────────────────────────────────────────────────
//
// Three models. `planRisk` (Path A) picks the STOP from the risk budget, a
// long option sized at a 10% floor stop and capped at 35% of premium.
// `sizeFromRisk` (Path B) is GIVEN the stop by the scanner's plan.
// `planZoneRisk` (zone) places the stop beyond the zone and sizes in shares.

const account = { walletEquity: 1_000_000, riskPerTradePct: 1, capitalAllocationPct: 20 };
const RISK_BUDGET = 10_000;

describe('sizing: planRisk (A) against sizeFromRisk (B) against planZoneRisk (zone)', () => {
  it.each([10, 20])('agree on quantity when B is given the stop A chose (max %i lots)', (maxLots) => {
    const plan = planRisk({ ...account, entryPrice: 100, lotSize: 75, maxLots, rewardPerTradePct: 3 });
    expect(plan.ok).toBe(true);
    const sized = sizeFromRisk({ ...account, entryPrice: 100, stopPrice: plan.stopPrice, lotSize: 75, maxLots });
    expect(sized.ok).toBe(true);
    if (sized.ok) expect(sized.quantity).toBe(plan.quantity);
  });

  it('agree that risk at the stop never exceeds the risk budget', () => {
    for (const entryPrice of [37.5, 100, 212.4]) {
      const plan = planRisk({ ...account, entryPrice, lotSize: 75, maxLots: 50, rewardPerTradePct: 3 });
      expect(plan.ok).toBe(true);
      expect(plan.riskAtStop).toBeLessThanOrEqual(RISK_BUDGET);

      const sized = sizeFromRisk({ ...account, entryPrice, stopPrice: entryPrice * 0.8, lotSize: 75, maxLots: 50 });
      expect(sized.ok).toBe(true);
      if (sized.ok) expect(sized.stopDistance * sized.quantity).toBeLessThanOrEqual(RISK_BUDGET);

      const zone = planZoneRisk({ ...account, side: 'bull', entryPrice, zoneTop: entryPrice * 0.99, zoneBottom: entryPrice * 0.96 });
      expect(zone.ok).toBe(true);
      expect(zone.riskAtStop).toBeLessThanOrEqual(RISK_BUDGET);
    }
  });

  it('agree to refuse rather than round up to one unit', () => {
    const small = { walletEquity: 10_000, riskPerTradePct: 1, capitalAllocationPct: 20 };
    const plan = planRisk({ ...small, entryPrice: 100, lotSize: 75, maxLots: 10, rewardPerTradePct: 3 });
    expect(plan.ok).toBe(false);
    expect(plan.quantity).toBe(0);
    const sized = sizeFromRisk({ ...small, entryPrice: 100, stopPrice: 90, lotSize: 75, maxLots: 10 });
    expect(sized.ok).toBe(false);
    const zone = planZoneRisk({ walletEquity: 1_000, riskPerTradePct: 1, capitalAllocationPct: 20, side: 'bull', entryPrice: 100, zoneTop: 90, zoneBottom: 80 });
    expect(zone.ok).toBe(false);
    expect(zone.failedCheckId).toBe('risk-budget');
  });

  it('DIVERGE on the reward multiple: A follows reward/risk, the zone agent is fixed at 3R, B takes the plan\'s', () => {
    const plan = planRisk({ ...account, entryPrice: 100, lotSize: 75, maxLots: 10, rewardPerTradePct: 2 });
    expect(plan.rMultiple).toBe(2);
    const zone = planZoneRisk({ ...account, side: 'bull', entryPrice: 100, zoneTop: 99, zoneBottom: 96 });
    expect(zone.rMultiple).toBe(3);
    // sizeFromRisk has no target at all: Path B's target comes from the scanner.
    const sized = sizeFromRisk({ ...account, entryPrice: 100, stopPrice: 90, lotSize: 75, maxLots: 10 });
    expect(sized).not.toHaveProperty('targetPrice');
  });

  it('DIVERGE on units: A and B size in whole lots, the zone agent in whole shares', () => {
    const plan = planRisk({ ...account, entryPrice: 100, lotSize: 75, maxLots: 10, rewardPerTradePct: 3 });
    expect(plan.quantity % 75).toBe(0);
    const sized = sizeFromRisk({ ...account, entryPrice: 100, stopPrice: 90, lotSize: 75, maxLots: 10 });
    if (sized.ok) expect(sized.quantity % 75).toBe(0);
    const zone = planZoneRisk({ ...account, side: 'bull', entryPrice: 101.3, zoneTop: 99, zoneBottom: 96 });
    expect(Number.isInteger(zone.quantity)).toBe(true);
    expect(zone.quantity % 75).not.toBe(0);
  });
});

// ─── 5. One simulated order path ────────────────────────────────────────────
//
// Every engine and both position managers model the fill with the shared
// `modelPaperFill` (entries) and place through the simulated `OrderService`.
// No engine has its own route to a broker.

describe('structure: one fill model, one simulated OMS', () => {
  const ORDER_SERVICE_IMPORT = /import\s*\{[^}]*\bOrderService\b[^}]*\}\s*from\s*'\.\.\/sim\/order\.service'/;

  const entries = [
    'paper-execution/paper-execution.service.ts',
    'paper-execution/zone-execution.service.ts',
    'paper-execution/institutional-execution.service.ts',
    'autonomous/autonomous-execution.service.ts',
  ];
  const managers = ['paper-execution/position-manager.service.ts', 'autonomous/autonomous-position-manager.service.ts'];

  it.each(entries)('%s models its fill with modelPaperFill', (file) => {
    expect(source(file)).toMatch(/\bmodelPaperFill\(/);
  });

  it.each([...entries, ...managers])('%s places orders only through the simulated OrderService', (file) => {
    const text = source(file);
    expect(text).toMatch(ORDER_SERVICE_IMPORT);
    expect(text).toMatch(/this\.orders\.placeOrder\(/);
    expect(text).not.toMatch(/api\.dhan\.co|dhanhq|\/v2\/orders/i);
  });
});

// ─── 6. Ownership ───────────────────────────────────────────────────────────
//
// No profile may be run by two executors: two engines on one profile would
// enter and exit the same position twice.

describe('ownership: each profile has exactly one executor', () => {
  it('Path B uses one identity everywhere', () => {
    expect(BRAIN_AGENT).toBe(AUTONOMOUS_AGENT);
    // The brain's exit looks its profile up by a literal agent string.
    const literals = [...source('autonomous/autonomous-position-manager.service.ts').matchAll(/agent:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(literals.length).toBeGreaterThan(0);
    for (const l of literals) expect(l).toBe(AUTONOMOUS_AGENT);
  });

  it('the claimed identities are distinct and none is a Path A agent', () => {
    expect(new Set(NON_SCHEDULER_AGENTS).size).toBe(NON_SCHEDULER_AGENTS.length);
    expect(NON_SCHEDULER_AGENTS).toEqual(expect.arrayContaining([AUTONOMOUS_AGENT, ZONE_AGENT]));
    for (const agent of DEFAULT_ALLOWED_AGENTS) expect(NON_SCHEDULER_AGENTS).not.toContain(agent);
  });

  it('the Path A scheduler serves its own agents and skips the others', () => {
    for (const agent of DEFAULT_ALLOWED_AGENTS) {
      expect(classifyAgentOwnership(agent)).toEqual({ schedulerServes: true, claimedBy: null, orphanedByCasing: false });
    }
    expect(classifyAgentOwnership(AUTONOMOUS_AGENT).claimedBy).toBe(AUTONOMOUS_AGENT);
    expect(classifyAgentOwnership(ZONE_AGENT).claimedBy).toBe(ZONE_AGENT);
    expect(classifyAgentOwnership(AUTONOMOUS_AGENT).schedulerServes).toBe(false);
    expect(classifyAgentOwnership(ZONE_AGENT).schedulerServes).toBe(false);
  });
});
