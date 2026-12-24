import { describe, expect, it } from 'vitest';
import { clampOffset, railY, stageLayout, ticks, yScale } from './layout';
import { barsOf, pathOf, profileOf, rank, sessionBars, slotLabel, slotOf, type StageBar, type StageStock } from './model';

const at = (hhmm: string, day = '2026-12-22') => Date.parse(`${day}T${hhmm}:00+05:30`);
const bar = (t: number, o: number, c: number, v = 100): StageBar => ({ t, o, c, h: Math.max(o, c), l: Math.min(o, c), v });
const stock = (symbol: string, pct: number) => ({ symbol, pct }) as StageStock;

describe('stage model', () => {
  it('gives a side left alone by a filter the whole height', () => {
    const l = stageLayout(1500, 700, 47, 163, 'bear');
    expect(l.midY).toBeNull();
    expect(l.slots.bull).toEqual([]);
    expect(Math.max(...l.slots.bear.map((b) => b.y + b.h))).toBeCloseTo(690);
    expect(l.slots.bear.length).toBeGreaterThan(stageLayout(1500, 700, 47, 163).slots.bear.length);
  });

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

describe('stage layout', () => {
  it.each([
    [1920, 1000],
    [1366, 640],
    [1100, 560],
  ])('keeps every panel on screen, on its own side and apart at %ix%i', (w, h) => {
    const l = stageLayout(w, h, 47, 163);
    const all = [...l.slots.bull, ...l.slots.bear];
    for (const b of all) {
      expect(b.w).toBeGreaterThan(50);
      expect(b.h).toBeGreaterThan(20);
      expect(b.x).toBeGreaterThanOrEqual(l.panelsX - 1);
      expect(b.x + b.w).toBeLessThanOrEqual(w);
      expect(b.y + b.h).toBeLessThanOrEqual(h);
    }
    for (const b of l.slots.bull) expect(b.y + b.h).toBeLessThan(l.midY!);
    for (const b of l.slots.bear) expect(b.y).toBeGreaterThan(l.midY!);
    all.forEach((a, i) =>
      all.slice(i + 1).forEach((b) => {
        const apart = a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01;
        expect(apart).toBe(true);
      }),
    );
  });

  it('moves the split with the market but never squeezes a side out', () => {
    const even = stageLayout(1920, 1000, 100, 100).fan;
    const down = stageLayout(1920, 1000, 0, 200).fan;
    expect(even.zeroY).toBeCloseTo((even.top + even.bottom) / 2);
    expect(down.zeroY).toBeCloseTo(down.top + (down.bottom - down.top) * 0.25);
  });

  it('scales percent monotonically and inside the fan', () => {
    const l = stageLayout(1920, 1000, 100, 110);
    const y = yScale(l, 6, 4);
    const ys = [6, 3, 1, 0, -1, -2, -4].map(y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(y(6)).toBeCloseTo(l.fan.top);
    expect(y(0)).toBeCloseTo(l.fan.zeroY);
    expect(y(-4)).toBeCloseTo(l.fan.bottom);
  });

  it('gives round axis values, spaced ranks and bounded windows', () => {
    expect(ticks(4.3)).toEqual([1, 2, 3, 4]);
    expect(ticks(0.9)).toEqual([0.25, 0.5, 0.75]);
    expect(railY(0, 100, 0, 2)).toBe(25);
    expect(clampOffset(500, 163, 19)).toBe(144);
    expect(clampOffset(3, 5, 19)).toBe(0);
  });
});
