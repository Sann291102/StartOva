import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, parsePreferences } from '@/lib/settings/preferences';
import { dayOf } from './day';
import { DESK, PHONE, SLOTS, scaleOf, type Slot } from './draw';
import type { StageStock } from './model';
import { dotColours, dotsOn, gapOf, hasLine, waysOf, type Way } from './flow';

const stock = (symbol: string, path: Array<number | null> | null, pct = path?.[path.length - 1] ?? 0) =>
  ({ symbol, sector: null, ltp: 100 + pct, previousClose: 100, pct, path, profile: null, state: null, checks: null }) as unknown as StageStock;
const full = (f: (k: number) => number) => Array.from({ length: 75 }, (_, k) => f(k));
const stocks = [
  stock('RISE', full((k) => 0.5 + k * 0.03)),
  stock('FALL', full((k) => -0.2 - k * 0.02)),
  // Above yesterday's close in the morning, below it at the end.
  stock('TURN', full((k) => 1 - k * 0.03)),
  stock('NOLINE', null, 0.4),
];
const none: ReadonlyMap<string, Slot> = new Map();
const closed = dayOf(stocks, false);
const scale = scaleOf(closed, DESK);
const waysAt = (k: number, panels = none) => waysOf(closed, k, scale, DESK, panels);
const of = (ways: Way[], symbol: string) => ways.find((w) => w.symbol === symbol)!;
/** Every place where a dot of this line is seen in eight seconds. */
const seen = (w: Way) => Array.from({ length: 200 }, (_, n) => dotsOn(w, n * 40, gapOf(DESK))).flat();

describe('the dots on the lines', () => {
  it('leaves no line without a dot at any moment, in an open and in a closed market', () => {
    for (const f of [DESK, PHONE]) for (const live of [false, true]) {
      const day = dayOf(stocks, live);
      const ways = waysOf(day, day.last, scaleOf(day, f), f, none);
      for (const name of ['RISE', 'FALL', 'TURN']) for (let ms = 0; ms < 20_000; ms += 130) {
        expect(dotsOn(of(ways, name), ms, gapOf(f)).length, `${name} ${ms}`).toBeGreaterThan(0);
      }
    }
  });

  it('moves a dot along its line although no price has changed', () => {
    const w = of(waysAt(74), 'RISE');
    const near = (ms: number) => dotsOn(w, ms, gapOf(DESK)).map((d) => d.x);
    // Whichever dot is not at the end of its way goes to the right.
    expect(near(1_300).some((x) => near(1_000).some((was) => x - was > 8 && x - was < 40))).toBe(true);
  });

  it('gives a dot the colour of the line under it', () => {
    const ways = waysAt(74);
    expect(seen(of(ways, 'RISE')).every((d) => d.up)).toBe(true);
    // Every line starts at yesterday's close; from there on this one is red.
    expect(seen(of(ways, 'FALL')).filter((d) => d.x > DESK.left + 0.5).every((d) => !d.up)).toBe(true);
    const turn = seen(of(ways, 'TURN'));
    const day = turn.filter((d) => d.x < DESK.x1 && Math.abs(d.y - scale.zero) > 0.5);
    expect(day.some((d) => d.up) && day.some((d) => !d.up)).toBe(true);
    expect(day.every((d) => d.up === d.y < scale.zero)).toBe(true);
    // On the curve it is on the side of the stock, wherever the bar puts it.
    expect(turn.filter((d) => d.x > DESK.x1 + 0.5).every((d) => !d.up)).toBe(true);
  });

  it('goes to the bar, and on to the panel of a stock that has one', () => {
    const last = (w: Way) => w.points.slice(-3, -1);
    expect(last(of(waysAt(74), 'RISE'))[0]).toBe(DESK.barX);
    for (const slot of [SLOTS[0]!, SLOTS[5]!, SLOTS[30]!]) {
      const [x, y] = last(of(waysAt(74, new Map([['RISE', slot]])), 'RISE'));
      expect(slot.x - x!).toBeGreaterThanOrEqual(0);
      expect(slot.x - x!).toBeLessThan(8);
      expect(y).toBeCloseTo(slot.y + slot.h / 2, 0);
    }
  });

  it('sends more dots down the short curves to the panels, and none of them jumps', () => {
    const w = of(waysAt(74, new Map([['RISE', SLOTS[12]!]])), 'RISE');
    const right = (ms: number) => dotsOn(w, ms, gapOf(DESK)).filter((d) => d.x > DESK.barX + DESK.barW);
    for (let ms = 0; ms < 9_000; ms += 50) {
      const now = right(ms);
      expect(now.length, `${ms}`).toBeGreaterThan(0);
      // Fifty milliseconds later each of them is close by, or was already going out.
      const later = dotsOn(w, ms + 50, gapOf(DESK));
      for (const d of now) if (d.light > 0.5) expect(later.some((n) => Math.hypot(n.x - d.x, n.y - d.y) < 6)).toBe(true);
    }
  });

  it('shows nothing of what comes after the moment on the screen', () => {
    const line = of(waysAt(20), 'RISE').points.filter((_, i) => i % 3 === 0).filter((x) => x < DESK.x1);
    expect(Math.max(...line)).toBeCloseTo(scale.x(20), 5);
  });

  it('starts at the curve when a stock has no line, and leaves out one without a place', () => {
    expect(of(waysAt(74), 'NOLINE').points[0]).toBe(DESK.x1);
    expect(waysAt(10).some((w) => w.symbol === 'NOLINE')).toBe(false);
    // Neither has one that only got its name on the list: a path without a single candle.
    const empty = dayOf([...stocks, stock('EMPTY', full(() => null as unknown as number), 0.7)], true);
    expect(of(waysOf(empty, empty.last, scaleOf(empty, DESK), DESK, none), 'EMPTY').points[0]).toBe(DESK.x1);
    expect([hasLine(stocks[0]!, 0), hasLine(stocks[3]!, 74), hasLine(empty.stocks[4]!, 75)]).toEqual([true, false, false]);
  });

  it('comes up at the start of the line and goes out at its end', () => {
    const all = seen(of(waysAt(74), 'RISE'));
    expect(all.reduce((a, b) => (b.x < a.x ? b : a)).light).toBeLessThan(0.3);
    expect(all.reduce((a, b) => (b.x > a.x ? b : a)).light).toBeLessThan(0.3);
    expect(Math.max(...all.map((d) => d.light))).toBe(1);
  });
});

describe('the colours of the dots', () => {
  it('follow the line, the candles, or the two a person chose', () => {
    const p = { ...DEFAULT_APPEARANCE, candleUp: '#111111', candleDown: '#222222', dotUp: '#333333', dotDown: '#444444' };
    expect(dotColours({ ...p, stageDots: 'line' })).toEqual(['--green', '--red']);
    expect(dotColours({ ...p, stageDots: 'candles' })).toEqual(['#111111', '#222222']);
    expect(dotColours({ ...p, stageDots: 'own' })).toEqual(['#333333', '#444444']);
    expect(dotColours({ ...p, stageDots: 'off' })).toBeNull();
  });

  it('are those of the line for an account that never chose, and for a value nobody can draw', () => {
    expect(parsePreferences({ appearance: { candleUp: '#111111' } }).appearance.stageDots).toBe('line');
    const odd = parsePreferences({ appearance: { stageDots: 'sparkle', dotUp: 'url(x)' } }).appearance;
    expect([odd.stageDots, odd.dotUp]).toEqual(['line', DEFAULT_APPEARANCE.dotUp]);
  });
});
