import { beforeEach, describe, expect, it } from 'vitest';
import { FootprintCatalogue } from './catalogue';
import { FootprintCollector, VIEW_PLACES, type FootprintWishes } from './collector';
import { FIRST_FOOTPRINT_SETTINGS } from './plan';
import { FootprintRecorder, type FootprintInstrument } from './recorder';

const at = (s: string) => Date.parse(`${s}+05:30`);
const make = (symbol: string, more: Partial<FootprintInstrument>): FootprintInstrument => ({ key: `${more.instrumentType === 'EQUITY' ? 'NSE' : 'NSE_FNO'}:${symbol}`, exchange: more.instrumentType === 'EQUITY' ? 'NSE' : 'NSE_FNO', symbol, name: symbol, tickSize: 0.05, ...more });
const legs = (u: string, expiry: string, strikes: number[]) => strikes.flatMap((strike) => (['CE', 'PE'] as const).map((optionType) => make(`${u}-${expiry}-${strike}-${optionType}`, { instrumentType: 'OPTIDX', underlying: u, expiry, strike, optionType })));
const STRIKES = Array.from({ length: 41 }, (_, i) => 24_000 + i * 50);
const catalogue = new FootprintCatalogue([
  make('TCS', { instrumentType: 'EQUITY' }), make('INFY', { instrumentType: 'EQUITY' }),
  make('NIFTY-JAN-FUT', { instrumentType: 'INDEX_FUT', underlying: 'NIFTY', expiry: '2027-01-25' }), make('NIFTY-FEB-FUT', { instrumentType: 'INDEX_FUT', underlying: 'NIFTY', expiry: '2027-02-23' }),
  make('TCS-JAN-FUT', { instrumentType: 'STOCK_FUT', underlying: 'TCS', expiry: '2027-01-25' }),
  ...legs('NIFTY', '2027-01-05', STRIKES), ...legs('NIFTY', '2027-01-12', STRIKES),
]);
const FAR = 'NSE_FNO:NIFTY-2027-01-12-26000-CE';
const leg = (key: string) => catalogue.get(key)!;

let now: number, open: boolean, price: number, wishes: FootprintWishes, line: string[], refuse: boolean, down: boolean;
let recorder: FootprintRecorder, c: FootprintCollector<FootprintInstrument>;
const start = async (more: { limit?: number; external?: number; stage?: string[]; free?: (i: FootprintInstrument) => boolean } = {}) => {
  recorder = new FootprintRecorder({ keys: [], store: { load: async () => [], save: async () => undefined }, now: () => now, log: () => undefined });
  await recorder.load();
  c = new FootprintCollector({ catalogue, recorder, now: () => now, marketOpen: () => open, prices: () => new Map([['NIFTY', price]]), external: 0, free: () => false, limit: 1_000, headroom: 0, wishes: async () => { if (down) throw new Error('database is down'); return wishes; }, log: () => undefined, ...more });
  await c.refresh();
  c.connect({
    add: async (items) => { if (refuse) throw new Error('over the limit'); line.push(...items.map((i) => `+${i.key}`)); },
    release: async (items) => { line.push(...items.map((i) => `-${i.key}`)); },
  });
};
const trade = (key: string) => [1, 2].forEach((n) => recorder.push({ key, price: 10, dayVolume: n * 65, bid: 9.95, ask: 10, tradedAt: now }));

beforeEach(() => {
  now = at('2027-01-04T10:00:00'); open = true; price = 25_010; line = []; refuse = false; down = false;
  wishes = { settings: { ...FIRST_FOOTPRINT_SETTINGS, shareList: ['TCS'], indexStrikes: 1, indexExpiries: 1 }, requested: [] };
});

