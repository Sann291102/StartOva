import { describe, expect, it } from 'vitest';
import { isTradingDay } from '../calendar/nse-calendar';
import { FOOTPRINT_TIER } from './budget';
import { FootprintCatalogue } from './catalogue';
import { FIRST_FOOTPRINT_SETTINGS, REQUEST_PLACES, collects, footprintDay, moveCentres, planFootprints, readFootprintSettings, requestHoldsUntil, shareKey, shareName, type FootprintPlanInput } from './plan';
import type { FootprintInstrument } from './recorder';

const DAY = '2027-01-04';
const make = (key: string, more: Partial<FootprintInstrument>): FootprintInstrument => ({ key, exchange: key.split(':')[0] as 'NSE', symbol: key.split(':')[1]!, name: key, tickSize: 0.05, ...more });
const share = (s: string) => make(`NSE:${s}`, { instrumentType: 'EQUITY' });
const futures = (u: string, type: 'INDEX_FUT' | 'STOCK_FUT', expiries: string[]) => expiries.map((expiry) => make(`NSE_FNO:${u}-${expiry}-FUT`, { instrumentType: type, underlying: u, expiry }));
const chain = (u: string, type: 'OPTIDX' | 'OPTSTK', expiry: string, strikes: number[]) => strikes.flatMap((strike) => (['CE', 'PE'] as const).map((optionType) => make(`NSE_FNO:${u}-${expiry}-${strike}-${optionType}`, { instrumentType: type, underlying: u, expiry, strike, optionType })));
const from = (first: number, step: number, n: number) => Array.from({ length: n }, (_, i) => first + i * step);

const NIFTY = from(24_000, 50, 41);
const catalogue = new FootprintCatalogue([
  share('RELIANCE'), share('SMALL'), share('OTHER'),
  ...futures('NIFTY', 'INDEX_FUT', ['2026-12-29', '2027-01-25', '2027-02-23', '2027-03-30']),
  ...futures('RELIANCE', 'STOCK_FUT', ['2027-01-25', '2027-02-23']), ...futures('SMALL', 'STOCK_FUT', ['2027-01-25']),
  ...['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-25'].flatMap((e) => chain('NIFTY', 'OPTIDX', e, NIFTY)),
  ...chain('RELIANCE', 'OPTSTK', '2027-01-25', from(1_300, 20, 21)), ...chain('SMALL', 'OPTSTK', '2027-01-25', from(80, 5, 21)),
]);
const settings = { ...FIRST_FOOTPRINT_SETTINGS, shareList: ['RELIANCE'], indexStrikes: 2, indexExpiries: 2, stockStrikes: 1 };
const centres = new Map([['NIFTY', 25_012], ['RELIANCE', 1_502], ['SMALL', 131]]);
const plan = (more: Partial<FootprintPlanInput<FootprintInstrument>> = {}) => planFootprints({ catalogue, settings, day: DAY, centres, limit: 5_000, headroom: 150, external: 3_000, ...more });
const keys = (p: ReturnType<typeof plan>, tier?: number) => p.collect.filter((i) => tier === undefined || i.priorityTier === tier).map((i) => i.key.split(':')[1]!);
/** A connection with room for `n` footprints beside the places kept for requests. */
const room = (n: number) => ({ limit: n + REQUEST_PLACES, headroom: 0, external: 0 });

