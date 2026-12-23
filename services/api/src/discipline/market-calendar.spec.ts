import { describe, expect, it } from 'vitest';
import {
  NSE_HOLIDAYS_2026,
  NSE_HOLIDAYS_2027,
  hasCalendarFor,
  isHoliday,
  isTradingDay,
  isWeekend,
  istDateKey,
  istWeekday,
  nextTradingDay,
} from './market-calendar';

/**
 * The calendar is IST-anchored. These tests deliberately use UTC instants
 * around the IST day boundary, because that is where a server in another zone
 * gets the answer wrong — and the CI/production hosts are UTC.
 */

describe('istDateKey', () => {
  it('formats as YYYY-MM-DD', () => {
    expect(istDateKey(new Date('2026-07-27T06:00:00.000Z'))).toBe('2026-07-27');
  });

  it('rolls to the next IST day at 18:30 UTC, not at UTC midnight', () => {
    // IST is UTC+5:30, so 18:29:59Z is still the 27th in Mumbai and 18:30:00Z
    // is already the 28th. A UTC-based key would place both on the 27th.
    expect(istDateKey(new Date('2026-07-27T18:29:59.000Z'))).toBe('2026-07-27');
    expect(istDateKey(new Date('2026-07-27T18:30:00.000Z'))).toBe('2026-07-28');
  });
});

describe('istWeekday / isWeekend', () => {
  it('reads the weekday in IST, not the host zone', () => {
    // 2026-08-01 is a Saturday. 22:00Z on Friday the 31st is already Saturday
    // in IST — a host using Date#getDay would still say Friday and let a
    // discipline session open on a closed market.
    expect(istWeekday(new Date('2026-07-31T22:00:00.000Z'))).toBe(6);
    expect(isWeekend(new Date('2026-07-31T22:00:00.000Z'))).toBe(true);
  });

  it('identifies Sunday and Saturday, and no other day', () => {
    expect(isWeekend(new Date('2026-08-02T06:00:00.000Z'))).toBe(true); // Sunday
    expect(isWeekend(new Date('2026-08-01T06:00:00.000Z'))).toBe(true); // Saturday
    expect(isWeekend(new Date('2026-07-31T06:00:00.000Z'))).toBe(false); // Friday
    expect(isWeekend(new Date('2026-08-03T06:00:00.000Z'))).toBe(false); // Monday
  });
});

describe('isHoliday', () => {
  it('matches published NSE closures', () => {
    expect(isHoliday('2026-01-26')).toBe(true); // Republic Day
    expect(isHoliday('2026-12-25')).toBe(true); // Christmas
  });

  it('does not match ordinary trading days', () => {
    expect(isHoliday('2026-07-27')).toBe(false);
  });

  it('treats an unknown year as trading days rather than silently closing it', () => {
    // The safe direction: a stale calendar shows the panel on a shut market
    // (costs seconds) instead of hiding it for a whole year (costs the feature).
    expect(isHoliday('2031-01-26')).toBe(false);
    expect(hasCalendarFor(new Date('2031-01-26T06:00:00.000Z'))).toBe(false);
    expect(hasCalendarFor(new Date('2026-01-26T06:00:00.000Z'))).toBe(true);
  });
});

describe('isTradingDay', () => {
  it('accepts an ordinary weekday', () => {
    expect(isTradingDay(new Date('2026-07-27T06:00:00.000Z'))).toBe(true); // Monday
  });

  it('rejects weekends', () => {
    expect(isTradingDay(new Date('2026-08-01T06:00:00.000Z'))).toBe(false);
  });

  it('rejects a weekday holiday', () => {
    // 2026-01-26 is a Monday AND Republic Day — the case weekday-only logic misses.
    expect(istWeekday(new Date('2026-01-26T06:00:00.000Z'))).toBe(1);
    expect(isTradingDay(new Date('2026-01-26T06:00:00.000Z'))).toBe(false);
  });

  it('uses the IST day when deciding, at the zone boundary', () => {
    // 18:30Z on Sunday 2026-01-25 is Monday the 26th in IST — Republic Day.
    expect(isTradingDay(new Date('2026-01-25T18:30:00.000Z'))).toBe(false);
  });
});

