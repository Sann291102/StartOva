import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DHAN_CONNECTION_LIMIT,
  DEFAULT_SLOT_HEADROOM,
  FOOTPRINT_TIER,
  allocateFootprintBudget,
  pinnedOptionSlotReservation,
  selectAtmStrikes,
  shouldRecenterAtm,
  type FootprintBudgetCandidate,
} from './budget';

const cand = (
  key: string,
  priorityTier: FootprintBudgetCandidate['priorityTier'],
  instrumentType: FootprintBudgetCandidate['instrumentType'] = 'EQUITY',
  rank = 0,
): FootprintBudgetCandidate => ({
  key,
  exchange: key.split(':')[0] as FootprintBudgetCandidate['exchange'],
  instrumentType,
  priorityTier,
  rank,
});

describe('allocateFootprintBudget', () => {
  it('orders subscriptions by priority tier, then rank, then key', () => {
    const out = allocateFootprintBudget(
      [
        cand('NSE:ZETA', FOOTPRINT_TIER.REMAINING_EQUITIES, 'EQUITY', 0),
        cand('NSE_FNO:NIFTY-DEC-24000-CE', FOOTPRINT_TIER.PINNED_INDEX_OPTIONS, 'OPTIDX', 0),
        cand('NSE:RELIANCE', FOOTPRINT_TIER.PROTECTED_BRIDGE, 'EQUITY', 0),
        cand('NSE_FNO:NIFTY-DEC-FUT', FOOTPRINT_TIER.PINNED_INDEX_FUTURES, 'INDEX_FUT', 0),
        cand('NSE_FNO:BANKNIFTY-DEC-50000-PE', FOOTPRINT_TIER.ON_DEMAND_OPTIONS, 'OPTIDX', 0),
      ],
      { limit: 10, headroom: 0 },
    );

    expect(out.subscribed.map((c) => c.key)).toEqual([
      'NSE:RELIANCE',
      'NSE_FNO:NIFTY-DEC-FUT',
      'NSE_FNO:NIFTY-DEC-24000-CE',
      'NSE_FNO:BANKNIFTY-DEC-50000-PE',
      'NSE:ZETA',
    ]);
    expect(out.excluded).toEqual([]);
    expect(out.summary.subscribedCount).toBe(5);
    expect(out.summary.excludedCount).toBe(0);
  });

  it('never silently drops instruments beyond usable budget and records clear reasons', () => {
    const out = allocateFootprintBudget(
      [
        cand('NSE:AAA', FOOTPRINT_TIER.PROTECTED_BRIDGE),
        cand('NSE_FNO:NIFTY-FUT', FOOTPRINT_TIER.PINNED_INDEX_FUTURES, 'INDEX_FUT'),
        cand('NSE:BBB', FOOTPRINT_TIER.REMAINING_EQUITIES, 'EQUITY', 0),
        cand('BSE:BBB', FOOTPRINT_TIER.REMAINING_EQUITIES, 'EQUITY', 1),
      ],
      { limit: 5, headroom: 2, reservedExternal: 1 },
    );

    // usable = 5 - 2 - 1 = 2
    expect(out.summary.usable).toBe(2);
    expect(out.subscribed.map((c) => c.key)).toEqual(['NSE:AAA', 'NSE_FNO:NIFTY-FUT']);
    expect(out.excluded).toHaveLength(2);
    expect(out.excluded.map((e) => e.item.key)).toEqual(['NSE:BBB', 'BSE:BBB']);
    for (const e of out.excluded) {
      expect(e.coverageState).toBe('UNSUBSCRIBED_BUDGET');
      expect(e.coverageReason).toContain('2 usable slots');
      expect(e.coverageReason).toContain('5 limit');
    }
    expect(out.summary.byTier[FOOTPRINT_TIER.REMAINING_EQUITIES]).toEqual({ subscribed: 0, excluded: 2 });
  });

  it('deduplicates keys keeping the highest-priority entry', () => {
    const out = allocateFootprintBudget(
      [
        cand('NSE:RELIANCE', FOOTPRINT_TIER.REMAINING_EQUITIES),
        cand('NSE:RELIANCE', FOOTPRINT_TIER.PROTECTED_BRIDGE),
      ],
      { limit: 10, headroom: 0 },
    );
    expect(out.subscribed).toHaveLength(1);
    expect(out.subscribed[0]!.priorityTier).toBe(FOOTPRINT_TIER.PROTECTED_BRIDGE);
  });

  it('uses Dhan 5,000 limit and 150 headroom by default', () => {
    const out = allocateFootprintBudget([cand('NSE:A', FOOTPRINT_TIER.PROTECTED_BRIDGE)]);
    expect(out.summary.limit).toBe(DEFAULT_DHAN_CONNECTION_LIMIT);
    expect(out.summary.headroom).toBe(DEFAULT_SLOT_HEADROOM);
    expect(out.summary.usable).toBe(DEFAULT_DHAN_CONNECTION_LIMIT - DEFAULT_SLOT_HEADROOM);
  });
});

describe('ATM strike selection & hysteresis', () => {
  const strikes = [23700, 23750, 23800, 23850, 23900, 23950, 24000, 24050, 24100, 24150, 24200, 24250, 24300];

  it('selects ATM ± radius strikes ascending', () => {
    expect(selectAtmStrikes(strikes, 24012, 2)).toEqual([23900, 23950, 24000, 24050, 24100]);
    expect(selectAtmStrikes(strikes, 24012, 5)).toHaveLength(11);
  });

  it('clamps cleanly at edges of the chain', () => {
    expect(selectAtmStrikes(strikes, 23700, 2)).toEqual([23700, 23750, 23800]);
    expect(selectAtmStrikes(strikes, 24300, 2)).toEqual([24200, 24250, 24300]);
  });

  it('computes pinned option slot reservation for index and stock options', () => {
    // 6 indices * (2*5+1) * 2 = 132; 15 stocks * (2*3+1) * 2 = 210; total = 342
    expect(pinnedOptionSlotReservation(6, 5, 15, 3)).toBe(342);
    expect(pinnedOptionSlotReservation(6, 5, 0, 3)).toBe(132);
  });

  it('recenters only once spot drifts by at least one strike step', () => {
    expect(shouldRecenterAtm(null, 24000, 50)).toBe(true);
    expect(shouldRecenterAtm(24000, 24049, 50)).toBe(false);
    expect(shouldRecenterAtm(24000, 24050, 50)).toBe(true);
    expect(shouldRecenterAtm(24000, 23950, 50)).toBe(true);
  });
});
