import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { auditLevels } from './assert';
import type { LevelMeasurement } from './contract';

/**
 * Every case here is a drawing that would have rendered perfectly. That is the
 * point of the audit: none of these failures has a symptom.
 */

function bar(i: number, low: number, high: number): Candle {
  return {
    timestamp: new Date(Date.UTC(2026, 0, 1) + i * 60_000),
    open: (low + high) / 2,
    high,
    low,
    close: (low + high) / 2,
    volume: 1,
  };
}

/** Ten bars oscillating between 99 and 101, so 100 is genuinely touched. */
const CANDLES: Candle[] = Array.from({ length: 10 }, (_, i) => bar(i, 99, 101));

const ctx = { candles: CANDLES, tolerance: 1, minTouches: 2, unconfirmedTail: 2 };

function level(over: Partial<LevelMeasurement> = {}): LevelMeasurement {
  return { kind: 'level', price: 100, touches: [1, 3], role: 'support', ...over };
}

describe('auditLevels', () => {
  it('passes a level whose touches really touch', () => {
    expect(auditLevels([level()], ctx)).toBeNull();
  });

  it('catches a price outside the range the bars actually traded', () => {
    expect(auditLevels([level({ price: 500 })], ctx)).toMatch(/outside the range/);
  });

  it('catches a non-finite price', () => {
    expect(auditLevels([level({ price: Number.NaN })], ctx)).toMatch(/non-finite/);
  });

  it('catches a bar index past the end of the series', () => {
    expect(auditLevels([level({ touches: [1, 99] })], ctx)).toMatch(/not one of the 10 bars/);
  });

  it('catches a negative or fractional bar index', () => {
    expect(auditLevels([level({ touches: [-1, 3] })], ctx)).toMatch(/not one of the 10 bars/);
    expect(auditLevels([level({ touches: [1.5, 3] })], ctx)).toMatch(/not one of the 10 bars/);
  });

  it('catches touches listed out of order or repeated', () => {
    expect(auditLevels([level({ touches: [3, 1] })], ctx)).toMatch(/out of order or repeats/);
    expect(auditLevels([level({ touches: [1, 1] })], ctx)).toMatch(/out of order or repeats/);
  });

  /** The one that matters: a cited bar that never came near the price. */
  it('catches a cited bar that never came near the level', () => {
    const candles = [...CANDLES];
    candles[3] = bar(3, 10, 11);
    expect(auditLevels([level()], { ...ctx, candles })).toMatch(/came no closer than/);
  });

  it('catches a level resting on a bar too recent to confirm a swing', () => {
    // 10 bars, tail of 2, so bar 8 cannot yet be a confirmed swing.
    expect(auditLevels([level({ touches: [1, 8] })], ctx)).toMatch(/too recent to confirm/);
  });

  it('catches too few touches to be a level at all', () => {
    expect(auditLevels([level({ touches: [1] })], ctx)).toMatch(/fewer than the 2 required/);
  });

  it('catches two levels that are really the same level counted twice', () => {
    const a = level({ price: 100 });
    const b = level({ price: 100.5 });
    expect(auditLevels([a, b], ctx)).toMatch(/same level/);
  });

  it('allows two levels further apart than the tolerance', () => {
    const a = level({ price: 99.2 });
    const b = level({ price: 100.8 });
    expect(auditLevels([a, b], ctx)).toBeNull();
  });
});