describe('nextTradingDay', () => {
  it('rolls an ordinary Monday to Tuesday', () => {
    // 2026-07-27 is a Monday.
    expect(istDateKey(nextTradingDay(new Date('2026-07-27T06:00:00.000Z')))).toBe('2026-07-28');
  });

  it('is never the same day, even called at IST midnight', () => {
    expect(istDateKey(nextTradingDay(new Date('2026-07-27T00:00:00.000Z')))).not.toBe('2026-07-27');
  });

  it('skips a weekend — Friday rolls to Monday', () => {
    // 2026-07-31 is a Friday, 2026-08-01/02 are Sat/Sun.
    expect(istDateKey(nextTradingDay(new Date('2026-07-31T06:00:00.000Z')))).toBe('2026-08-03');
  });

  it('skips a weekday holiday — the day before Republic Day rolls past it to Tuesday', () => {
    // 2026-01-25 is a Sunday, 2026-01-26 (Monday) is Republic Day.
    expect(istDateKey(nextTradingDay(new Date('2026-01-24T06:00:00.000Z')))).toBe('2026-01-27');
  });

  it('lands on 00:00 IST of the resulting day, not some other hour', () => {
    const result = nextTradingDay(new Date('2026-07-27T06:00:00.000Z'));
    expect(istDateKey(result)).toBe('2026-07-28');
    // 00:00 IST == 18:30 UTC the previous calendar day.
    expect(result.toISOString()).toBe('2026-07-27T18:30:00.000Z');
  });

  it('is stable across the IST day boundary the same way istDateKey is', () => {
    // 18:29:59Z is still the 27th in IST; 18:30:00Z is already the 28th —
    // so the two instants must roll to different next-trading-days.
    const justBefore = nextTradingDay(new Date('2026-07-27T18:29:59.000Z'));
    const justAfter = nextTradingDay(new Date('2026-07-27T18:30:00.000Z'));
    expect(istDateKey(justBefore)).toBe('2026-07-28');
    expect(istDateKey(justAfter)).toBe('2026-07-29');
  });
});

describe('NSE_HOLIDAYS_2027', () => {
  it('closes every weekday the exchange named for 2027', () => {
    expect(NSE_HOLIDAYS_2027).toEqual([
      '2027-01-26',
      '2027-03-10',
      '2027-03-22',
      '2027-03-26',
      '2027-04-14',
      '2027-04-15',
      '2027-04-19',
      '2027-05-17',
      '2027-06-16',
      '2027-10-29',
    ]);
    for (const day of NSE_HOLIDAYS_2027) {
      const noon = new Date(`${day}T06:00:00.000Z`);
      expect([day, isWeekend(noon), isTradingDay(noon)]).toEqual([day, false, false]);
    }
    expect(hasCalendarFor(new Date('2027-01-04T06:00:00.000Z'))).toBe(true);
  });

  it('settles a purchase of 25 January 2027 after Republic Day', () => {
    expect(istDateKey(nextTradingDay(new Date('2027-01-25T06:00:00.000Z')))).toBe('2027-01-27');
  });
});

describe('NSE_HOLIDAYS_2026', () => {
  it('has the days the exchange really closed', () => {
    for (const closed of ['2026-01-15', '2026-05-28', '2026-09-14', '2026-11-10']) expect(isHoliday(closed), closed).toBe(true);
    // Listed by mistake until December 2026; the exchange traded on them.
    for (const open of ['2026-05-27', '2026-08-26', '2026-11-09']) expect(isHoliday(open), open).toBe(false);
  });

  it('is well-formed, sorted, and free of duplicates', () => {
    const list = [...NSE_HOLIDAYS_2026];
    expect(list.every((d) => /^2026-\d{2}-\d{2}$/.test(d))).toBe(true);
    expect(new Set(list).size).toBe(list.length);
    expect(list).toEqual([...list].sort());
  });

  it('lists no weekend dates — those are already covered by isWeekend', () => {
    const weekendEntries = NSE_HOLIDAYS_2026.filter((d) => isWeekend(new Date(`${d}T06:00:00.000Z`)));
    expect(weekendEntries).toEqual([]);
  });
});
