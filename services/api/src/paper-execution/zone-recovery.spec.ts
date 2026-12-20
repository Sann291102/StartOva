import { describe, expect, it } from 'vitest';
import { ORPHAN_GRACE_MS, RECOVERY_CHECKS, RECOVERY_CHECK_IDS, RECOVERY_LABELS, carriedPastSession, decideOrphan, istDay, type OrphanFacts } from './zone-recovery';

const base: OrphanFacts = {
  side: 'BUY', orderStatus: 'FILLED', orderQuantity: 100, filledQuantity: 100, omsQuantity: 100, hasStop: true, ageMs: ORPHAN_GRACE_MS + 1,
};

describe('zone orphan recovery: decideOrphan', () => {
  it('waits while the decision may still be in flight', () => {
    expect(decideOrphan({ ...base, ageMs: ORPHAN_GRACE_MS - 1 }).kind).toBe('wait');
  });

  it('adopts a filled, held position under management', () => {
    expect(decideOrphan(base)).toMatchObject({ kind: 'adopt', quantity: 100, cancelRemainder: false, partial: false });
  });

  it('adopts a short the same way, by the sign of the held position', () => {
    expect(decideOrphan({ ...base, side: 'SELL', omsQuantity: -100 })).toMatchObject({ kind: 'adopt', quantity: 100 });
    expect(decideOrphan({ ...base, side: 'SELL', omsQuantity: 100 }).kind).toBe('book-closed');
  });

  it('adopts only the filled part of a partial fill and cancels the remainder', () => {
    expect(decideOrphan({ ...base, orderStatus: 'PARTIALLY_FILLED', orderQuantity: 200, filledQuantity: 100, omsQuantity: 100 })).toMatchObject({
      kind: 'adopt', quantity: 100, cancelRemainder: true, partial: true,
    });
  });

  it('never adopts more than this order filled, even if more is held', () => {
    expect(decideOrphan({ ...base, omsQuantity: 250 })).toMatchObject({ kind: 'adopt', quantity: 100 });
  });

  it('adopts only what is still held when part has already gone', () => {
    expect(decideOrphan({ ...base, omsQuantity: 40 })).toMatchObject({ kind: 'adopt', quantity: 40 });
  });

  it('books a filled order whose position is already flat, and abandons one that filled nothing', () => {
    expect(decideOrphan({ ...base, omsQuantity: 0 }).kind).toBe('book-closed');
    expect(decideOrphan({ ...base, orderStatus: 'OPEN', filledQuantity: 0, omsQuantity: 0 })).toMatchObject({ kind: 'abandon', cancelRemainder: true });
    expect(decideOrphan({ ...base, orderStatus: 'CANCELLED', filledQuantity: 0, omsQuantity: 0 })).toMatchObject({ kind: 'abandon', cancelRemainder: false });
  });

  it('never adopts shares another decision already manages on the same stock', () => {
    // 100 on the book, all of it owned by another managed position: this order's fill is gone.
    expect(decideOrphan({ ...base, omsQuantity: 100, managedQuantity: 100 }).kind).toBe('book-closed');
    // 150 on the book, 100 of it someone else's: only the free 50 can be this order's.
    expect(decideOrphan({ ...base, omsQuantity: 150, managedQuantity: 100 })).toMatchObject({ kind: 'adopt', quantity: 50 });
    // Short side the same way.
    expect(decideOrphan({ ...base, side: 'SELL', omsQuantity: -100, managedQuantity: 100 }).kind).toBe('book-closed');
  });

  it('flattens a held position it has no stop to manage against', () => {
    expect(decideOrphan({ ...base, hasStop: false })).toMatchObject({ kind: 'flatten', quantity: 100 });
  });
});

describe('zone orphan recovery: MIS session boundary', () => {
  it('uses the IST calendar day', () => {
    // 18:45 UTC on the 21st is 00:15 IST on the 22nd.
    expect(istDay(new Date('2026-12-21T18:45:00Z'))).toBe('2026-12-22');
    expect(istDay(new Date('2026-12-21T18:00:00Z'))).toBe('2026-12-21');
  });

  it('flags a position opened on an earlier IST day only', () => {
    const entry = new Date('2026-12-21T09:00:00Z'); // 14:30 IST Monday
    expect(carriedPastSession(entry, new Date('2026-12-21T09:55:00Z'))).toBe(false);
    expect(carriedPastSession(entry, new Date('2026-12-22T03:50:00Z'))).toBe(true); // 09:20 IST Tuesday
  });
});

describe('zone orphan recovery: what the paper book records', () => {
  it('has one distinct ledger id and a plain label for every recovery act', () => {
    expect(new Set(RECOVERY_CHECK_IDS).size).toBe(Object.keys(RECOVERY_CHECKS).length);
    for (const id of RECOVERY_CHECK_IDS) expect(RECOVERY_LABELS[id]).toMatch(/\w{6,}/);
    expect(RECOVERY_LABELS[RECOVERY_CHECKS.carried]).toMatch(/next session/);
  });
});