describe('what is collected, and in which order', () => {
  it('begins with the futures, then options of the index, then of the stocks, and shares last', () => {
    const p = plan();
    expect(keys(p, FOOTPRINT_TIER.INDEX_FUTURES)).toEqual(['NIFTY-2027-01-25-FUT', 'NIFTY-2027-02-23-FUT']);
    expect(keys(p, FOOTPRINT_TIER.STOCK_FUTURES)).toEqual(['RELIANCE-2027-01-25-FUT', 'SMALL-2027-01-25-FUT']);
    expect(p.collect.map((i) => i.priorityTier)).toEqual([...p.collect.map((i) => i.priorityTier)].sort());
    expect(p.collect[p.collect.length - 1]!.key).toBe('NSE:RELIANCE');
    expect(p.noRoom).toEqual([]);
  });

  it('takes calls and puts, several strikes and several expiries, and not only at the price', () => {
    const near = keys(plan(), FOOTPRINT_TIER.INDEX_OPTIONS), later = keys(plan(), FOOTPRINT_TIER.LATER_INDEX_OPTIONS);
    expect([...near].sort()).toEqual([24_900, 24_950, 25_000, 25_050, 25_100].flatMap((k) => [`NIFTY-2027-01-05-${k}-CE`, `NIFTY-2027-01-05-${k}-PE`]));
    expect(near.slice(0, 2)).toEqual(['NIFTY-2027-01-05-25000-CE', 'NIFTY-2027-01-05-25000-PE']);
    expect(later).toHaveLength(10);
    expect(later.every((k) => k.includes('2027-01-12'))).toBe(true);
    expect(keys(plan(), FOOTPRINT_TIER.STOCK_OPTIONS)).toHaveLength(12);
  });

  it('collects shares of the list only', () => {
    expect(keys(plan()).filter((k) => ['RELIANCE', 'SMALL', 'OTHER'].includes(k))).toEqual(['RELIANCE']);
    expect(keys(plan({ settings: { ...settings, shareList: ['OTHER', 'NOTHERE'] } }), FOOTPRINT_TIER.SHARES)).toEqual(['OTHER']);
    expect(plan({ settings: { ...settings, shareList: ['NOTHERE'] } }).missing.map((m) => m.key)).toContain('NSE:NOTHERE');
  });

  it('collects the stocks of the stage beside the list, each one once, and only while shares are on', () => {
    const shares = (more: Partial<FootprintPlanInput<FootprintInstrument>>) => keys(plan(more), FOOTPRINT_TIER.SHARES);
    expect(shares({ stage: ['SMALL', 'RELIANCE'] })).toEqual(['RELIANCE', 'SMALL']);
    expect(shares({ stage: ['SMALL'], settings: { ...settings, shareList: [] } })).toEqual(['SMALL']);
    expect(shares({ stage: ['SMALL'], settings: { ...settings, shares: false } })).toEqual([]);
    expect(plan({ stage: ['NOTHERE'] }).missing.map((m) => m.key)).toContain('NSE:NOTHERE');
  });

  it('has a switch for each kind, and one does not touch the others', () => {
    const kinds = (s: Partial<typeof settings>) => [...new Set(plan({ settings: { ...settings, ...s } }).collect.map((i) => i.instrumentType))].sort();
    expect(kinds({ shares: false })).toEqual(['INDEX_FUT', 'OPTIDX', 'OPTSTK', 'STOCK_FUT']);
    expect(kinds({ options: false })).toEqual(['EQUITY', 'INDEX_FUT', 'STOCK_FUT']);
    expect(kinds({ futures: false, options: false })).toEqual(['EQUITY']);
    expect(collects({ ...settings, options: false }, { key: 'x', instrumentType: 'OPTIDX' })).toBe(false);
    expect(collects(settings, share('SMALL'))).toBe(false);
    expect(collects(settings, share('SMALL'), ['SMALL'])).toBe(true);
    expect(collects({ ...settings, shares: false }, share('SMALL'), ['SMALL'])).toBe(false);
  });

  it('when the room ends, what is farthest from the price of the last step is left out, and is named', () => {
    // 2 + 2 futures, 10 + 10 options of the index: 24. Room for 4 of the 12 stock options and for no share.
    const p = plan(room(28));
    expect(p.collect).toHaveLength(28);
    expect(keys(p, FOOTPRINT_TIER.STOCK_OPTIONS).sort()).toEqual(['RELIANCE-2027-01-25-1500-CE', 'RELIANCE-2027-01-25-1500-PE', 'SMALL-2027-01-25-130-CE', 'SMALL-2027-01-25-130-PE']);
    expect(p.noRoom).toHaveLength(9);
    expect(p.noRoom[0]!.reason).toContain('No room');
    expect(p.noRoom.map((n) => n.item.key)).toContain('NSE:RELIANCE');
  });

  it('a share that is on the connection for its price takes no place', () => {
    const p = plan({ ...room(28), free: (i) => i.instrumentType === 'EQUITY' });
    expect(p.collect).toHaveLength(29);
    expect(keys(p)).toContain('RELIANCE');
  });

  it('never goes over the connection', () => {
    for (const external of [0, 3_041, 4_845, 4_850, 6_000]) {
      const p = plan({ external });
      expect(p.collect.length + external).toBeLessThanOrEqual(Math.max(external, 4_850));
    }
  });

  it('leaves out a contract that has ended, and moves on to the next expiry by itself', () => {
    expect(keys(plan()).some((k) => k.includes('2026-12-29'))).toBe(false);
    expect(keys(plan({ day: '2027-01-06' }), FOOTPRINT_TIER.INDEX_OPTIONS).every((k) => k.includes('2027-01-12'))).toBe(true);
  });

  it('guesses no strike without a price, and says so', () => {
    const p = plan({ centres: new Map() });
    expect(p.collect.some((i) => i.optionType)).toBe(false);
    expect(p.missing.find((m) => m.key === 'NIFTY options')?.reason).toContain('no price of NIFTY');
    expect(p.missing.find((m) => m.key === 'SENSEX options')?.reason).toContain('lists no option of SENSEX');
  });
});

