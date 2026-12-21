import { describe, expect, it } from 'vitest';
import { isVenueOpen, venueDayKey, venueMinuteOfDay } from './venue-session';

/** Reference minute-of-day, with a formatter built per call as the code used to. */
function refMinute(at: Date, timeZone: string): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false })
    .format(at)
    .split(':')
    .map(Number);
  return h * 60 + m;
}

describe('venue clock', () => {
  it('reads the minute of day and the day key in each venue zone, as a fresh formatter would', () => {
    // Every 37 minutes across two days, so the hours, the day change and both zones are covered.
    for (let t = Date.UTC(2026, 11, 20, 0, 0); t < Date.UTC(2026, 11, 22, 0, 0); t += 37 * 60_000) {
      const at = new Date(t);
      expect(venueMinuteOfDay('NSE', at)).toBe(refMinute(at, 'Asia/Kolkata'));
      expect(venueMinuteOfDay('BINANCE', at)).toBe(refMinute(at, 'UTC'));
      expect(venueDayKey('BINANCE', at)).toBe(at.toISOString().slice(0, 10));
    }
  });

  it('answers the open check for a full feed snapshot quickly (the bridge asks it per instrument)', () => {
    const at = new Date(Date.UTC(2026, 11, 21, 6, 0)); // 11:30 IST, a Monday
    expect(isVenueOpen('NSE', at)).toBe(true);
    const started = performance.now();
    for (let i = 0; i < 20_000; i++) isVenueOpen(i % 2 ? 'NSE' : 'MCX', at);
    // A formatter built on every call took seconds for this many; a shared one takes milliseconds.
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
