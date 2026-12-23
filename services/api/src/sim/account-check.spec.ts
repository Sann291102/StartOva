import { describe, expect, it } from 'vitest';
import { checkAccount, type AccountFacts } from './account-check';

/** ₹10,00,000, one 100-share delivery position at ₹100, one resting order of ₹9,000, ₹3 charges. */
const good: AccountFacts = {
  startingBalance: 1_000_000, cashBalance: 980_997, marginUsed: 19_000, realizedPnl: 0,
  charges: 3, trades: 1, positionMargin: 10_000, restingMargin: 9_000, settledCost: 0, settledUnits: 0,
};

describe('checkAccount', () => {
  it('passes an account that adds up', () => {
    expect(checkAccount(good)).toEqual({ ok: true, cashDrift: 0, marginDrift: 0, negativeCash: false });
  });

  it('counts settled shares at what they cost', () => {
    const settled = { ...good, marginUsed: 9_000, positionMargin: 0, settledCost: 10_000, settledUnits: 100 };
    expect(checkAccount(settled).ok).toBe(true);
  });

  it('finds money returned twice', () => {
    expect(checkAccount({ ...good, cashBalance: 989_997 })).toMatchObject({ ok: false, cashDrift: 9_000 });
  });

  it('finds margin no position or order explains', () => {
    // Settled four times: the margin of the position was released three times too often.
    const r = checkAccount({ ...good, marginUsed: -11_000 });
    expect(r).toMatchObject({ ok: false, marginDrift: -30_000 });
  });

  it('finds a balance below zero even when it adds up', () => {
    const r = checkAccount({ ...good, cashBalance: -3_500_003, marginUsed: 4_500_000, positionMargin: 0, restingMargin: 4_500_000 });
    expect(r).toMatchObject({ ok: false, cashDrift: 0, marginDrift: 0, negativeCash: true });
  });

  it('allows for paise lost to rounding, a little per trade', () => {
    expect(checkAccount({ ...good, trades: 50, cashBalance: 980_997.4 }).ok).toBe(true);
    expect(checkAccount({ ...good, trades: 1, cashBalance: 980_997.4 }).ok).toBe(false);
  });
});
