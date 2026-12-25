import { expect, it } from 'vitest';
import { CASH_FIELDS, cashRow, lastSessionFromDailyBars, newestCashMs } from './cash-wire';
import { LastPriceStore } from './last-price-store';
import { toQuoteView } from './last-price';

const bar = (day: string, close: number) => ({ timestamp: Date.parse(`${day}T00:00:00+05:30`), open: close - 1, high: close + 1, low: close - 2, close, volume: 10 });
const meta = { securityId: '13976', symbol: 'TANLA', displayName: 'Tanla' };

it('reads the last session and the close before from daily bars, in any order', () => {
  const store = new LastPriceStore();
  store.backfill('cash:TANLA', lastSessionFromDailyBars([bar('2026-12-24', 110), bar('2026-12-22', 90), bar('2026-12-23', 100)])!);
  const q = store.get('cash:TANLA');
  const row = cashRow(meta, toQuoteView(q), q);
  expect(row).toHaveLength(CASH_FIELDS.length);
  expect(Object.fromEntries(CASH_FIELDS.map((f, i) => [f, row[i]]))).toMatchObject({ symbol: 'TANLA', ltp: 110, previousClose: 100, changePct: 10, session: '2026-12-24', live: 0, volume: 10 });
  expect(newestCashMs([row])).toBe(Date.parse('2026-12-24T15:30:00+05:30'));
});
it('says nothing where there is nothing: no bars, one bar, no price', () => {
  expect(lastSessionFromDailyBars([])).toBeNull();
  expect(lastSessionFromDailyBars([bar('2026-12-24', 0)])).toBeNull();
  expect(lastSessionFromDailyBars([bar('2026-12-24', 5)])!.previousClose).toBeUndefined();
  const none = cashRow(meta, toQuoteView(null), { open: null, high: null, low: null, volume: null });
  expect([none[3], none[5], none[10], none[12], newestCashMs([none])]).toEqual([null, null, null, 0, null]);
});
