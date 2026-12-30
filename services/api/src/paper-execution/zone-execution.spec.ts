import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decidePosition, type PositionFacts } from './position-decision';
import { computeExcursions } from './post-trade-analysis';
import {
  MAX_RECORD_CANDLE_AGE_MS,
  MAX_QUOTE_CLOCK_SKEW_MS,
  ZONE_AGENT,
  assessZoneEntry,
  evaluateZonePolicy,
  planZoneRisk,
  zoneIdempotencyKey,
  type ZoneEntryFacts,
  type ZonePolicyInput,
  waitReason,
} from './zone-execution';
import { squareOffSweepEnabled, zoneEntriesAllowed, zonePaperExecutionEnabled } from './zone-execution.service';

/**
 * M4-B, the zone agent. Pure rules only; the executor's wiring is exercised
 * by the journey on a real stack. All prices here are TEST DATA.
 */

const NOW = new Date('2026-12-21T05:00:30Z'); // 10:30:30 IST
const passing = ['latest_bos', 'zone_fresh', 'zone_unbroken', 'board_rank', 'vwap_side'].map((key) => ({ key, result: 'pass', detail: key }));

function facts(over: Partial<ZoneEntryFacts> = {}): ZoneEntryFacts {
  return {
    now: NOW,
    side: 'bull',
    entry: { seq: 2, state: 'retest_in_progress', candleAt: new Date(NOW.getTime() - 6 * 60_000), checks: passing },
    newest: { seq: 2, state: 'retest_in_progress' },
    earlierRetest: false,
    zone: { kind: 'demand', top: 102, bottom: 100, status: 'touched', brokenAt: null },
    quote: { ltp: 101.5, bid: 101.45, ask: 101.55, updatedAt: new Date(NOW.getTime() - 2_000), marketOpen: true },
    maxQuoteAgeMs: 15_000,
    feedFresh: true,
    feedDetail: 'Newest index tick 1000 ms ago.',
    ...over,
  };
}

