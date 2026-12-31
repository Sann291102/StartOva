import { describe, expect, it } from 'vitest';
import { FEED_CODE, parseFrame } from './dhan-binary-parser';
import { parseScripMaster } from './dhan-scrip-master';
import { checkDhanProfile, dhanFootprintCatalogue, dhanFootprintTick, dhanUnderlying } from './dhan-footprint';

const NOW = new Date('2026-12-24T10:00:05+05:30');

/** A Full packet (code 8, 162 bytes) laid out as Dhan documents it. */
function full(o: { id: number; segment: number; ltp: number; volume: number; bid: number; ask: number; at: string }): Buffer {
  const b = Buffer.alloc(162);
  b.writeUInt8(FEED_CODE.FULL, 0); b.writeInt16LE(162, 1); b.writeUInt8(o.segment, 3); b.writeInt32LE(o.id, 4);
  b.writeFloatLE(o.ltp, 8); b.writeInt16LE(10, 12); b.writeInt32LE(Date.parse(o.at) / 1000, 14); b.writeInt32LE(o.volume, 22);
  b.writeInt32LE(500, 62); b.writeInt32LE(400, 66); b.writeFloatLE(o.bid, 74); b.writeFloatLE(o.ask, 78);
  return b;
}
const HEAD = 'SEM_EXM_EXCH_ID,SEM_SEGMENT,SEM_SMST_SECURITY_ID,SEM_INSTRUMENT_NAME,SEM_EXPIRY_CODE,SEM_TRADING_SYMBOL,SEM_LOT_UNITS,SEM_CUSTOM_SYMBOL,SEM_EXPIRY_DATE,SEM_STRIKE_PRICE,SEM_OPTION_TYPE,SEM_TICK_SIZE,SEM_EXPIRY_FLAG,SEM_EXCH_INSTRUMENT_TYPE,SEM_SERIES,SM_SYMBOL_NAME';
const rows = parseScripMaster([HEAD,
  'NSE,E,2885,EQUITY,0,ALPHA,1.0,Alpha Industries,,,,10.0000,NA,ES,EQ,ALPHA INDUSTRIES LTD',
  'BSE,E,500325,EQUITY,0,ALPHA,1.0,Alpha Industries,,,,5.0000,NA,ES,A,ALPHA INDUSTRIES LTD.',
  'BSE,E,900001,EQUITY,0,ALPHA,1.0,Alpha bond,,,,1.0000,NA,DEB,F,ALPHA BOND',
  'NSE,E,77,EQUITY,0,BETA,1.0,Beta,,,,5.0000,NA,ES,EQ,BETA LTD',
].join('\n')).rows;

describe('Dhan as a footprint source', () => {
  const catalogue = dhanFootprintCatalogue(rows);
  const keys = new Map(['NSE:ALPHA', 'BSE:ALPHA'].map((k) => catalogue.get(k)!).map((i) => [`${i.exchangeSegment}:${i.securityId}`, i.key]));
  const read = (b: Buffer) => parseFrame(b, NOW).map((p) => (p.kind === 'tick' ? dhanFootprintTick(p.tick, keys) : null));

  it('reads price, day volume, quote and trade time out of a Full packet', () => {
    const [t] = read(full({ id: 2885, segment: 1, ltp: 1431.2, volume: 5_120_000, bid: 1431.1, ask: 1431.2, at: '2026-12-24T10:00:04+05:30' }));
    expect(t).toEqual({ key: 'NSE:ALPHA', price: 1431.2, dayVolume: 5_120_000, bid: 1431.1, ask: 1431.2, tradedAt: Date.parse('2026-12-24T10:00:04+05:30') });
  });

  it('knows BSE from NSE by the segment, for two packets in one frame', () => {
    const at = '2026-12-24T10:00:04+05:30';
    expect(read(Buffer.concat([full({ id: 2885, segment: 1, ltp: 10, volume: 5, bid: 9, ask: 10, at }), full({ id: 500325, segment: 4, ltp: 10.05, volume: 2, bid: 9, ask: 11, at })])).map((t) => t?.key)).toEqual(['NSE:ALPHA', 'BSE:ALPHA']);
  });

  it('an empty side of the book is absent, never a price of zero', () => {
    const [t] = read(full({ id: 2885, segment: 1, ltp: 110, volume: 5, bid: 110, ask: 0, at: '2026-12-24T10:00:04+05:30' }));
    expect(t).toMatchObject({ bid: 110, ask: undefined });
  });

  it('takes nothing from a packet without a quote, or of another stock', () => {
    const prev = Buffer.alloc(16); prev.writeUInt8(FEED_CODE.PREV_CLOSE, 0); prev.writeInt16LE(16, 1); prev.writeUInt8(1, 3); prev.writeInt32LE(2885, 4); prev.writeFloatLE(100, 8);
    expect(read(prev)).toEqual([null]);
    expect(read(full({ id: 9, segment: 1, ltp: 10, volume: 5, bid: 9, ask: 10, at: '2026-12-24T10:00:04+05:30' }))).toEqual([null]);
  });
});

