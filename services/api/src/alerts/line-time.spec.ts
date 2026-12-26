import { describe, expect, it } from 'vitest';
import { candlesSince, sessionsBetween } from './line-time';
import { alertText, alertTitle, isLine, isMet, levelNow } from './alert-rules';

const ist = (text: string) => new Date(`${text}:00+05:30`);

describe('candles between two moments', () => {
  it('leaves out weekends and holidays of the exchange', () => {
    // Thursday 24 December 2026, Christmas on Friday, then a weekend.
    expect(sessionsBetween('2026-12-24', '2026-12-27')).toBe(0);
    expect(sessionsBetween('2026-12-24', '2026-12-28')).toBe(1);
    expect(sessionsBetween('2026-12-28', '2027-01-04')).toBe(5);
  });
  it('counts a daily candle from the opening of its day, not from midnight', () => {
    const from = ist('2026-12-24T00:00');
    expect([ist('2026-12-24T15:00'), ist('2026-12-26T12:00'), ist('2026-12-28T09:14'), ist('2026-12-28T09:15'), ist('2026-12-28T20:00')].map((now) => candlesSince(from, now, null))).toEqual([0, 0, 0, 1, 1]);
  });
  it('counts shorter candles inside the session only', () => {
    const from = ist('2026-12-24T15:15');
    expect(candlesSince(from, ist('2026-12-24T18:00'), 15)).toBe(0);
    expect(candlesSince(from, ist('2026-12-28T09:20'), 15)).toBe(1);
    expect(candlesSince(from, ist('2026-12-28T10:00'), 15)).toBe(4);
    // Seven hourly candles a day, the last one of 15 minutes.
    expect(candlesSince(ist('2026-12-24T09:15'), ist('2026-12-28T09:30'), 60)).toBe(7);
  });
  it('never goes back', () => { expect(candlesSince(ist('2026-12-28T00:00'), ist('2026-12-24T12:00'), null)).toBe(0); });
});

describe('an alert on a line', () => {
  const line = { kind: 'LINE_ABOVE' as const, value: 100, lineFrom: ist('2026-12-24T00:00'), lineStep: 2, lineMinutes: null };
  const q = (ltp: number) => ({ ltp, previousClose: 100 });
  it('compares the price with the line of now', () => {
    const thursday = ist('2026-12-24T12:00'), monday = ist('2026-12-28T12:00');
    expect([levelNow(line, thursday), levelNow(line, monday)]).toEqual([100, 102]);
    expect([isMet('LINE_ABOVE', levelNow(line, monday), q(101)), isMet('LINE_ABOVE', levelNow(line, monday), q(102)), isMet('LINE_BELOW', levelNow(line, monday), q(101))]).toEqual([false, true, true]);
  });
  it('is never met once the line has fallen to nothing', () => {
    expect(isMet('LINE_ABOVE', levelNow({ ...line, lineStep: -200 }, ist('2026-12-28T12:00')), q(100))).toBe(false);
  });
  it('a price is a price and not a line', () => {
    expect([isLine('ABOVE'), isLine('LINE_BELOW'), levelNow({ kind: 'ABOVE', value: 100, lineFrom: null, lineStep: null, lineMinutes: null })]).toEqual([false, true, 100]);
  });
  it('says what happened and not what to do', () => {
    const text = `${alertTitle('METAL02', 'LINE_ABOVE', 102)} ${alertText('LINE_ABOVE', '102.40', ist('2026-12-24T12:00'), 102)}`;
    expect(text).toBe('METAL02 reached your line from below The price was 102.40, your line stood at 102.00. Your alert, set 24 Dec.');
    expect(text).not.toMatch(/\b(buy|sell|target|stop)\b/i);
  });
});
