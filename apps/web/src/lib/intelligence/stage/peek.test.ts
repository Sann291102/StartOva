import { describe, expect, it } from 'vitest';
import type { FootprintSeriesBar } from '../footprint/rows';
import type { StageBar } from './model';
import { joinBars, peekBars, peekSlot } from './peek';

const at = (hhmm: string, day = '2026-12-24') => Date.parse(`${day}T${hhmm}:00+05:30`);
const bar = (t: number, o: number, h: number, l: number, c: number, v = 100): StageBar => ({ t, o, h, l, c, v });
const five = [bar(at('09:15'), 10, 12, 9, 11), bar(at('09:20'), 11, 15, 11, 14), bar(at('09:25'), 14, 14, 8, 9), bar(at('09:30'), 9, 10, 9, 10, 50)];
const seen = (t: number, close = 11): FootprintSeriesBar => ({ time: t, open: 10, high: 12, low: 9, close, rows: [[10, 5, 7], [11, 3, 4]] });

describe('the small chart beside a stock', () => {
  it('puts three 5-minute candles into one of fifteen, and leaves an unfinished one as far as it goes', () => {
    expect(joinBars(five, 15)).toEqual([
      { time: at('09:15'), open: 10, high: 15, low: 8, close: 9, volume: 300 },
      { time: at('09:30'), open: 9, high: 10, low: 9, close: 10, volume: 50 },
    ]);
    expect(joinBars(five, 5).map((b) => b.time)).toEqual(five.map((b) => b.t));
    expect(joinBars([], 15)).toEqual([]);
  });

  it('has sold and bought only where it was recorded', () => {
    const out = peekBars(five, [seen(at('09:20'))], 5);
    expect(out.map((b) => b.rows.length)).toEqual([0, 2, 0, 0]);
    expect(peekBars(five, [], 15).every((b) => b.rows.length === 0)).toBe(true);
  });

  it('shows the newest session alone, whichever source has it', () => {
    const before = seen(at('15:15', '2026-12-23'));
    expect(peekBars(five, [before, seen(at('09:15'))], 5).map((b) => b.time)).toEqual(five.map((b) => b.t));
    // The recorder is in the new session, the candles of the scan are still those of the last one.
    expect(peekBars(five, [seen(at('09:15', '2026-12-28'))], 5).map((b) => b.time)).toEqual([at('09:15', '2026-12-28')]);
    expect(peekBars([], [], 15)).toEqual([]);
  });

  it('knows the place of a candle in the session', () => {
    expect([peekSlot(at('09:15'), 15), peekSlot(at('13:30'), 15), peekSlot(at('15:25'), 5), peekSlot(at('15:15'), 15)]).toEqual([0, 17, 74, 24]);
  });
});