describe('Dhan\'s list as a catalogue', () => {
  const contract = (exchange: 'NSE' | 'BSE', id: number, instrument: string, symbol: string, expiry: string, strike = 0, side = 'XX', flag = 'M') => `${exchange},D,${id},${instrument},0,${symbol},65.0,${symbol} name,${expiry} 14:30:00,${strike}.00000,${side},5.0000,${flag},OP,,`;
  const list = (...lines: string[]) => dhanFootprintCatalogue(parseScripMaster([HEAD, ...lines].join('\n')).rows);
  const DAY = '2026-12-31';

  it('holds the shares of both exchanges, with the price step in rupees, and no bond', () => {
    const c = dhanFootprintCatalogue(rows);
    expect(c.size).toBe(3);
    expect(c.get('NSE:ALPHA')).toEqual({ key: 'NSE:ALPHA', exchange: 'NSE', symbol: 'ALPHA', name: 'Alpha Industries', tickSize: 0.1, exchangeSegment: 'NSE_EQ', securityId: '2885', instrumentType: 'EQUITY' });
    expect(c.get('BSE:ALPHA')).toMatchObject({ tickSize: 0.05, securityId: '500325' });
  });

  it('four weekly contracts of one name become four contracts', () => {
    const same = 'NIFTY-Jan2027-25000-CE';
    const c = list(contract('NSE', 1, 'OPTIDX', same, '2027-01-05', 25000, 'CE', 'W'), contract('NSE', 2, 'OPTIDX', same, '2027-01-12', 25000, 'CE', 'W'), contract('NSE', 3, 'OPTIDX', same, '2027-01-19', 25000, 'CE', 'W'), contract('NSE', 4, 'OPTIDX', same, '2027-01-25', 25000, 'CE', 'M'));
    expect(c.size).toBe(4);
    expect(c.expiriesOf('NIFTY', DAY)).toHaveLength(4);
    expect(c.get('NSE_FNO:NIFTY-12JAN2027-25000-CE')).toMatchObject({ securityId: '2', expiry: '2027-01-12' });
    // The monthly one is dated too: under the old name its record would go on from that of a weekly one.
    expect(c.get('NSE_FNO:NIFTY-25JAN2027-25000-CE')).toMatchObject({ securityId: '4' });
    expect(c.get('NSE_FNO:NIFTY-JAN2027-25000-CE')).toBeUndefined();
  });

  it('a contract whose name is its own keeps it, and with it what was recorded before', () => {
    const c = list(contract('NSE', 1, 'OPTIDX', 'BANKNIFTY-Jan2027-62300-CE', '2027-01-25', 62300, 'CE'), contract('NSE', 2, 'OPTIDX', 'BANKNIFTY-Feb2027-62300-CE', '2027-02-23', 62300, 'CE'));
    expect(c.get('NSE_FNO:BANKNIFTY-JAN2027-62300-CE')).toMatchObject({ strike: 62300, optionType: 'CE', expiry: '2027-01-25', underlying: 'BANKNIFTY' });
  });

  it('takes the contracts of a stock from NSE, also when those of BSE end earlier', () => {
    const c = list(
      contract('BSE', 1, 'OPTSTK', 'HDFCBANK-Dec2026-1700-CE', '2026-12-31', 1700, 'CE'), contract('BSE', 2, 'FUTSTK', 'HDFCBANK-Dec2026-FUT', '2026-12-31'),
      contract('NSE', 3, 'OPTSTK', 'HDFCBANK-Jan2027-1700-CE', '2027-01-25', 1700, 'CE'), contract('NSE', 4, 'FUTSTK', 'HDFCBANK-Jan2027-FUT', '2027-01-25'),
      contract('BSE', 5, 'OPTIDX', 'SENSEX-Dec2026-81500-CE', '2026-12-31', 81500, 'CE'),
    );
    expect(c.expiriesOf('HDFCBANK', DAY)).toEqual(['2027-01-25']);
    expect(c.futuresOf('HDFCBANK', DAY).map((f) => [f.exchange, f.instrumentType, f.securityId])).toEqual([['NSE_FNO', 'STOCK_FUT', '4']]);
    // An index of BSE has its contracts there and nowhere else.
    expect(c.option('SENSEX', '2026-12-31', 81500, 'CE')?.exchange).toBe('BSE_FNO');
  });

  it('knows a stock with a hyphen in its name', () => {
    expect(dhanUnderlying({ tradingSymbol: 'BAJAJ-AUTO-Jan2027-9800-CE' })).toBe('BAJAJ-AUTO');
    expect(dhanUnderlying({ tradingSymbol: 'M&M-Jan2027-FUT' })).toBe('M&M');
    expect(dhanUnderlying({ tradingSymbol: 'SOMETHING ELSE', underlyingSymbol: 'nifty' })).toBe('NIFTY');
    expect(dhanUnderlying({ tradingSymbol: 'SOMETHING ELSE' })).toBeNull();
    expect(list(contract('NSE', 1, 'OPTSTK', 'BAJAJ-AUTO-Jan2027-9800-CE', '2027-01-25', 9800, 'CE')).expiriesOf('BAJAJ-AUTO', DAY)).toEqual(['2027-01-25']);
  });

  it('leaves out what the exchange lists to test its own systems', () => {
    expect(list(contract('NSE', 1, 'FUTSTK', '011NSETEST-Nov2036-FUT', '2036-11-27')).size).toBe(0);
  });
});