describe('assessZoneEntry: every entry is revalidated against live data', () => {
  it('passes a current first retest with fresh data and the price at the zone', () => {
    const a = assessZoneEntry(facts());
    expect(a.ok).toBe(true);
    expect(a.failedCheckId).toBeNull();
  });

  it('refuses when the record has moved on (a newer entry exists)', () => {
    const a = assessZoneEntry(facts({ newest: { seq: 3, state: 'invalidated' } }));
    expect(a.failedCheckId).toBe('record-current');
  });

  it('refuses a second retest', () => {
    expect(assessZoneEntry(facts({ earlierRetest: true })).failedCheckId).toBe('record-first-retest');
  });

  it('refuses an entry read from an older candle than the latest closed one', () => {
    const old = new Date(NOW.getTime() - MAX_RECORD_CANDLE_AGE_MS - 60_000);
    const a = assessZoneEntry(facts({ entry: { seq: 2, state: 'retest_in_progress', candleAt: old, checks: passing } }));
    expect(a.failedCheckId).toBe('record-candle-fresh');
  });

  it.each(['latest_bos', 'zone_fresh', 'zone_unbroken'])('refuses when the %s check did not pass', (key) => {
    const checks = passing.map((c) => (c.key === key ? { ...c, result: 'fail' } : c));
    const a = assessZoneEntry(facts({ entry: { seq: 2, state: 'retest_in_progress', candleAt: new Date(NOW.getTime() - 6 * 60_000), checks } }));
    expect(a.failedCheckId).toBe(`record-check-${key}`);
  });

  it('trades a stock that is not on its strength board (board rank is evidence only)', () => {
    const checks = passing.map((c) => (c.key === 'board_rank' ? { ...c, result: 'fail', detail: 'Not on the Bullish Strength board (top 25)' } : c));
    const a = assessZoneEntry(facts({ entry: { seq: 2, state: 'retest_in_progress', candleAt: new Date(NOW.getTime() - 6 * 60_000), checks } }));
    expect(a.ok).toBe(true);
    expect(a.checks.some((c) => c.id === 'record-check-board_rank')).toBe(false);
  });

  it('does not gate on the evidence-only checks (VWAP side failing still passes)', () => {
    const checks = passing.map((c) => (c.key === 'vwap_side' ? { ...c, result: 'fail' } : c));
    expect(assessZoneEntry(facts({ entry: { seq: 2, state: 'retest_in_progress', candleAt: new Date(NOW.getTime() - 6 * 60_000), checks } })).ok).toBe(true);
  });

  it('refuses a broken zone, or a zone of the wrong kind for the side', () => {
    expect(assessZoneEntry(facts({ zone: { kind: 'demand', top: 102, bottom: 100, status: 'broken', brokenAt: NOW } })).failedCheckId).toBe('zone-intact');
    expect(assessZoneEntry(facts({ side: 'bear' })).failedCheckId).toBe('zone-intact');
  });

  it('never acts on stale or missing market data', () => {
    expect(assessZoneEntry(facts({ quote: null })).failedCheckId).toBe('stock-quote-fresh');
    const stale = { ltp: 101.5, bid: 101.45, ask: 101.55, updatedAt: new Date(NOW.getTime() - 60_000), marketOpen: true };
    expect(assessZoneEntry(facts({ quote: stale })).failedCheckId).toBe('stock-quote-fresh');
    const undated = { ltp: 101.5, bid: 101.45, ask: 101.55, updatedAt: null, marketOpen: true };
    expect(assessZoneEntry(facts({ quote: undated })).failedCheckId).toBe('stock-quote-fresh');
    expect(assessZoneEntry(facts({ feedFresh: false })).failedCheckId).toBe('quote-freshness');
  });

  it('treats a quote stamped slightly ahead of this clock as current (clock skew), not stale', () => {
    // 2026-12-22: a quote 816 ms ahead read as "-816 ms old" and was refused.
    const ahead = { ltp: 101.5, bid: 101.45, ask: 101.55, updatedAt: new Date(NOW.getTime() + 816), marketOpen: true };
    const a = assessZoneEntry(facts({ quote: ahead }));
    expect(a.ok).toBe(true);
    const check = a.checks.find((c) => c.id === 'stock-quote-fresh')!;
    expect(check.passed).toBe(true);
    expect(check.detail).toMatch(/0 ms old/);
    expect(check.detail).toMatch(/clock skew/);
  });

  it('still refuses a quote stamped far ahead of this clock: its age cannot be trusted', () => {
    const farAhead = { ltp: 101.5, bid: 101.45, ask: 101.55, updatedAt: new Date(NOW.getTime() + MAX_QUOTE_CLOCK_SKEW_MS + 1), marketOpen: true };
    const a = assessZoneEntry(facts({ quote: farAhead }));
    expect(a.failedCheckId).toBe('stock-quote-fresh');
    expect(a.reason).toMatch(/clock-skew allowance/);
  });

  it('refuses when the price has gone through the zone or run away from it', () => {
    const at = (ltp: number) => ({ ltp, bid: ltp, ask: ltp, updatedAt: new Date(NOW.getTime() - 1_000), marketOpen: true });
    expect(assessZoneEntry(facts({ quote: at(100) })).failedCheckId).toBe('price-at-zone'); // at the bottom
    expect(assessZoneEntry(facts({ quote: at(104.5) })).failedCheckId).toBe('price-at-zone'); // > top + 1 height
    expect(assessZoneEntry(facts({ quote: at(103.9) })).ok).toBe(true);
  });

  it('mirrors the price rule for a supply zone on the bearish side', () => {
    const bear = facts({ side: 'bear', zone: { kind: 'supply', top: 200, bottom: 198, status: 'touched', brokenAt: null } });
    const at = (ltp: number) => ({ ...bear, quote: { ltp, bid: ltp, ask: ltp, updatedAt: new Date(NOW.getTime() - 1_000), marketOpen: true } });
    expect(assessZoneEntry(at(199)).ok).toBe(true);
    expect(assessZoneEntry(at(200)).failedCheckId).toBe('price-at-zone');
    expect(assessZoneEntry(at(195.5)).failedCheckId).toBe('price-at-zone');
  });
});

