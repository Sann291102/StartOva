import { describe, expect, it } from 'vitest';
import { indexHistoryCaption, indexHistoryOf } from './indexHistory';
import type { DailyFigures } from './daily';
import type { NseIndexRow } from '@/lib/reference/nseIndices';

const row: NseIndexRow = { name: 'NIFTY 50', current: 1, changePct: 0, open: 1, high: 1, low: 1, prevClose: 1, week52High: 10, week52Low: 5, chg30D: 1, chg365D: 2 };
const figures: DailyFigures = { day: '2026-12-31', before: { w1: 100, m1: 90, m3: 80, y1: 70 }, high52: 120, low52: 60, sma50: null, sma200: null, rsi14: null, volume20: null, line: [] };

describe('index history', () => {
  it('uses stored candles when they exist, against the live price', () => {
    expect(indexHistoryOf(row, 99, figures)).toEqual({ high52: 120, low52: 60, d30: 10, d365: (29 / 70) * 100, fromCandles: true });
  });
  it('keeps the dated file when there are no candles', () => {
    expect(indexHistoryOf(row, 99, undefined)).toEqual({ high52: 10, low52: 5, d30: 1, d365: 2, fromCandles: false });
  });
  it('captions a mixed list without pretending the file is live', () => {
    expect(indexHistoryCaption(0, 10)).toMatch(/21 Jul 2026/);
    expect(indexHistoryCaption(4, 100)).toMatch(/stored daily candles/);
    expect(indexHistoryCaption(4, 100)).toMatch(/21 Jul 2026/);
  });
});