describe('a Full packet of a contract', () => {
  it('forwards openInterest from FULL packets for F&O contracts', () => {
    const oiBuf = Buffer.alloc(162);
    oiBuf.writeUInt8(FEED_CODE.FULL, 0);
    oiBuf.writeInt16LE(162, 1);
    oiBuf.writeUInt8(2, 3); // NSE_FNO
    oiBuf.writeInt32LE(50003, 4);
    oiBuf.writeFloatLE(125.5, 8);
    oiBuf.writeInt16LE(75, 12);
    oiBuf.writeInt32LE(Date.parse('2026-12-24T10:00:04+05:30') / 1000, 14);
    oiBuf.writeInt32LE(10_000, 22);
    oiBuf.writeInt32LE(450_000, 34); // openInterest
    oiBuf.writeInt32LE(100, 62);
    oiBuf.writeInt32LE(100, 66);
    oiBuf.writeFloatLE(125.4, 74);
    oiBuf.writeFloatLE(125.6, 78);
    const map = new Map([['NSE_FNO:50003', 'NSE_FNO:NIFTY-DEC2026-24000-CE']]);
    const [t] = parseFrame(oiBuf, NOW).map((p) => (p.kind === 'tick' ? dhanFootprintTick(p.tick, map) : null));
    expect(t).toMatchObject({ key: 'NSE_FNO:NIFTY-DEC2026-24000-CE', openInterest: 450_000, dayVolume: 10_000 });
  });
});

describe('the token check', () => {
  const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const ok = { tokenValidity: '25/12/2026 09:00', dataPlan: 'Active', dataValidity: '2027-01-20 09:00:00.0' };

  it('passes a good token', async () => {
    expect(await checkDhanProfile('t', 'c', answer(200, ok))).toEqual({ ok: true });
  });
  it('says plainly what is wrong, and never repeats the token', async () => {
    const bad = await checkDhanProfile('secret-token', 'client-9', answer(401, { errorCode: 'DH-901', errorMessage: 'secret-token is invalid' }));
    expect(bad).toMatchObject({ ok: false, kind: 'token' });
    expect(JSON.stringify(bad)).not.toMatch(/secret-token|client-9/);
    expect(await checkDhanProfile('t', 'c', answer(200, { ...ok, dataPlan: 'Deactive' }))).toMatchObject({ ok: false, kind: 'plan' });
    expect(await checkDhanProfile('', 'c', answer(200, ok))).toMatchObject({ ok: false, kind: 'token' });
  });
  it('an unreachable Dhan is not called a bad token', async () => {
    expect(await checkDhanProfile('t', 'c', answer(503, {}))).toMatchObject({ ok: false, kind: 'unreachable' });
    expect(await checkDhanProfile('t', 'c', (async () => { throw new Error('offline t'); }) as unknown as typeof fetch)).toMatchObject({ ok: false, kind: 'unreachable' });
  });
});