describe('planZoneRisk: levels from the zone, size from the risk budget', () => {
  it('puts a long stop beyond the zone bottom and the target at 3R', () => {
    const p = planZoneRisk({ side: 'bull', entryPrice: 101.5, zoneTop: 102, zoneBottom: 100, walletEquity: 1_000_000, capitalAllocationPct: 20, riskPerTradePct: 0.5 });
    expect(p.ok).toBe(true);
    expect(p.buffer).toBe(0.2); // 10% of the 2-point zone
    expect(p.stopPrice).toBe(99.8);
    expect(p.stopDistance).toBe(1.7);
    expect(p.targetPrice).toBe(106.6); // 101.5 + 3 × 1.7
    // risk budget 5,000 / 1.7 = 2,941 shares; allocation 200,000 / 101.5 = 1,970
    expect(p.quantity).toBe(1970);
    expect(p.bindingConstraint).toBe('allocation-ceiling');
    expect(p.riskAtStop).toBeLessThanOrEqual(5_000);
    expect(p.allocatedCapital).toBeLessThanOrEqual(200_000);
  });

  it('puts a short stop beyond the zone top and the target below', () => {
    const p = planZoneRisk({ side: 'bear', entryPrice: 199, zoneTop: 200, zoneBottom: 198, walletEquity: 1_000_000, capitalAllocationPct: 20, riskPerTradePct: 0.5 });
    expect(p.ok).toBe(true);
    expect(p.stopPrice).toBe(200.2);
    expect(p.stopDistance).toBe(1.2);
    expect(p.targetPrice).toBe(195.4);
  });

  it('refuses when the entry is already beyond the stop', () => {
    const p = planZoneRisk({ side: 'bull', entryPrice: 99, zoneTop: 102, zoneBottom: 100, walletEquity: 1_000_000, capitalAllocationPct: 20, riskPerTradePct: 0.5 });
    expect(p.ok).toBe(false);
    expect(p.failedCheckId).toBe('stop-distance');
  });

  it('refuses a zone with no height and a size under one share', () => {
    expect(planZoneRisk({ side: 'bull', entryPrice: 101, zoneTop: 100, zoneBottom: 100, walletEquity: 1_000_000, capitalAllocationPct: 20, riskPerTradePct: 0.5 }).failedCheckId).toBe('risk-zone-height');
    expect(planZoneRisk({ side: 'bull', entryPrice: 50_000, zoneTop: 50_100, zoneBottom: 49_000, walletEquity: 100_000, capitalAllocationPct: 20, riskPerTradePct: 0.5 }).ok).toBe(false);
  });
});

describe('evaluateZonePolicy: account-level limits across every agent', () => {
  const ok: ZonePolicyInput = {
    enabled: true, environment: 'PAPER', minuteOfDay: 630, marketOpen: true, squareOffMinute: 910,
    maxOpenPositions: 3, maxOrdersPerDay: 6, maxLossPerDay: 25_000, openPositions: 0, ordersToday: 0, realizedPnlToday: 0,
    drawdown: { peak: 0, current: 0, drawdown: 0, drawdownPct: 0 }, maxDrawdownPct: 3,
    exposure: { openExposure: 0, proposedExposure: 100_000, totalExposure: 100_000, exposurePct: 10 }, maxPortfolioExposurePct: 60,
    accountExposure: { openExposure: 0, proposedExposure: 100_000, totalExposure: 100_000, exposurePct: 10 }, accountMaxExposurePct: 100,
    symbolOpenOnAccount: false, riskPlanOk: true, riskPlanReason: null, riskPlanCheckId: null, estimatedCost: 100_000, availableCash: 1_000_000,
  };

  it('allows an entry inside every limit', () => {
    expect(evaluateZonePolicy(ok).allowed).toBe(true);
  });

  it('stops on the ACCOUNT-wide loss, whoever lost it', () => {
    expect(evaluateZonePolicy({ ...ok, realizedPnlToday: -25_000 }).failedCheckId).toBe('daily-loss-limit');
  });

  it('stops when all agents together would exceed the account exposure ceiling', () => {
    const accountExposure = { openExposure: 950_000, proposedExposure: 100_000, totalExposure: 1_050_000, exposurePct: 105 };
    expect(evaluateZonePolicy({ ...ok, accountExposure }).failedCheckId).toBe('account-exposure');
  });

  it('refuses a stock another agent already holds on the account', () => {
    expect(evaluateZonePolicy({ ...ok, symbolOpenOnAccount: true }).failedCheckId).toBe('symbol-already-open');
  });

  it('keeps the existing profile limits under their existing ids', () => {
    expect(evaluateZonePolicy({ ...ok, enabled: false }).failedCheckId).toBe('profile-enabled');
    expect(evaluateZonePolicy({ ...ok, openPositions: 3 }).failedCheckId).toBe('max-open-positions');
    expect(evaluateZonePolicy({ ...ok, ordersToday: 6 }).failedCheckId).toBe('max-orders-per-day');
    expect(evaluateZonePolicy({ ...ok, minuteOfDay: 910 }).failedCheckId).toBe('before-square-off');
    expect(evaluateZonePolicy({ ...ok, environment: 'LIVE' }).failedCheckId).toBe('environment-paper');
  });
});

