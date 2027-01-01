import { describe, expect, it } from 'vitest';
import { changedBars } from './changedBars';

const bar = (time: number, close: number, more: Partial<{ open: number; high: number; low: number; volume: number }> = {}) => ({ time, open: 10, high: Math.max(10, close), low: Math.min(10, close), close, volume: 0, ...more });
const SHOWN = [bar(1, 10), bar(2, 11), bar(3, 12)];

describe('what a chart has to be told', () => {
  it('nothing, when nothing moved', () => {
    expect(changedBars(SHOWN, SHOWN.map((b) => ({ ...b })))).toEqual([]);
  });
  it('nothing, while there are no candles at all', () => {
    expect(changedBars([], [])).toEqual([]);
  });
  it('the last candle, when the price moved', () => {
    expect(changedBars(SHOWN, [SHOWN[0], SHOWN[1], bar(3, 13)])).toEqual([bar(3, 13)]);
  });
  it('the last candle too when only its opening moved', () => {
    expect(changedBars(SHOWN, [SHOWN[0], SHOWN[1], bar(3, 12, { open: 11 })])).toHaveLength(1);
  });
  it('the corrected one and the new one, the older first, when a candle has closed', () => {
    expect(changedBars(SHOWN, [SHOWN[0], SHOWN[1], bar(3, 12, { volume: 900 }), bar(4, 14)])).toEqual([bar(3, 12, { volume: 900 }), bar(4, 14)]);
  });
  it('not the oldest ones that the source no longer sends', () => {
    expect(changedBars(SHOWN, [SHOWN[1], SHOWN[2], bar(4, 14)])).toEqual([bar(4, 14)]);
  });
  it('to load again, when older candles came, one in between is missing or extra, or it is another history', () => {
    expect(changedBars(SHOWN, [bar(0, 9), ...SHOWN])).toBeNull();
    expect(changedBars([SHOWN[0], SHOWN[2]], SHOWN)).toBeNull();
    expect(changedBars(SHOWN, [SHOWN[0], SHOWN[2]])).toBeNull();
    expect(changedBars(SHOWN, [bar(100, 9), bar(101, 9)])).toBeNull();
    expect(changedBars([], SHOWN)).toBeNull();
    expect(changedBars(SHOWN, [])).toBeNull();
  });
});
