import { describe, expect, it } from 'vitest';
import {
  DelayedSnapshotBuffer,
  displayDelayMs,
  displayStamp,
  loadDisplayPolicy,
  newestQuoteMs,
  trimCandlesForDelay,
} from './display-policy';

describe('loadDisplayPolicy', () => {
  it('is live via Dhan when nothing is set', () => {
    expect(loadDisplayPolicy({})).toEqual({ mode: 'live', delayMinutes: 0, via: 'Dhan' });
    expect(loadDisplayPolicy({ MARKET_DATA_DISPLAY_DELAY_MIN: '0' })).toEqual({ mode: 'live', delayMinutes: 0, via: 'Dhan' });
  });

  it('is delayed for 1..60 minutes and names the deliverer', () => {
    expect(loadDisplayPolicy({ MARKET_DATA_DISPLAY_DELAY_MIN: '15', MARKET_DATA_SOURCE_VIA: 'TrueData' })).toEqual({
      mode: 'delayed',
      delayMinutes: 15,
      via: 'TrueData',
    });
    expect(loadDisplayPolicy({ MARKET_DATA_DISPLAY_DELAY_MIN: ' 60 ' }).delayMinutes).toBe(60);
  });

  it('refuses a malformed value instead of silently going live', () => {
    for (const bad of ['15m', '-1', '1.5', 'fifteen', '61', '999']) {
      expect(() => loadDisplayPolicy({ MARKET_DATA_DISPLAY_DELAY_MIN: bad })).toThrow(/MARKET_DATA_DISPLAY_DELAY_MIN/);
    }
    expect(() => loadDisplayPolicy({ MARKET_DATA_SOURCE_VIA: '<script>' })).toThrow(/MARKET_DATA_SOURCE_VIA/);
    expect(() => loadDisplayPolicy({ MARKET_DATA_SOURCE_VIA: 'x'.repeat(41) })).toThrow(/MARKET_DATA_SOURCE_VIA/);
  });
});

describe('displayStamp and displayDelayMs', () => {
  it('warming up only means something when delayed', () => {
    expect(displayStamp({ mode: 'live', delayMinutes: 0, via: 'Dhan' }, true).warmingUp).toBe(false);
    expect(displayStamp({ mode: 'delayed', delayMinutes: 15, via: 'Dhan' }, true).warmingUp).toBe(true);
  });

  it('reads the delay off a stamp, treating anything odd as live', () => {
    expect(displayDelayMs({ mode: 'delayed', delayMinutes: 15 })).toBe(900_000);
    expect(displayDelayMs({ mode: 'live', delayMinutes: 15 })).toBe(0);
    expect(displayDelayMs({ mode: 'delayed', delayMinutes: 'x' })).toBe(0);
    expect(displayDelayMs({ mode: 'delayed', delayMinutes: 600 })).toBe(3_600_000);
    expect(displayDelayMs(undefined)).toBe(0);
  });
});

describe('DelayedSnapshotBuffer', () => {
  const MIN = 60_000;

  it('serves the newest snapshot that is at least the delay old, never a younger one', () => {
    const b = new DelayedSnapshotBuffer(15 * MIN);
    const t0 = 1_000_000_000;
    for (let i = 0; i <= 20; i++) b.capture(t0 + i * MIN, `s${i}`);
    // At t0+20min the cutoff is t0+5min: s5 is the newest old-enough one.
    expect(b.pick(t0 + 20 * MIN)).toBe('s5');
    // Half a minute later the cutoff has not reached s6 yet.
    expect(b.pick(t0 + 20 * MIN + 30_000)).toBe('s5');
  });

  it('returns null until it holds a snapshot old enough (warm-up)', () => {
    const b = new DelayedSnapshotBuffer(15 * MIN);
    b.capture(0, 'a');
    expect(b.pick(14 * MIN)).toBeNull();
    expect(b.pick(15 * MIN)).toBe('a');
  });

  it('prunes what can never be served again, keeping memory bounded', () => {
    const b = new DelayedSnapshotBuffer(15 * MIN);
    for (let i = 0; i < 600; i++) b.capture(i * 10_000, String(i)); // 100 minutes at 10 s
    // About 15 minutes of 10-second captures, plus the one being served.
    expect(b.size).toBeLessThanOrEqual(92);
    expect(b.pick(599 * 10_000)).toBe(String(599 - 90));
  });

  it('ignores a capture from the past', () => {
    const b = new DelayedSnapshotBuffer(MIN);
    b.capture(10 * MIN, 'new');
    b.capture(5 * MIN, 'old');
    expect(b.size).toBe(1);
  });

  it('needs a positive delay', () => {
    expect(() => new DelayedSnapshotBuffer(0)).toThrow();
  });
});

describe('newestQuoteMs', () => {
  it('takes the newest stamp across every group and skips junk', () => {
    expect(
      newestQuoteMs({
        indices: [{ updatedAt: '2026-12-23T09:00:00.000Z' }, { updatedAt: null }],
        stocks: [{ updatedAt: '2026-12-23T09:05:00.000Z' }, { updatedAt: 'nonsense' }],
        commodities: [{}],
      }),
    ).toBe(Date.parse('2026-12-23T09:05:00.000Z'));
    expect(newestQuoteMs({ indices: [] })).toBeNull();
    expect(newestQuoteMs({})).toBeNull();
  });
});

describe('trimCandlesForDelay', () => {
  const MIN = 60_000;
  const bars = (n: number, step: number) => Array.from({ length: n }, (_, i) => ({ timestamp: i * step, close: i }));

  it('keeps only bars that closed before the cutoff', () => {
    // 5-minute bars at 0,5,...,55 min; now = 60 min, delay 15 -> cutoff 45 min.
    const kept = trimCandlesForDelay(bars(12, 5 * MIN), '5m', 60 * MIN, 15 * MIN);
    // The bar starting at 40 closes at 45: kept. The one at 45 closes at 50: dropped.
    expect(kept.map((b) => b.timestamp / MIN)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40]);
  });

  it('is a no-op when live, and returns nothing for an unknown interval', () => {
    const all = bars(3, MIN);
    expect(trimCandlesForDelay(all, '1m', 10 * MIN, 0)).toBe(all);
    expect(trimCandlesForDelay(all, '2m', 10 * MIN, 15 * MIN)).toEqual([]);
  });

  it("hides today's daily bar until a day plus the delay has passed", () => {
    const day = 86_400_000;
    const daily = [{ timestamp: 0 }, { timestamp: day }];
    expect(trimCandlesForDelay(daily, '1d', day + 10 * 3_600_000, 15 * MIN)).toEqual([{ timestamp: 0 }]);
  });
});
