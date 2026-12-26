import { describe, expect, it } from 'vitest';
import { blockPicture, blockStory, candleName, distance, sideOf, type StageBlock, type StockBlocks } from './blocks';
import type { StageBar, StageStock } from './model';

const at = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`).toISOString();
const DAY = '2026-12-24';
const block = (over: Partial<StageBlock> = {}): StageBlock => ({ top: 101, bottom: 100, formedAt: at(DAY, '11:30'), status: 'fresh', touches: 0, brokenAt: null, ...over });
const stock = (over: Partial<StageStock> = {}) => ({ symbol: 'A', ltp: 103, previousClose: 100, pct: 3, path: [1, 2, 3], ...over }) as StageStock;
const bars: StageBar[] = [0, 1, 2].map((k) => ({ t: Date.parse(at(DAY, '09:15')) + k * 300_000, o: 101 + k, h: 102 + k, l: 100.5 + k, c: 101.5 + k, v: 10 }));
const box = { x: 0, y: 0, w: 150, h: 100 };

describe('the words of an order block', () => {
  it('names the candle by its end, and the day only when it is another one', () => {
    expect(candleName(at(DAY, '11:30'), DAY)).toBe('11:35');
    expect(candleName(at('2026-12-23', '15:25'), DAY)).toBe('23 Dec, 15:30');
  });
  it('says what happened since, and only that', () => {
    expect(blockStory(block(), DAY)).toBe('Formed 11:35. The price has not come back to it.');
    expect(blockStory(block({ status: 'touched', touches: 1 }), DAY)).toBe('Formed 11:35. The price came back to it once.');
    expect(blockStory(block({ status: 'touched', touches: 3 }), DAY)).toBe('Formed 11:35. The price came back to it 3 times.');
    expect(blockStory(block({ status: 'broken', touches: 1, brokenAt: at(DAY, '14:10') }), DAY)).toBe('Formed 11:35. A candle closed beyond it at 14:15.');
  });
  it('says where the price is', () => {
    expect(distance(block(), 102.01)).toBe('The price is 1.00% above it');
    expect(distance(block(), 99)).toBe('The price is 1.00% below it');
    expect([distance(block(), 100), distance(block(), 101)]).toEqual(['The price is inside it now', 'The price is inside it now']);
  });
  it('takes the side of the day, and for a stock that stands still the newest block', () => {
    const row: StockBlocks = { symbol: 'A', lastClosedAt: at(DAY, '15:25'), bull: block(), bear: block({ formedAt: at(DAY, '13:00') }) };
    expect([sideOf(1, row), sideOf(-1, row), sideOf(0, row), sideOf(0, { ...row, bear: null }), sideOf(0, { ...row, bull: null }), sideOf(0, undefined)]).toEqual(['bull', 'bear', 'bear', 'bull', 'bear', 'bull']);
  });
});

describe('the picture of an order block', () => {
  it('stands at its true height, from the candle it formed on', () => {
    const p = blockPicture(stock(), bars, block({ formedAt: at(DAY, '09:20') }), DAY, box);
    expect(p).toMatchObject({ beyond: null, older: false, line: '' });
    expect(p.up).not.toBe('');
    expect(p.band!.x).toBeCloseTo(2);
    expect(p.band!.x + p.band!.w).toBeCloseTo(150);
    // The day runs from 100.5 to 104 and the block from 100 to 101: a quarter of the height, at the bottom.
    expect(p.band!.h / box.h).toBeCloseTo(1 / 4.4, 1);
    expect(p.band!.y + p.band!.h).toBeLessThan(box.h);
  });
  it('comes in from the left edge when it is older, and ends where it was broken', () => {
    const p = blockPicture(stock(), bars, block({ formedAt: at('2026-12-23', '14:00'), status: 'broken', brokenAt: at(DAY, '10:00') }), DAY, box);
    expect(p.older).toBe(true);
    expect(p.band).toMatchObject({ x: 0 });
    expect(p.band!.w).toBeCloseTo(20);
  });
  it('is named and not drawn when it lies far away', () => {
    expect(blockPicture(stock(), bars, block({ top: 90, bottom: 89 }), DAY, box)).toMatchObject({ band: null, beyond: 'below' });
    expect(blockPicture(stock(), bars, block({ top: 120, bottom: 119 }), DAY, box)).toMatchObject({ band: null, beyond: 'above' });
  });
  it('draws the closes while the candles are still to come, and leaves a gap a gap', () => {
    const p = blockPicture(stock({ path: [1, null, 3] }), undefined, null, DAY, box);
    expect(p).toMatchObject({ up: '', down: '', band: null, beyond: null });
    expect(p.line.match(/M/g)).toHaveLength(2);
    expect(blockPicture(stock({ path: null }), undefined, block(), DAY, box).line).toBe('');
  });
});
