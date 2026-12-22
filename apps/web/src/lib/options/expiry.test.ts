import { describe, expect, it } from 'vitest';
import { DEFAULT_STRIKE_STEP, formatExpiryLabel, resolveExpiry, strikeStepFor } from './expiry';

describe('option expiry helpers', () => {
  it('resolves a real ISO expiry to its label and days to the 15:30 IST cutoff', () => {
    const now = Date.parse('2026-12-22T04:00:00Z'); // 09:30 IST
    const r = resolveExpiry('2026-12-29', now);
    expect(r?.label).toBe('29 Dec');
    // 29 Dec 15:30 IST = 10:00 UTC; 7 days and 6 hours after 22 Dec 04:00 UTC.
    expect(r?.days).toBeCloseTo(7.25, 5);
  });

  it('never invents an expiry: the old fixed labels and junk resolve to nothing', () => {
    expect(resolveExpiry('28 Jul')).toBeNull();
    expect(resolveExpiry('Near expiry')).toBeNull();
    expect(resolveExpiry('')).toBeNull();
    expect(resolveExpiry('2026-13-45')).toBeNull();
  });

  it('a past expiry counts as zero days, not negative', () => {
    expect(resolveExpiry('2026-01-01', Date.parse('2026-12-22T00:00:00Z'))?.days).toBe(0);
  });

  it('formats an ISO date without shifting the calendar day', () => {
    expect(formatExpiryLabel('2027-01-05')).toBe('5 Jan');
  });

  it('uses the exchange strike step per index, and the default otherwise', () => {
    expect(strikeStepFor('BANKNIFTY')).toBe(100);
    expect(strikeStepFor('MIDCPNIFTY')).toBe(25);
    expect(strikeStepFor('RELIANCE')).toBe(DEFAULT_STRIKE_STEP);
  });
});
