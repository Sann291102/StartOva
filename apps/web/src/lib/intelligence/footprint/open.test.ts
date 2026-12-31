import { describe, expect, it } from 'vitest';
import { completeText, footprintHref, instrumentTitle, isFootprintKey, readFootprintAddress, savedText } from './open';

const params = (s: string) => new URLSearchParams(s);

describe('the address of an opened instrument', () => {
  it('brings the instrument and the time of the chart there and back', () => {
    const href = footprintHref('NSE_FNO:M&M-JAN2027-3025.5-CE', '15m');
    expect(readFootprintAddress(params(href.split('?')[1]!))).toEqual({ key: 'NSE_FNO:M&M-JAN2027-3025.5-CE', time: '15m' });
  });
  it('takes nothing that is no instrument, and five minutes for a time it does not know', () => {
    for (const bad of ['', 'key=', 'key=MCX:GOLD', 'key=NSE:<b>', 'key=NSE_FNO', 'key=//evil.example']) expect(readFootprintAddress(params(bad)), bad).toBeNull();
    expect(readFootprintAddress(params('key=NSE:TCS&time=3m'))).toEqual({ key: 'NSE:TCS', time: '5m' });
    expect(isFootprintKey(null)).toBe(false);
  });
});

describe('the words of an instrument', () => {
  it('names a contract as people do', () => {
    expect(instrumentTitle({ symbol: 'BANKNIFTY-JAN2027-62300-CE', underlying: 'BANKNIFTY', expiry: '2027-01-25', strike: 62300, optionType: 'CE' })).toBe('BANKNIFTY 25 Jan 2027 62,300 Call');
    expect(instrumentTitle({ symbol: 'NIFTY-JAN2027-FUT', underlying: 'NIFTY', expiry: '2027-01-25', strike: null, optionType: null })).toBe('NIFTY future, 25 Jan 2027');
    expect(instrumentTitle({ symbol: 'TCS', underlying: null })).toBe('TCS');
  });
  it('says what is saved, and that nothing is', () => {
    const at = (s: string) => Date.parse(`${s}+05:30`);
    expect(savedText(null)).toBe('Nothing of it is saved yet.');
    expect(savedText({ minutes: 1, from: at('2026-12-31T10:00:00'), to: at('2026-12-31T10:00:00') })).toBe('1 minute is saved, 31 December from 10:00 to 10:01.');
    expect(savedText({ minutes: 1200, from: at('2026-12-28T09:15:00'), to: at('2026-12-31T10:00:00') })).toBe('1,200 minutes are saved, from 28 December to 31 December.');
  });
  it('never calls a part the whole', () => {
    expect(completeText({ exchange: 1000, recorded: 994, missed: 6 })).toMatch(/^99% of today/);
    expect(completeText({ exchange: 1000, recorded: 999, missed: 1 })).toMatch(/^All of today/);
    expect(completeText({ exchange: 1000, recorded: 25, missed: 975 })).toMatch(/^2\.5% of today/);
    expect(completeText({ exchange: null, recorded: 0, missed: 0 })).toBeNull();
    expect(completeText({ exchange: 1000, recorded: 0, missed: 0 })).toBeNull();
  });
});