describe('zone decision identity', () => {
  it('is one trade per evidence record per profile', () => {
    expect(zoneIdempotencyKey('p1', 'RELIANCE|bull|1797565500000|structure-v1')).toBe('zone:p1:RELIANCE|bull|1797565500000|structure-v1');
    expect(ZONE_AGENT).toBe('zone-structure');
  });
});

describe('the zone switch is off unless both switches are on', () => {
  it.each([
    [{}, false],
    [{ ZONE_PAPER_EXECUTION: 'on' }, false],
    [{ PAPER_EXECUTION_ENABLED: 'true' }, false],
    [{ ZONE_PAPER_EXECUTION: 'off', PAPER_EXECUTION_ENABLED: 'true' }, false],
    [{ ZONE_PAPER_EXECUTION: 'on', PAPER_EXECUTION_ENABLED: 'true' }, true],
  ])('%o → %s', (env, expected) => {
    expect(zonePaperExecutionEnabled(env as NodeJS.ProcessEnv)).toBe(expected);
  });
});

describe('entries also need the platform square-off sweep', () => {
  const on = { ZONE_PAPER_EXECUTION: 'on', PAPER_EXECUTION_ENABLED: 'true' };
  it.each([
    [{}, true],
    [{ SQUARE_OFF_SWEEP_ENABLED: 'true' }, true],
    [{ SQUARE_OFF_SWEEP_ENABLED: 'false' }, false],
    [{ SQUARE_OFF_SWEEP_ENABLED: ' FALSE ' }, false],
  ])('sweep %o → %s', (env, expected) => {
    expect(squareOffSweepEnabled(env as NodeJS.ProcessEnv)).toBe(expected);
    expect(zoneEntriesAllowed({ ...on, ...env } as NodeJS.ProcessEnv).allowed).toBe(expected);
  });
  it('says why entries are blocked', () => {
    expect(zoneEntriesAllowed({} as NodeJS.ProcessEnv)).toMatchObject({ allowed: false, reason: expect.stringMatching(/zone switch is off/) });
    expect(zoneEntriesAllowed({ ...on, SQUARE_OFF_SWEEP_ENABLED: 'false' } as NodeJS.ProcessEnv)).toMatchObject({
      allowed: false,
      reason: expect.stringMatching(/SQUARE_OFF_SWEEP_ENABLED=false/),
    });
  });
});

