import { afterEach, describe, expect, it, vi } from 'vitest';
import { type DailyBar, figuresOf, pastWasRewritten, rsi } from './daily-figures';
import { dailyHistoryEnabled, dueNames, finishedDay, paceMs, shownSession } from './daily-history.service';

const DAY = 86_400_000;
const end = Date.UTC(2026, 11, 24);
/** One bar a calendar day, the newest at the end. */
const bars = (n: number, close: (i: number) => number, volume = 1000): DailyBar[] =>
  Array.from({ length: n }, (_, i) => ({ at: end - (n - 1 - i) * DAY, open: close(i), high: close(i) + 1, low: close(i) - 1, close: close(i), volume }));

afterEach(() => { vi.unstubAllEnvs(); });

describe('figures of the stored days', () => {
  it('compares with the close on or before the day a week, a month, a quarter and a year earlier', () => {
    const f = figuresOf(bars(400, (i) => 100 + i))!;
    expect(f.day).toBe('2026-12-24');
    expect(f.before).toEqual({ w1: 492, m1: 469, m3: 408, y1: 134 });
    expect(f).toMatchObject({ high52: 499, low52: 134, sma50: 474.5, sma200: 399.5, volume20: 1000 });
    expect(f.line).toHaveLength(30);
    expect(f.line[29]).toBe(499);
  });

  it('says the same before and after the candle of the day on the screen is stored', () => {
    const [with_, without] = [bars(400, (i) => 100 + i), bars(400, (i) => 100 + i).slice(0, -1)];
    const [a, b] = [figuresOf(with_, end)!, figuresOf(without, end)!];
    expect(a.before).toEqual(b.before);
    // The high of the day itself (500) is not in it: that is what makes it a new high.
    expect([a.high52, b.high52, a.low52, a.volume20]).toEqual([499, 499, b.low52, b.volume20]);
  });

  it('takes the last session before a day without trading', () => {
    const gap = bars(30, (i) => i + 1).filter((b) => b.at !== end - 7 * DAY && b.at !== end - 8 * DAY);
    expect(figuresOf(gap)!.before.w1).toBe(21);
  });

  it('is null and never a guess when there are too few days', () => {
    expect(figuresOf([])).toBeNull();
    expect(figuresOf(bars(40, () => 100, 0))).toMatchObject({ before: { m1: 100, m3: null, y1: null }, high52: null, low52: null, sma50: null, sma200: null, rsi14: null, volume20: null });
  });

  it('RSI: rising is 100, falling is 0, still is 50, and too short is nothing', () => {
    const run = (f: (i: number) => number, n = 80) => rsi(Array.from({ length: n }, (_, i) => f(i)));
    expect(run((i) => 100 + i)).toBeCloseTo(100);
    expect(run((i) => 200 - i)).toBeCloseTo(0);
    expect(run(() => 100)).toBe(50);
    expect(run((i) => 100 + (i % 2))).toBeGreaterThan(45);
    expect(run((i) => i, 40)).toBeNull();
  });

  it('sees that a split wrote the past again, and not a corrected last day', () => {
    const old = new Map(bars(20, () => 1000).map((b) => [b.at, b.close]));
    expect(pastWasRewritten(old, bars(20, () => 200))).toBe(true);
    expect(pastWasRewritten(old, bars(20, () => 1000))).toBe(false);
    expect(pastWasRewritten(old, bars(20, (i) => (i === 18 ? 1040 : 1000)))).toBe(false);
    expect(pastWasRewritten(new Map(), bars(20, () => 5))).toBe(false);
  });
});

describe('when and what is read', () => {
  const at = (iso: string) => finishedDay(new Date(`${iso}+05:30`));
  it('takes a day only after its final candle, and no weekend or holiday', () => {
    expect(at('2026-12-24T15:45:00')).toBe('2026-12-23');
    expect(at('2026-12-24T16:01:00')).toBe('2026-12-24');
    expect(at('2026-12-25T18:00:00')).toBe('2026-12-24'); // Christmas, the exchange is shut
    expect(at('2026-12-27T10:00:00')).toBe('2026-12-24'); // Sunday
  });
  it('shows the session of today only once trading can begin', () => {
    const shown = (iso: string) => new Date(shownSession(new Date(`${iso}+05:30`))).toISOString().slice(0, 10);
    expect([shown('2026-12-28T08:30:00'), shown('2026-12-28T09:00:00'), shown('2026-12-27T12:00:00')]).toEqual(['2026-12-24', '2026-12-28', '2026-12-24']);
  });
  it('asks for the day of known names first, new names after, and nobody twice', () => {
    const rows = new Map(['A', 'B', 'C'].map((symbol) => [symbol, { symbol, readFor: symbol === 'B' ? 'today' : 'before', reason: null }]));
    expect(dueNames(['NEW', 'A', 'B', 'C'], rows, 'today')).toEqual(['A', 'C', 'NEW']);
  });
  it('is off without its switch and never faster than one a second', () => {
    expect([dailyHistoryEnabled({}), dailyHistoryEnabled({ DAILY_HISTORY: 'off' }), dailyHistoryEnabled({ DAILY_HISTORY: ' ON ' })]).toEqual([false, false, true]);
    expect([paceMs({}), paceMs({ DAILY_HISTORY_PACE_MS: '5' }), paceMs({ DAILY_HISTORY_PACE_MS: 'x' })]).toEqual([10_000, 1_000, 10_000]);
  });
});