describe('what people open', () => {
  const far = 'NSE_FNO:NIFTY-2027-01-25-26000-CE';
  it('comes right after the futures, also when the ladder is full', () => {
    const p = plan({ ...room(4), requested: [far] });
    expect(p.collect.find((i) => i.key === far)?.priorityTier).toBe(FOOTPRINT_TIER.REQUESTED);
  });
  it('and a chain somebody looks at take the places kept for people before they take one from the ladder', () => {
    const n = (more: Partial<FootprintPlanInput<FootprintInstrument>>) => { const p = plan({ ...room(28), ...more }); return [p.collect.length, p.noRoom.length]; };
    expect(n({})).toEqual([28, 9]);
    expect(n({ viewed: 100 })).toEqual([28, 9]);
    expect(n({ viewed: REQUEST_PLACES })).toEqual([28, 9]);
    // One request more is one contract more; the ladder keeps its own.
    expect(n({ viewed: 100, requested: [far] })).toEqual([29, 9]);
    // Only beyond those places the last step gives way.
    expect(n({ viewed: REQUEST_PLACES + 5 })).toEqual([23, 14]);
  });
  it('cannot switch on a kind that is off, or a share that is not on the list', () => {
    expect(keys(plan({ requested: [far, 'NSE:OTHER', 'NSE:NOTHERE'], settings: { ...settings, options: false } }))).not.toContain('NIFTY-2027-01-25-26000-CE');
    expect(keys(plan({ requested: ['NSE:OTHER'] }))).not.toContain('OTHER');
  });
});

describe('within one day', () => {
  const held = (p: ReturnType<typeof plan>) => new Map(p.collect.map((i) => [i.key, i.priorityTier]));
  it('strikes are added when the price moves, and none is dropped', () => {
    const before = plan(), after = plan({ centres: new Map([...centres, ['NIFTY', 25_210]]), held: held(before) });
    const now = new Set(after.collect.map((i) => i.key));
    expect(before.collect.every((i) => now.has(i.key))).toBe(true);
    expect(now.has('NSE_FNO:NIFTY-2027-01-05-25300-CE')).toBe(true);
    expect(after.collect.length).toBeGreaterThan(before.collect.length);
  });
  it('only when an earlier step needs the place, the last step gives one', () => {
    const before = plan(room(28)), after = plan({ ...room(28), centres: new Map([...centres, ['NIFTY', 25_060]]), held: held(before) });
    expect(after.collect).toHaveLength(28);
    const lost = before.collect.filter((i) => !after.collect.some((j) => j.key === i.key));
    expect(lost).toHaveLength(4);
    expect(lost.every((i) => i.priorityTier === FOOTPRINT_TIER.STOCK_OPTIONS)).toBe(true);
  });
  it('the middle follows the price by whole strikes only', () => {
    const c = new Map<string, number>();
    expect(moveCentres(c, new Map([['NIFTY', 25_012]]), catalogue, DAY)).toBe(true);
    expect(moveCentres(c, new Map([['NIFTY', 25_055]]), catalogue, DAY)).toBe(false);
    expect(moveCentres(c, new Map([['NIFTY', 25_063]]), catalogue, DAY)).toBe(true);
    expect(c.get('NIFTY')).toBe(25_063);
    expect(moveCentres(c, new Map([['NIFTY', 0], ['GOLD', 5]]), catalogue, DAY)).toBe(false);
  });
});

describe('the settings of the operator', () => {
  it('fall back where they are missing, wrong or out of range', () => {
    expect(readFootprintSettings(null)).toEqual(FIRST_FOOTPRINT_SETTINGS);
    expect(readFootprintSettings({ options: 'yes', indexStrikes: 900, stockStrikes: 1.5, shares: false })).toEqual({ ...FIRST_FOOTPRINT_SETTINGS, shares: false });
    expect(readFootprintSettings({ shareList: ['tcs', 'NSE:TCS', 'BSE:INFY', '<b>', 7, '*'] }).shareList).toEqual(['TCS', 'BSE:INFY']);
  });
  it('an empty list is a choice, not a missing one', () => expect(readFootprintSettings({ shareList: [] }).shareList).toEqual([]));
  it('a name is one share of one exchange', () => {
    expect(shareName(' m&m ')).toBe('M&M');
    expect(shareName('ALL SHARES')).toBeNull();
    expect([shareKey('TCS'), shareKey('BSE:TCS')]).toEqual(['NSE:TCS', 'BSE:TCS']);
  });
});

describe('the day', () => {
  const at = (s: string) => Date.parse(`${s}+05:30`);
  it('is tomorrow after the close, so that the next expiry is ready in the evening', () => {
    expect(footprintDay(at('2027-01-05T08:00:00'))).toBe('2027-01-05');
    expect(footprintDay(at('2027-01-05T15:29:00'))).toBe('2027-01-05');
    expect(footprintDay(at('2027-01-05T15:30:00'))).toBe('2027-01-06');
    expect(footprintDay(at('2027-01-05T00:10:00'))).toBe('2027-01-05');
  });
  it('a request holds to the end of its session, or of the next one', () => {
    expect(requestHoldsUntil(at('2027-01-05T11:00:00'), isTradingDay)).toBe(at('2027-01-05T15:30:00'));
    expect(requestHoldsUntil(at('2027-01-08T18:00:00'), isTradingDay)).toBe(at('2027-01-11T15:30:00'));
    expect(requestHoldsUntil(at('2027-01-05T07:00:00'), () => false)).toBeGreaterThan(at('2027-02-01T00:00:00'));
  });
});