describe('the connection follows the plan', () => {
  it('begins with the whole plan, and then sends the difference only', async () => {
    await start();
    expect(c.items.map((i) => i.symbol)).toEqual(['NIFTY-JAN-FUT', 'NIFTY-FEB-FUT', 'TCS-JAN-FUT', 'NIFTY-2027-01-05-25000-CE', 'NIFTY-2027-01-05-25000-PE', 'NIFTY-2027-01-05-24950-CE', 'NIFTY-2027-01-05-24950-PE', 'NIFTY-2027-01-05-25050-CE', 'NIFTY-2027-01-05-25050-PE', 'TCS']);
    await c.refresh();
    expect(line).toEqual([]);
    price = 25_062; await c.refresh();
    expect(line).toEqual(['+NSE_FNO:NIFTY-2027-01-05-25100-CE', '+NSE_FNO:NIFTY-2027-01-05-25100-PE']);
  });

  it('never asks for one contract twice', async () => {
    await start();
    wishes = { ...wishes, requested: [FAR] };
    await Promise.all([c.refresh(), c.refresh(), c.refresh()]);
    await c.refresh();
    expect(line).toEqual([`+${FAR}`]);
  });

  it('a new day drops what has ended and takes the next expiry', async () => {
    await start();
    // The last trades of a contract that ends today still arrive.
    now = at('2027-01-05T15:31:00'); await c.refresh();
    expect(line).toEqual([]);
    now = at('2027-01-05T15:36:00'); await c.refresh();
    expect(line.filter((l) => l.startsWith('-')).every((l) => l.includes('2027-01-05'))).toBe(true);
    expect(line.filter((l) => l.startsWith('+')).every((l) => l.includes('2027-01-12'))).toBe(true);
    // Places are given back before new ones are asked for.
    expect(line.findIndex((l) => l.startsWith('+'))).toBeGreaterThan(line.length / 2 - 1);
  });

  it('a switch of the operator works at once, and shares do not touch F&O', async () => {
    await start();
    wishes = { ...wishes, settings: { ...wishes.settings, shares: false } }; await c.refresh();
    expect(line).toEqual(['-NSE:TCS']);
    wishes = { ...wishes, settings: { ...wishes.settings, options: false } }; await c.refresh();
    expect(c.items.map((i) => i.instrumentType)).toEqual(['INDEX_FUT', 'INDEX_FUT', 'STOCK_FUT']);
  });

  it('a share taken off the list costs no option its record, also not one the price has left behind', async () => {
    await start();
    price = 25_062; await c.refresh();
    const left = 'NSE_FNO:NIFTY-2027-01-05-24950-CE';
    line = []; wishes = { ...wishes, settings: { ...wishes.settings, shareList: [] } }; await c.refresh();
    expect(line).toEqual(['-NSE:TCS']);
    expect(c.has(left)).toBe(true);
    // A new breadth is a new plan: it begins at the price of now.
    wishes = { ...wishes, settings: { ...wishes.settings, indexStrikes: 2 } }; await c.refresh();
    expect(c.has(left)).toBe(true);
    wishes = { ...wishes, settings: { ...wishes.settings, indexStrikes: 1 } }; await c.refresh();
    expect(c.has(left)).toBe(false);
  });

  it('what is written during a run is read right after it', async () => {
    await start();
    const running = c.refresh();
    wishes = { ...wishes, requested: [FAR] };
    await Promise.all([running, c.refresh()]);
    expect(c.has(FAR)).toBe(true);
  });

  it('a refusal is counted, told in plain words, and tried again', async () => {
    await start();
    refuse = true; wishes = { ...wishes, requested: [FAR] }; await c.refresh();
    expect(c.has(FAR)).toBe(false);
    expect(recorder.hasKey(FAR)).toBe(false);
    expect(c.health().fault).toMatchObject({ count: 1, what: expect.stringContaining('1 contracts could not be asked for') });
    expect(JSON.stringify(c.health())).not.toContain('over the limit');
    refuse = false; await c.refresh();
    expect(line).toEqual([`+${FAR}`]);
    expect(recorder.hasKey(FAR)).toBe(true);
  });

  it('goes on as before while the wishes cannot be read', async () => {
    await start();
    const before = c.items.length;
    down = true; await c.refresh();
    expect(c.items).toHaveLength(before);
    expect(c.health().fault?.what).toContain('cannot be read');
  });
});

