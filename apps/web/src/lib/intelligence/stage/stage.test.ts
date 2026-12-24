import { describe, expect, it } from 'vitest';
import { barsOf, pathOf, profileOf, rank, sessionBars, slotLabel, slotOf, type StageBar, type StageStock } from './model';

const at = (hhmm: string, day = '2026-12-22') => Date.parse(`${day}T${hhmm}:00+05:30`);
const bar = (t: number, o: number, c: number, v = 100): StageBar => ({ t, o, c, h: Math.max(o, c), l: Math.min(o, c), v });
const stock = (symbol: string, pct: number) => ({ symbol, pct }) as StageStock;

describe('stage model', () => {
  it('maps candle times to session slots in IST', () => {
    expect(slotOf(at('09:15'))).toBe(0);
    expect(slotOf(at('15:25'))).toBe(74);
    expect(slotOf(at('15:30'))).toBeNull();
    expect(slotOf(at('09:10'))).toBeNull();
    expect(slotLabel(0)).toBe('09:20');
    expect(slotLabel(74)).toBe('15:30');
  });

  it('keeps only closed bars of the session, in order', () => {
    const bars = [bar(at('09:25'), 1, 1), bar(at('09:15'), 1, 1), bar(at('09:20'), 1, 1), bar(at('15:25', '2026-12-21'), 1, 1)];
    // 09:25 is still forming at 09:29.
    expect(sessionBars(bars, '2026-12-22', at('09:29')).map((b) => slotOf(b.t))).toEqual([0, 1]);
  });

  it('reads the feed bridge shape: open-stamped milliseconds, bad rows dropped', () => {
    const row = { timestamp: at('09:15'), open: 100, high: 103, low: 99, close: 102, volume: 5000 };
    const bars = barsOf([row, { ...row, close: null as unknown as number }, { ...row, high: 90 }]);
    expect(bars).toEqual([{ t: at('09:15'), o: 100, h: 103, l: 99, c: 102, v: 5000 }]);
    expect(pathOf(sessionBars(bars, '2026-12-22', at('09:20')), 100)).toEqual([2]);
  });

  it('leaves a missing candle as a gap instead of bridging it', () => {
    const p = pathOf([bar(at('09:15'), 100, 101), bar(at('09:25'), 101, 98)], 100)!;
    expect(p[0]).toBeCloseTo(1);
    expect(p[1]).toBeNull();
    expect(p[2]).toBeCloseTo(-2);
    expect(pathOf([], 100)).toBeNull();
  });

  it('splits volume by candle direction and conserves it', () => {
    const p = profileOf([bar(at('09:15'), 100, 110, 700), bar(at('09:20'), 110, 105, 300)], 10)!;
    expect(p.rising.reduce((a, b) => a + b, 0)).toBeCloseTo(700);
    expect(p.falling.reduce((a, b) => a + b, 0)).toBeCloseTo(300);
    expect(profileOf([bar(at('09:15'), 100, 110, 0)])).toBeNull();
    // One price all session: a single bin, no division by zero.
    expect(profileOf([bar(at('09:15'), 100, 100, 50)])!.max).toBeCloseTo(50);
  });

  it('ranks strongest and weakest first, with unchanged on neither side', () => {
    const r = rank([stock('B', 1), stock('A', 1), stock('C', -3), stock('D', 0), stock('E', -1), stock('F', 2)]);
    expect(r.bull.map((s) => s.symbol)).toEqual(['F', 'A', 'B']);
    expect(r.bear.map((s) => s.symbol)).toEqual(['C', 'E']);
    expect(r.flat.map((s) => s.symbol)).toEqual(['D']);
  });
});