describe('decidePosition for a short (zone agent), long path unchanged', () => {
  const short: PositionFacts = {
    direction: 'short', entryPrice: 199, stopPrice: 200.2, targetPrice: 195.4, quantity: 100,
    trailStepPoints: 0, trailPrice: null, trailSteps: 0, highWaterPrice: 199,
    lastPrice: 199.5, feedFresh: true, marketOpen: true, minuteOfDay: 630, squareOffMinute: 910, firedExitRules: [],
  };

  it('holds between the levels and reports P&L the right way round', () => {
    const a = decidePosition(short);
    expect(a.kind).toBe('hold');
    expect(a.detail).toContain('-50'); // (199 - 199.5) × 100
  });

  it('stops out at or ABOVE the stop and takes the target at or BELOW it', () => {
    expect(decidePosition({ ...short, lastPrice: 200.2 })).toMatchObject({ kind: 'exit', reason: 'STOP' });
    expect(decidePosition({ ...short, lastPrice: 195.4 })).toMatchObject({ kind: 'exit', reason: 'TARGET' });
  });

  it('exits on invalidation, square-off and every emergency, and never trails or reduces', () => {
    expect(decidePosition({ ...short, firedExitRules: [{ id: 'thesis-invalidated', note: 'zone broken' }] })).toMatchObject({ reason: 'INVALIDATED' });
    expect(decidePosition({ ...short, minuteOfDay: 910 })).toMatchObject({ reason: 'SQUARE_OFF' });
    expect(decidePosition({ ...short, lastPrice: null })).toMatchObject({ reason: 'EMERGENCY' });
    expect(decidePosition({ ...short, feedFresh: false })).toMatchObject({ reason: 'EMERGENCY' });
    expect(decidePosition({ ...short, marketOpen: false })).toMatchObject({ reason: 'EMERGENCY' });
    const far = decidePosition({ ...short, lastPrice: 196, trailStepPoints: 1, partialExitEnabled: true, partialExitRMultiple: 1, partialExitPct: 50, lotSize: 1 });
    expect(far.kind).toBe('hold');
    expect(far.trail).toBeNull();
  });

  it('leaves a long (no direction) decided exactly as before', () => {
    const long: PositionFacts = { ...short, direction: undefined, entryPrice: 100, stopPrice: 90, targetPrice: 130, highWaterPrice: 100, lastPrice: 89 };
    expect(decidePosition(long)).toMatchObject({ kind: 'exit', reason: 'STOP' });
    expect(decidePosition({ ...long, lastPrice: 131 })).toMatchObject({ kind: 'exit', reason: 'TARGET' });
  });
});

describe('excursions for a short', () => {
  it('measures favourable DOWN and adverse UP', () => {
    const e = computeExcursions({ entryPrice: 199, quantity: 100, mfePrice: 197, maePrice: 199.8, riskBudget: 120, realizedPnl: 100, direction: 'short' });
    expect(e.mfeAmount).toBe(200);
    expect(e.maeAmount).toBe(80);
  });

  it('is unchanged for a long', () => {
    const e = computeExcursions({ entryPrice: 100, quantity: 10, mfePrice: 110, maePrice: 95, riskBudget: 100, realizedPnl: 50 });
    expect(e.mfeAmount).toBe(100);
    expect(e.maeAmount).toBe(50);
  });
});

describe('boundary: the zone executor has no path to a live broker', () => {
  const src = ['zone-execution.ts', 'zone-execution.service.ts'].map((f) => readFileSync(join(__dirname, f), 'utf8'));
  const imports = (text: string) => [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1]);

  it('imports nothing from the broker, the Dhan order API or the autonomous executor', () => {
    for (const text of src) {
      for (const m of imports(text)) {
        expect(m, m).not.toMatch(/broker|dhan|autonomous|trader-ceo|sentinel-execution/i);
      }
    }
  });

  it('places orders only through the paper OMS, and only MIS', () => {
    const service = src[1];
    expect(service).toContain("from '../sim/order.service'");
    const calls = [...service.matchAll(/this\.orders\.(\w+)\(/g)].map((m) => m[1]);
    // placeOrder (entries, and recovery's reducing closes) and cancelOrder
    // (recovery cancels an unfilled remainder). Nothing else on the OMS.
    expect([...new Set(calls)].sort()).toEqual(['cancelOrder', 'placeOrder']);
    // Every order it places is MIS.
    const placements = calls.filter((c) => c === 'placeOrder').length;
    expect(service.match(/productType: 'MIS'/g)!.length).toBeGreaterThanOrEqual(placements);
    expect(service).not.toMatch(/environment: 'LIVE'/);
  });
});

describe('why there is nothing to act on', () => {
  it('tells a late scan from a market without a retest', () => {
    expect(waitReason(3)).toBe('No evidence record reached its first retest on the latest closed candle.');
    expect(waitReason(0)).toMatch(/last 12 minutes: the scan is late or read nothing/);
  });
});
