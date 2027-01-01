import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookOf, isWeeklyExpiry, phaseOf, quantBotsOn, tradingDayBefore, tradingDaysTo, worthOf } from './quant-bots';

const at = (s: string) => new Date(`${s}:00+05:30`);
afterEach(() => vi.unstubAllEnvs());

describe('the calendar of the bots', () => {
  it('counts trading days and leaves out the weekend', () => {
    expect(tradingDayBefore('2027-01-11')).toBe('2027-01-08');
    expect(tradingDaysTo('2027-01-08', '2027-01-12')).toBe(2);
    expect(tradingDaysTo('2027-01-12', '2027-01-12')).toBe(0);
  });
  it('the weekly options end on Tuesday', () => {
    expect(['2027-01-11', '2027-01-12', '2027-01-13'].map(isWeeklyExpiry)).toEqual([false, true, false]);
  });
  it('and on the trading day before when Tuesday is a holiday', () => {
    // 3 March 2026 was Holi, a Tuesday: the options ended on Monday.
    expect(['2026-03-02', '2026-03-03', '2026-03-04'].map(isWeeklyExpiry)).toEqual([true, false, false]);
  });
  it('acts only in its two times of a trading day', () => {
    expect(['2027-01-08T09:19', '2027-01-08T09:20', '2027-01-08T12:00', '2027-01-08T15:05', '2027-01-08T15:15', '2027-01-09T09:30'].map((s) => phaseOf(at(s)))).toEqual([null, 'index', null, 'options', null, null]);
  });
});

it('the book: what is held, and what closing it would bring after costs', () => {
  const book = bookOf([{ symbol: 'A', side: 'BUY', quantity: 10, price: 100, charges: 1 }, { symbol: 'B', side: 'SELL', quantity: 10, price: 40, charges: 1 }, { symbol: 'A', side: 'SELL', quantity: 4, price: 110, charges: 1 }]);
  expect([...book.open]).toEqual([['A', 6], ['B', -10]]);
  expect(worthOf(book, new Map([['A', 110], ['B', 30]]))).toBeCloseTo(10 * 10 + 10 * 10 - 3);
  expect(worthOf(book, new Map([['A', 110]]))).toBeNull();
});

it('is off in production unless it is switched on by name', () => {
  expect([{ NODE_ENV: 'production' }, { NODE_ENV: 'development' }, { NODE_ENV: 'production', QUANT_BOTS: 'on' }, { QUANT_BOTS: 'off' }].map((e) => quantBotsOn(e as NodeJS.ProcessEnv))).toEqual([false, true, true, false]);
});
