import { describe, expect, it } from 'vitest';
import { ALL, LEAST, OTHER, atHeight, barOf, shortName, type Bar } from './bar';
import { dayOf } from './day';
import { DESK, PHONE, barY } from './draw';
import type { StageStock } from './model';

const stock = (symbol: string, sector: string | null, path: Array<number | null> | null, pct = path?.[path.length - 1] ?? 0) =>
  ({ symbol, sector, ltp: 100 + pct, previousClose: 100, pct, path, profile: null, state: null, checks: null }) as unknown as StageStock;
/** `n` stocks of a sector, `up` of them above yesterday's close at the end; all of them started on the other side. */
const sector = (name: string | null, n: number, up: number, far = 1) =>
  Array.from({ length: n }, (_, i) => { const v = (i < up ? 1 : -1) * far * (1 + i / 100); return stock(`${name ?? 'NONE'}${i}`, name, [-v, v / 2, v]); });
const room = DESK.bottom - DESK.top;
const names = (b: Bar) => b.blocks.map((x) => x.name);

describe('the bar of sectors', () => {
  const stocks = [...sector('Metals', 15, 0, 2), ...sector('Pharma', 21, 13), ...sector('Banks', 26, 9), ...sector('Paper', 1, 1), ...sector(null, 6, 3)];
  const day = dayOf(stocks, false);
  const bar = barOf(day, 2, DESK);

  it('has a block for every sector with room for its name, the best first, and one for the rest', () => {
    expect(names(bar)).toEqual(['Pharma', 'Banks', 'Metals', OTHER]);
    expect(bar.blocks.map((b) => [b.of, b.up, b.down])).toEqual([[21, 13, 8], [26, 9, 17], [15, 0, 15], [7, 4, 3]]);
    expect(bar.blocks.every((b) => b.h >= LEAST - 1e-9)).toBe(true);
  });

  it('gives every stock the same height, and fills the bar', () => {
    const each = bar.blocks.map((b) => b.h / b.of);
    each.forEach((h) => expect(h).toBeCloseTo(each[0]!, 6));
    expect(bar.blocks[0]!.y).toBe(DESK.top);
    const last = bar.blocks[bar.blocks.length - 1]!;
    expect(last.y + last.h).toBeCloseTo(DESK.bottom, 6);
    bar.blocks.slice(1).forEach((b, i) => expect(b.y).toBeGreaterThan(bar.blocks[i]!.y + bar.blocks[i]!.h));
  });

  it('puts every stock into its own block, green ones on green and red ones on red', () => {
    stocks.forEach((s, i) => {
      const b = bar.blocks[bar.block[i]!]!;
      expect(b.name).toBe(s.sector === 'Paper' || !s.sector ? OTHER : s.sector);
      const [y, each] = [bar.y[i]!, b.h / b.of];
      if (s.pct > 0) expect(y > b.y && y < b.y + b.up * each, s.symbol).toBe(true);
      else expect(y < b.y + b.h && y > b.y + b.h - b.down * each, s.symbol).toBe(true);
    });
    expect(new Set(bar.y.map((y) => y!.toFixed(3))).size, 'no two on one place').toBe(stocks.length);
  });

  it('keeps places and heights of the blocks all day; only the split moves', () => {
    const early = barOf(day, 0, DESK);
    expect(early.blocks.map((b) => [b.name, b.y, b.h])).toEqual(bar.blocks.map((b) => [b.name, b.y, b.h]));
    expect(early.blocks[0]).toMatchObject({ up: 8, down: 13 });
  });

  it('does not change places with a price while the market is open, only with a finished candle', () => {
    const two = [...sector('A', 10, 10, 1), ...sector('B', 10, 10, 2)];
    const live = dayOf(two.map((s) => (s.sector === 'A' ? { ...s, pct: 9 } : s)), true);
    expect(names(barOf(live, live.last, DESK))).toEqual(['B', 'A']);
  });

  it('leaves a stock without a value out and shows its place as not known', () => {
    const some = [...sector('A', 10, 10), stock('LATE', 'A', null, 3)];
    const d = dayOf(some, false);
    const b = barOf(d, 1, DESK);
    expect([b.y[10], b.block[10]]).toEqual([null, -1]);
    expect(b.blocks[0]).toMatchObject({ of: 11, up: 10, down: 0 });
    expect(barOf(d, 2, DESK).blocks[0]).toMatchObject({ of: 11, up: 11 });
  });

  it('is one block when no sector is known, or when all of them are too small', () => {
    expect(names(barOf(dayOf(sector(null, 40, 20), false), 2, DESK))).toEqual([ALL]);
    const tiny = Array.from({ length: 150 }, (_, i) => sector(`S${i}`, 1, 1)[0]!);
    const b = barOf(dayOf(tiny, false), 2, DESK);
    expect(names(b)).toEqual([ALL]);
    expect(b.blocks[0]).toMatchObject({ y: DESK.top, h: room, of: 150 });
    expect(barOf(dayOf([], false), 0, DESK).blocks).toEqual([]);
  });

  it('gives the rest room for its name, however few they are', () => {
    const b = barOf(dayOf([...sector('A', 100, 50), ...sector('B', 100, 50), ...sector(null, 1, 1)], false), 2, DESK);
    const last = b.blocks[2]!;
    expect([last.name, last.h]).toEqual([OTHER, LEAST]);
    expect(last.y + last.h).toBeCloseTo(DESK.bottom, 6);
  });

  it('stays one bar by place on a phone', () => {
    const b = barOf(day, 2, PHONE);
    const now = day.moment(2);
    expect(names(b)).toEqual([ALL]);
    expect(b.y).toEqual(now.place.map((n) => barY(PHONE, n, now.order.length)));
  });

  it('says which stock and block are at a height', () => {
    stocks.forEach((_, i) => expect(atHeight(bar, bar.y[i]!)).toEqual({ index: i, block: bar.blocks[bar.block[i]!] }));
    expect(atHeight(bar, DESK.top - 5).block).toBe(bar.blocks[0]);
    expect(atHeight(bar, DESK.bottom + 5).block).toBe(bar.blocks[3]);
    expect(atHeight(barOf(dayOf([], false), 0, DESK), 200)).toEqual({ index: -1, block: null });
  });
});

describe('a name on a block', () => {
  it('is cut between words, with a sign', () => {
    expect(shortName('Construction', 13)).toBe('Construction');
    expect(shortName('Automobile & Ancillaries', 13)).toBe('Automobile…');
    expect(shortName('Telecommunication', 10)).toBe('Telecommu…');
    for (const n of ['Automobile & Ancillaries', 'Fast Moving Consumer Goods', 'IT - Software and Services', 'Telecommunication']) expect(shortName(n, 10).length).toBeLessThanOrEqual(10);
  });
});
