import { describe, expect, it } from 'vitest';

/**
 * `conclusive` exists because `origin: 'convention'` is two outcomes wearing
 * one name: the standard won a comparison, or there was no comparison worth
 * having. A reader shown only the origin cannot tell them apart, and on real
 * bars the second is the common one.
 */
import type { Candle } from '@startova/types';
import { fitByHoldout } from './fit';

/**
 * These assert the four rules that stop fitting becoming curve-fitting. Each
 * test is named for the failure it prevents, because the failure is never a
 * crash — it is a number that looks measured and is not.
 */

function bars(count: number): Candle[] {
  return Array.from({ length: count }, (_, i) => ({
    timestamp: new Date(Date.UTC(2026, 0, 1) + i * 60_000),
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 1,
  }));
}

const CANDIDATES = [0.1, 0.25, 0.5, 1];
const format = (v: number) => `${v} ATR`;

function fit(over: Partial<Parameters<typeof fitByHoldout>[0]> = {}) {
  return fitByHoldout({
    candidates: CANDIDATES,
    convention: 0.25,
    candles: bars(200),
    minFitBars: 60,
    minHoldoutBars: 30,
    margin: 0.02,
    format,
    score: () => 0.5,
    ...over,
  });
}

describe('fitByHoldout', () => {
  it('uses the convention, and says why, when there are too few bars to measure', () => {
    const result = fit({ candles: bars(40) });
    expect(result.origin).toBe('convention');
    expect(result.because).toMatch(/too few/i);
  });

  it('splits the bars so candidates are scored on ones they were not fitted to', () => {
    const windows: Array<{ fit: number; holdout: number }> = [];
    fit({
      score: (_v, fitWindow, holdout) => {
        windows.push({ fit: fitWindow.length, holdout: holdout.length });
        return 0.5;
      },
    });
    for (const w of windows) {
      expect(w.fit).toBeGreaterThan(0);
      expect(w.holdout).toBeGreaterThan(0);
      expect(w.fit + w.holdout).toBe(200);
    }
  });

  /**
   * The rule that kept a "fitted" tolerance of −0.39 off a real chart: every
   * candidate scoring below chance still produces a ranking, and the winner of
   * a bad field is not a measurement.
   */
  it('refuses to pick a winner when nothing scores better than chance', () => {
    const result = fit({ score: (v) => (v === 1 ? -0.1 : -0.8) });
    expect(result.origin).toBe('convention');
    expect(result.because).toMatch(/better than chance/i);
  });

  it('keeps the convention when the best candidate beats it only by a rounding error', () => {
    const result = fit({ score: (v) => (v === 0.25 ? 0.5 : 0.505) });
    expect(result.origin).toBe('convention');
    expect(result.value).toBe(0.25);
  });

  it('adopts a candidate that clears the convention by a real margin', () => {
    const result = fit({ score: (v) => (v === 1 ? 0.9 : 0.3) });
    expect(result.origin).toBe('fitted');
    expect(result.value).toBe(1);
    expect(result.because).toMatch(/measured on these bars/i);
  });

  /**
   * Ties broken toward the extreme are how a tolerance ends up at the widest
   * value on the list, merging every level into one band that is never wrong
   * because it never says anything.
   */
  it('breaks a tie toward the convention, never toward the extreme', () => {
    // 0.1, 0.5 and 1 all score alike. Nearest to the 0.25 convention is 0.1,
    // and the one that must never win on a tie is the widest value offered.
    const result = fit({ convention: 0.25, score: (v) => (v === 0.25 ? 0 : 0.9) });
    expect(result.value).toBe(0.1);
    expect(result.value).not.toBe(1);
  });

  it('never returns a value the caller did not offer', () => {
    const result = fit({ score: (v) => v });
    expect([...CANDIDATES, 0.25]).toContain(result.value);
  });

  it('excludes an unscoreable candidate rather than ranking it last', () => {
    // 1 is unscoreable; 0.5 is the best real score and must win.
    const result = fit({ score: (v) => (v === 1 ? null : v === 0.5 ? 0.9 : 0.1) });
    expect(result.value).toBe(0.5);
  });

  it('keeps the convention when no candidate can be scored at all', () => {
    const result = fit({ score: () => null });
    expect(result.origin).toBe('convention');
  });
});

describe('the conclusive verdict', () => {
  const format = (v: number) => `${v} units`;
  const base = {
    candidates: [0.1, 0.25, 0.5],
    convention: 0.25,
    candles: bars(200),
    minFitBars: 60,
    minHoldoutBars: 30,
    margin: 0.5,
    format,
  };

  it('is false when there are too few bars to attempt a fit', () => {
    const out = fitByHoldout({ ...base, candles: bars(20), score: () => 5 });
    expect(out.origin).toBe('convention');
    expect(out.conclusive).toBe(false);
  });

  it('is false when nothing is scoreable', () => {
    const out = fitByHoldout({ ...base, score: () => null });
    expect(out.conclusive).toBe(false);
  });

  it('is false when nothing clears the floor, even though a ranking exists', () => {
    const out = fitByHoldout({
      ...base,
      minViableScore: 2,
      score: (v) => (v === 0.5 ? 1.9 : 1.0),
    });
    expect(out.value).toBe(0.25);
    expect(out.conclusive).toBe(false);
    expect(out.because).toMatch(/better than chance/i);
  });

  it('is true when the convention wins a comparison it actually had', () => {
    const out = fitByHoldout({ ...base, minViableScore: 2, score: () => 3 });
    expect(out.origin).toBe('convention');
    expect(out.conclusive).toBe(true);
  });

  it('is true when a candidate is chosen', () => {
    const out = fitByHoldout({
      ...base,
      minViableScore: 2,
      score: (v) => (v === 0.5 ? 9 : 3),
    });
    expect(out.origin).toBe('fitted');
    expect(out.value).toBe(0.5);
    expect(out.conclusive).toBe(true);
  });
});
