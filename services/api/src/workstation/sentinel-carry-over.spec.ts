import { describe, expect, it } from 'vitest';
import { planCarryOver, type WatchRow } from './sentinel-carry-over';

const at = (min: number) => new Date(Date.UTC(2026, 11, 21, 9, min));
const w = (userId: string, symbol: string, min: number): WatchRow => ({ userId, symbol, createdAt: at(min) });
const scanned = new Set(['NIFTY', 'BANKNIFTY', 'RELIANCE', 'M&M', 'TCS']);

describe('planCarryOver', () => {
  it('pins scanned symbols newest watch first, once each', () => {
    const plan = planCarryOver([w('u1', 'RELIANCE', 1), w('u1', 'nifty', 5), w('u1', 'RELIANCE', 3)], scanned, new Map());
    expect(plan).toEqual([{ userId: 'u1', pin: ['NIFTY', 'RELIANCE'], skipped: [] }]);
  });

  it('leaves symbols Intelligence does not read, and says why', () => {
    const plan = planCarryOver([w('u1', 'GOLD', 2), w('u1', 'BAD SYMBOL', 1), w('u1', 'TCS', 0)], scanned, new Map());
    expect(plan[0].pin).toEqual(['TCS']);
    expect(plan[0].skipped).toEqual([
      { symbol: 'GOLD', reason: 'not_scanned' },
      { symbol: 'BAD SYMBOL', reason: 'invalid_symbol' },
    ]);
  });

  it('never repins and never passes the pin limit', () => {
    const existing = new Map([['u1', new Set(['NIFTY'])]]);
    const plan = planCarryOver([w('u1', 'NIFTY', 4), w('u1', 'TCS', 3), w('u1', 'M&M', 2), w('u1', 'RELIANCE', 1)], scanned, existing, 3);
    expect(plan[0].pin).toEqual(['TCS', 'M&M']);
    expect(plan[0].skipped).toEqual([
      { symbol: 'NIFTY', reason: 'already_pinned' },
      { symbol: 'RELIANCE', reason: 'pin_limit' },
    ]);
  });

  it('keeps every customer to their own watches', () => {
    const plan = planCarryOver([w('u2', 'TCS', 1), w('u1', 'NIFTY', 1)], scanned, new Map([['u2', new Set(['NIFTY'])]]));
    expect(plan).toEqual([
      { userId: 'u1', pin: ['NIFTY'], skipped: [] },
      { userId: 'u2', pin: ['TCS'], skipped: [] },
    ]);
  });
});
