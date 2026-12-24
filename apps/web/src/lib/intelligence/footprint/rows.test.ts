import { describe, expect, it } from 'vitest';
import { autoSteps, buildCells, compact, fitSteps, mergeCandles, type FootprintSeriesBar } from './rows';

const bar = (rows: [number, number, number][], over: Partial<FootprintSeriesBar> = {}): FootprintSeriesBar => ({ time: 0, open: 100, high: 101, low: 99, close: 100, rows, ...over });
const opts = { tick: 0.05, steps: 1, ratio: 3 };

describe('the rows of a candle', () => {
  it('delta is bought minus sold, and the total is both', () => {
    const c = buildCells(bar([[100, 10, 4], [100.05, 1, 20]]), opts)!;
    expect(c).toMatchObject({ delta: 13, total: 35 });
  });

  it('puts prices together in higher rows and loses no share, also where decimals are inexact', () => {
    const rows: [number, number, number][] = Array.from({ length: 40 }, (_, i) => [Math.round((1430.05 + i * 0.05) * 100) / 100, i, 2 * i]);
    for (const steps of [1, 2, 5, 10]) {
      const c = buildCells(bar(rows), { ...opts, steps })!;
      expect(c.cells.reduce((n, r) => n + r.sell + r.buy, 0)).toBe(c.total);
      expect(c.total).toBe(rows.reduce((n, r) => n + r[1] + r[2], 0));
    }
    const two = buildCells(bar([[100, 1, 0], [100.05, 2, 0], [100.1, 4, 0]]), { ...opts, steps: 2 })!;
    expect(two.cells.map((r) => r.sell)).toEqual([3, 4]);
    // A row reaches half a step below its first price and above its last.
    expect(two.cells[0]).toMatchObject({ from: expect.closeTo(99.975, 6), to: expect.closeTo(100.075, 6) });
  });

  it('shows a price between two traded ones as an empty row', () => {
    expect(buildCells(bar([[100, 1, 1], [100.1, 1, 1]]), opts)!.cells.map((r) => r.sell + r.buy)).toEqual([2, 0, 2]);
  });

  it('marks the one row with the most volume', () => {
    expect(buildCells(bar([[100, 5, 5], [100.05, 30, 1], [100.1, 2, 2]]), opts)!.cells.map((r) => r.poc)).toEqual([false, true, false]);
  });

  it('compares bought with sold one row below, and sold with bought one row above', () => {
    const c = buildCells(bar([[100, 10, 0], [100.05, 90, 30], [100.1, 5, 29]]), opts)!;
    // 30 bought at 100.05 against 10 sold at 100.00: exactly three times.
    expect(c.cells[1]).toMatchObject({ buyImbalance: true });
    // 90 sold at 100.05 against 29 bought at 100.10: more than three times.
    expect(c.cells[1]).toMatchObject({ sellImbalance: true });
    // 29 bought against 90 sold below: no.
    expect(c.cells[2]).toMatchObject({ buyImbalance: false, sellImbalance: false });
    // 10 sold at 100.00 against 30 bought above: no.
    expect(c.cells[0]).toMatchObject({ buyImbalance: false, sellImbalance: false });
    expect(buildCells(bar([[100, 10, 0], [100.05, 0, 30]]), { ...opts, ratio: 4 })!.cells[1]!.buyImbalance).toBe(false);
  });

  it('nothing is an imbalance without volume, or against a row outside the candle', () => {
    const c = buildCells(bar([[100, 50, 0]]), opts)!;
    expect(c.cells[0]).toMatchObject({ buyImbalance: false, sellImbalance: false });
    expect(buildCells(bar([[100, 0, 0], [100.05, 0, 0]].map((r) => r as [number, number, number])), opts)).toBeNull();
    expect(buildCells(bar([]), opts)).toBeNull();
  });
});

describe('automatic row height', () => {
  it('is the smallest round number of price steps that can be read', () => {
    expect(autoSteps(0.05, 300, 13)).toBe(1);
    expect(autoSteps(0.05, 100, 13)).toBe(5);
    expect(autoSteps(0.1, 10, 13)).toBe(20);
    expect(autoSteps(0.05, 0, 13)).toBe(1);
  });
});

describe('the candle in the middle', () => {
  const c = (time: number, o: number, h: number, l: number, cl: number) => ({ time, open: o, high: h, low: l, close: cl });
  it('normal candles stand where nothing was recorded, and the forming one follows the recorder', () => {
    const out = mergeCandles([c(1, 10, 12, 9, 11), c(2, 11, 13, 10, 12), c(3, 12, 12, 12, 12)], [{ ...c(2, 11.5, 12.5, 10.5, 12), rows: [[11, 1, 1]] }, { ...c(3, 12, 14, 11, 13.5), rows: [[13, 1, 1]] }, { ...c(4, 13, 13, 13, 13), rows: [[13, 1, 0]] }]);
    expect(out.map((b) => b.time)).toEqual([1, 2, 3, 4]);
    expect(out[0]).toEqual({ ...c(1, 10, 12, 9, 11), rows: [] });
    expect(out[1]).toMatchObject({ open: 11, high: 13, low: 10, close: 12 });
    expect(out[2]).toMatchObject({ open: 12, high: 14, low: 11, close: 13.5 });
  });
});

describe('numbers in a cell', () => {
  it('are short', () => {
    expect([0, 7, 999, 1000, 1249, 9_999, 12_400, 99_600, 250_000, 12_300_000].map(compact)).toEqual(['0', '7', '999', '1.0K', '1.2K', '10K', '12K', '1.0L', '2.5L', '1.2Cr']);
  });
});

describe('the footprint of one candle alone', () => {
  it('takes the fewest price steps that show the whole candle in the rows there are', () => {
    const b = bar(Array.from({ length: 41 }, (_, i): [number, number, number] => [Math.round((1430.05 + i * 0.05) * 100) / 100, 1, 1]));
    for (const most of [4, 8, 12, 41]) {
      const steps = fitSteps(b, 0.05, most);
      expect(buildCells(b, { ...opts, steps })!.cells.length).toBeLessThanOrEqual(most);
      expect(buildCells(b, { ...opts, steps })!.total).toBe(82);
    }
    expect(fitSteps(b, 0.05, 41)).toBe(1);
    expect(fitSteps(b, 0.05, 40)).toBe(2);
  });
  it('a candle at one price is one row, and one without a recording asks for nothing', () => {
    expect(fitSteps(bar([[100, 5, 0]]), 0.05, 8)).toBe(1);
    expect(fitSteps(bar([]), 0.05, 8)).toBe(1);
  });
});