describe('one instrument', () => {
  it('says that opening it would start it, then that it is asked for, then that it records', async () => {
    await start();
    const stand = () => { const f = c.find({ key: FAR }); if (!f.ok) throw new Error(f.reason); return f.item; };
    expect(stand()).toMatchObject({ collected: false, canStart: true, coverageState: 'NOT_COLLECTED' });
    wishes = { ...wishes, requested: [FAR] }; await c.refresh();
    expect(stand()).toMatchObject({ collected: true, canStart: false, coverageState: 'SUBSCRIBED_NO_TICKS' });
    trade(FAR);
    expect(stand()).toMatchObject({ coverageState: 'RECORDING', volume: { exchange: 130, recorded: 65 } });
  });
  it('a share that is not on the list cannot be started, and its future is named', async () => {
    await start();
    expect(c.find({ symbol: 'INFY' })).toMatchObject({ ok: true, item: { collected: false, canStart: false, coverageReason: expect.stringContaining('chosen list') }, future: null });
    wishes = { ...wishes, settings: { ...wishes.settings, shareList: [] } }; await c.refresh();
    expect(c.find({ symbol: 'TCS' })).toMatchObject({ ok: true, item: { canStart: false }, future: { key: 'NSE_FNO:TCS-JAN-FUT' } });
  });
  it('a stock of the stage is collected whatever the saved list says, and takes nothing from F&O', async () => {
    const free = (i: FootprintInstrument) => i.instrumentType === 'EQUITY';
    // Less room than the plan wants, so that a place taken by a share would show.
    await start({ limit: 155, free });
    const before = c.health();
    await start({ limit: 155, free, stage: ['INFY', 'TCS'] });
    const after = c.health();
    expect(before.kinds.OPTION.noRoom).toBeGreaterThan(0);
    expect([after.kinds.OPTION, after.kinds.FUTURE, after.connection.footprints]).toEqual([before.kinds.OPTION, before.kinds.FUTURE, before.connection.footprints]);
    expect([before.kinds.SHARE.active, after.kinds.SHARE.active]).toEqual([1, 2]);
    expect(c.find({ symbol: 'INFY' })).toMatchObject({ ok: true, item: { collected: true, coverageState: 'SUBSCRIBED_NO_TICKS' } });
    // The list of the operator stays their own: it is what is saved with their next change.
    expect(after.settings.shareList).toEqual(['TCS']);
    expect(after.shares.map((s) => s.name)).toEqual(['TCS']);
    expect(after.stage).toEqual(['INFY', 'TCS']);
    wishes = { ...wishes, settings: { ...wishes.settings, shareList: [] } }; await c.refresh();
    expect(c.has('NSE:TCS')).toBe(true);
    wishes = { ...wishes, settings: { ...wishes.settings, shares: false } }; await c.refresh();
    expect(c.find({ symbol: 'INFY' })).toMatchObject({ ok: true, item: { collected: false, canStart: false, coverageReason: 'The collection of shares is switched off at the moment.' } });
  });
  it('a kind that is switched off says so', async () => {
    wishes = { ...wishes, settings: { ...wishes.settings, options: false } }; await start();
    expect(c.find({ key: FAR })).toMatchObject({ ok: true, item: { canStart: false, coverageReason: 'The collection of options is switched off at the moment.' } });
  });
  it('in a closed market nothing pretends to record', async () => {
    open = false; await start();
    expect(c.find({ symbol: 'NIFTY' })).toMatchObject({ ok: true, insteadOfIndex: true, item: { symbol: 'NIFTY-JAN-FUT', coverageState: 'MARKET_CLOSED' } });
  });
  it('a search shows how each result stands', async () => {
    await start();
    expect(c.search({ kind: 'OPTION', words: 'nifty 25,050 ce' }).items.map((i) => [i.expiry, i.collected])).toEqual([['2027-01-05', true], ['2027-01-12', false]]);
  });
});

