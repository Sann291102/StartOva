import { describe, expect, it } from 'vitest';
import { ContractExpiries, SavedChains } from './saved-chains';

const TODAY = '2026-12-25';
const AT = Date.parse('2026-12-24T10:00:00Z');
const body = (strike: number) => ({ spot: 100, strikes: [{ strike }] });

describe('ContractExpiries', () => {
  it('lists each day once, earliest first, whatever the case of the name', () => {
    const e = new ContractExpiries();
    e.add('NIFTY', new Date('2027-01-05T09:00:00Z'));
    e.add('NIFTY', new Date('2026-12-29T09:00:00Z'));
    e.add('nifty', new Date('2026-12-29T09:00:00Z'));
    e.add('BANKNIFTY', new Date('2026-12-31T09:00:00Z'));
    expect(e.list('Nifty')).toEqual(['2026-12-29', '2027-01-05']);
  });

  it('reads the same day from an IST host, a UTC host and a date without a time', () => {
    // "2026-12-29 14:30:00" on an IST host, on a UTC host; "2026-12-29 00:00:00"
    // on an IST host; "2026-12-29", which is read as UTC.
    for (const instant of ['2026-12-29T09:00:00Z', '2026-12-29T14:30:00Z', '2026-12-28T18:30:00Z', '2026-12-29T00:00:00Z']) {
      const e = new ContractExpiries();
      e.add('NIFTY', new Date(instant));
      expect(e.list('NIFTY')).toEqual(['2026-12-29']);
    }
  });

  it('knows nothing of a name without options, and skips a date it cannot read', () => {
    const e = new ContractExpiries();
    e.add('NIFTY', new Date('nonsense'));
    expect(e.list('NIFTY')).toEqual([]);
    expect(e.list('GOLDBEES')).toEqual([]);
  });
});

describe('SavedChains', () => {
  it('gives back the last chain with the time Dhan sent it', () => {
    const s = new SavedChains();
    s.put('NIFTY', '2026-12-29', body(25300), AT);
    expect(s.get('nifty', '2026-12-29', TODAY)).toEqual({ at: AT, spot: 100, strikes: [{ strike: 25300 }] });
    expect(s.get('NIFTY', '2027-01-05', TODAY)).toBeNull();
  });

  it('never lets an empty answer replace a real one', () => {
    const s = new SavedChains();
    s.put('NIFTY', '2026-12-29', body(25300), AT);
    s.put('NIFTY', '2026-12-29', { spot: null, strikes: [] }, AT + 1);
    expect(s.get('NIFTY', '2026-12-29', TODAY)?.at).toBe(AT);
  });

  it('serves a series through its expiry day and not after it', () => {
    const s = new SavedChains();
    s.put('NIFTY', '2026-12-29', body(25300), AT);
    expect(s.get('NIFTY', '2026-12-29', '2026-12-29')).not.toBeNull();
    expect(s.get('NIFTY', '2026-12-29', '2026-12-30')).toBeNull();
  });

  it('survives a restart', () => {
    const before = new SavedChains();
    before.put('NIFTY', '2026-12-29', body(25300), AT);
    const file = JSON.parse(JSON.stringify(before.takeChanges(TODAY)));
    const after = new SavedChains();
    expect(after.restore(file, TODAY, AT + 1)).toBe(1);
    expect(after.get('NIFTY', '2026-12-29', TODAY)).toEqual(before.get('NIFTY', '2026-12-29', TODAY));
    expect(after.takeChanges(TODAY)).toBeNull();
  });

  it('writes only when something changed, again after a failed write, and without expired series', () => {
    const s = new SavedChains();
    expect(s.takeChanges(TODAY)).toBeNull();
    s.put('NIFTY', '2026-12-24', body(1), AT);
    s.put('NIFTY', '2026-12-29', body(2), AT);
    expect(Object.keys(s.takeChanges(TODAY)!)).toEqual(['NIFTY|2026-12-29']);
    expect(s.takeChanges(TODAY)).toBeNull();
    s.markChanged();
    expect(s.takeChanges(TODAY)).not.toBeNull();
  });

  it('leaves out what is malformed, expired or from the future', () => {
    const s = new SavedChains();
    const ok = { at: AT, spot: null, strikes: [{ strike: 1 }] };
    const file = {
      'NIFTY|2026-12-29': ok,
      'NIFTY|2026-12-22': ok,
      'NIFTY|soon': ok,
      NIFTY: ok,
      'A|2026-12-29': null,
      'B|2026-12-29': { ...ok, at: 'yesterday' },
      'C|2026-12-29': { ...ok, at: AT * 2 },
      'D|2026-12-29': { ...ok, strikes: [] },
      'E|2026-12-29': { ...ok, strikes: [null] },
    };
    expect(s.restore(file, TODAY, AT + 1)).toBe(1);
    for (const bad of [null, 'text', 3]) expect(new SavedChains().restore(bad, TODAY, AT + 1)).toBe(0);
  });

  it('keeps the newest answers when it is full', () => {
    const s = new SavedChains(2);
    s.put('A', '2026-12-29', body(1), AT);
    s.put('B', '2026-12-29', body(1), AT);
    s.put('A', '2026-12-29', body(2), AT + 1);
    s.put('C', '2026-12-29', body(1), AT + 2);
    expect(s.get('B', '2026-12-29', TODAY)).toBeNull();
    expect(s.get('A', '2026-12-29', TODAY)?.strikes[0]?.strike).toBe(2);
  });
});