describe('an option chain somebody looks at', () => {
  it('asks only for what is not there, and gives back only what the plan does not need', async () => {
    await start();
    const planned = leg('NSE_FNO:NIFTY-2027-01-05-25000-CE');
    expect(c.view([planned, leg(FAR)])).toEqual({ ask: [leg(FAR)], refused: [] });
    expect(c.view([planned, leg(FAR)]).ask).toEqual([]);
    expect(c.unview([planned.key, FAR]).map((i) => i.key)).toEqual([FAR]);
    expect(c.has(planned.key)).toBe(true);
    expect(c.has(FAR)).toBe(false);
  });
  it('costs no other contract its place, also on a full connection', async () => {
    await start({ limit: 155 });
    const before = c.items.map((i) => i.key);
    expect(c.view([leg(FAR), leg('NSE_FNO:NIFTY-2027-01-12-26000-PE')]).ask).toHaveLength(2);
    await c.refresh();
    expect(before.every((k) => c.has(k))).toBe(true);
    expect(line.filter((l) => l.startsWith('-'))).toEqual([]);
  });
  it('a contract the plan drops goes on while it is looked at', async () => {
    wishes = { ...wishes, requested: [FAR] }; await start();
    c.view([leg(FAR)]);
    wishes = { settings: { ...wishes.settings, indexStrikes: 2 }, requested: [] }; await c.refresh();
    expect(line).not.toContain(`-${FAR}`);
    expect(c.has(FAR)).toBe(true);
    expect(recorder.hasKey(FAR)).toBe(true);
    expect(c.unview([FAR])).toHaveLength(1);
  });
  it('has its own limit, and the connection its own', async () => {
    await start({ limit: 100_000 });
    const all = [...legs('X', '2027-01-05', Array.from({ length: 150 }, (_, i) => i + 1))];
    expect(c.view(all)).toMatchObject({ ask: { length: VIEW_PLACES }, refused: { length: 100 } });
    await start({ limit: 200, external: 195 });
    expect(c.view(all).ask.length).toBeLessThanOrEqual(5);
  });
});

describe('the numbers for an operator', () => {
  it('counts what is wanted, asked for, recording and silent, for each kind', async () => {
    await start({ external: 0 });
    trade('NSE_FNO:NIFTY-JAN-FUT');
    const h = c.health();
    expect(h.kinds.FUTURE).toEqual({ wanted: 3, active: 3, recording: 1, silent: 2, noRoom: 0, missing: 5 });
    expect(h.kinds.OPTION).toMatchObject({ wanted: 6, active: 6, recording: 0 });
    expect(h.kinds.SHARE).toMatchObject({ wanted: 1, active: 1 });
    expect(h.volume).toMatchObject({ exchange: 130, recorded: 65 });
    expect(h.lastTradeAt).toBe(now);
    expect(h.shares).toEqual([{ name: 'TCS', listed: true, fno: true, recording: false }]);
  });
  it('names what has no room, and never counts it as collected', async () => {
    // 150 places are kept for requests, 5 are left.
    await start({ limit: 155 });
    const h = c.health();
    expect(h.kinds.OPTION).toMatchObject({ wanted: 6, active: 2, noRoom: 4 });
    const s = c.snapshot('test', { state: 'UNSUBSCRIBED_BUDGET', q: 'nifty 25,050' });
    expect(s.items.map((i) => i.symbol)).toEqual(['NIFTY-2027-01-05-25050-CE', 'NIFTY-2027-01-05-25050-PE']);
    expect(s.totals.subscribed).toBe(5);
  });
});
