import { describe, expect, it } from 'vitest';
import { FEED_CODE, parseFrame } from './dhan-binary-parser';
import { parseScripMaster } from './dhan-scrip-master';
import { checkDhanProfile, dhanFootprintTick, discoverFootprintUniverse, footprintInstruments, footprintSetting, pinnedStockOptionSetting } from './dhan-footprint';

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
  const { instruments } = footprintInstruments(rows, footprintSetting('ALPHA'));
  const keys = new Map(instruments.map((i) => [`${i.exchangeSegment}:${i.securityId}`, i.key]));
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

describe('the list of stocks', () => {
  it('a plain name is the share on both exchanges, with the price step in rupees', () => {
    const { instruments, missing } = footprintInstruments(rows, footprintSetting('alpha'));
    expect(instruments).toEqual([
      { key: 'NSE:ALPHA', exchange: 'NSE', symbol: 'ALPHA', name: 'Alpha Industries', tickSize: 0.1, exchangeSegment: 'NSE_EQ', securityId: '2885', instrumentType: 'EQUITY', priorityTier: 4 },
      { key: 'BSE:ALPHA', exchange: 'BSE', symbol: 'ALPHA', name: 'Alpha Industries', tickSize: 0.05, exchangeSegment: 'BSE_EQ', securityId: '500325', instrumentType: 'EQUITY', priorityTier: 4 },
    ]);
    expect(missing).toEqual([]);
  });

  it('can name one exchange, and says what it could not find', () => {
    const { instruments, missing } = footprintInstruments(rows, footprintSetting('NSE:ALPHA, BETA, NSE:ALPHA,NOPE'));
    expect(instruments.map((i) => i.key)).toEqual(['NSE:ALPHA', 'NSE:BETA']);
    expect(missing).toEqual(['BSE:BETA', 'NSE:NOPE', 'BSE:NOPE']);
  });

  it('is ten stocks when nothing is set, and imposes no arbitrary 20-stock cap', () => {
    expect(footprintSetting(undefined)).toHaveLength(20);
    expect(footprintSetting(Array.from({ length: 30 }, (_, i) => `S${i}`).join(','))).toHaveLength(60);
  });
});

describe('dynamic universe discovery (equities + F&O)', () => {
  const fnoRows = parseScripMaster([
    HEAD,
    'NSE,E,2885,EQUITY,0,ALPHA,1.0,Alpha Industries,,,,10.0000,NA,ES,EQ,ALPHA INDUSTRIES LTD',
    'BSE,E,500325,EQUITY,0,ALPHA,1.0,Alpha Industries,,,,5.0000,NA,ES,A,ALPHA INDUSTRIES LTD.',
    'NSE,E,77,EQUITY,0,BETA,1.0,Beta,,,,5.0000,NA,ES,EQ,BETA LTD',
    'NSE,D,40001,FUTIDX,0,NIFTY-Dec2026-FUT,75.0,NIFTY DEC FUT,2026-12-31 14:30:00,0.00000,XX,5.0000,M,FUTIDX,XX,NIFTY',
    'NSE,D,40002,FUTIDX,0,NIFTY-Jan2027-FUT,75.0,NIFTY JAN FUT,2027-01-28 14:30:00,0.00000,XX,5.0000,M,FUTIDX,XX,NIFTY',
    'NSE,D,40003,FUTIDX,0,NIFTY-Feb2027-FUT,75.0,NIFTY FEB FUT,2027-02-25 14:30:00,0.00000,XX,5.0000,M,FUTIDX,XX,NIFTY',
    'NSE,D,50001,OPTIDX,0,NIFTY-Dec2026-23950-CE,75.0,NIFTY 23950 CE,2026-12-31 14:30:00,23950.00000,CE,5.0000,W,OPTIDX,XX,NIFTY',
    'NSE,D,50002,OPTIDX,0,NIFTY-Dec2026-23950-PE,75.0,NIFTY 23950 PE,2026-12-31 14:30:00,23950.00000,PE,5.0000,W,OPTIDX,XX,NIFTY',
    'NSE,D,50003,OPTIDX,0,NIFTY-Dec2026-24000-CE,75.0,NIFTY 24000 CE,2026-12-31 14:30:00,24000.00000,CE,5.0000,W,OPTIDX,XX,NIFTY',
    'NSE,D,50004,OPTIDX,0,NIFTY-Dec2026-24000-PE,75.0,NIFTY 24000 PE,2026-12-31 14:30:00,24000.00000,PE,5.0000,W,OPTIDX,XX,NIFTY',
    'NSE,D,50005,OPTIDX,0,NIFTY-Dec2026-24500-CE,75.0,NIFTY 24500 CE,2026-12-31 14:30:00,24500.00000,CE,5.0000,W,OPTIDX,XX,NIFTY',
  ].join('\n')).rows;

  it('discovers all equities, nearest two index futures, and pinned ATM options with clear unavailable reasons', () => {
    const out = discoverFootprintUniverse(fnoRows, {
      protectedSecurityIds: new Set(['NSE_EQ:2885']),
      indexSpots: new Map([['NIFTY', 24005]]),
      pinnedOptionRadius: 1,
    });
    expect(out.equities.map((e) => e.key)).toEqual(['NSE:ALPHA', 'BSE:ALPHA', 'NSE:BETA']);
    expect(out.equities.find((e) => e.key === 'NSE:ALPHA')?.priorityTier).toBe(0);
    expect(out.equities.find((e) => e.key === 'NSE:BETA')?.priorityTier).toBe(4);
    expect(out.indexFutures).toHaveLength(2);
    expect(out.indexFutures.map((f) => f.symbol)).toEqual(['NIFTY-DEC2026-FUT', 'NIFTY-JAN2027-FUT']);
    expect(out.pinnedIndexOptions.map((o) => o.symbol).sort()).toEqual([
      'NIFTY-DEC2026-23950-CE',
      'NIFTY-DEC2026-23950-PE',
      'NIFTY-DEC2026-24000-CE',
      'NIFTY-DEC2026-24000-PE',
      'NIFTY-DEC2026-24500-CE',
    ]);
    // Missing major indices (BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX, BANKEX) are reported transparently.
    expect(out.unavailable.some((u) => u.reason.includes('BANKNIFTY'))).toBe(true);
    expect(out.unavailable.some((u) => u.reason.includes('SENSEX'))).toBe(true);
  });

  it('discovers OPTSTK ATM strikes for pinned liquid stocks like HDFCBANK and ICICIBANK', () => {
    const stockOptRows = parseScripMaster([
      HEAD,
      'NSE,D,60001,OPTSTK,0,HDFCBANK-Dec2026-1700-CE,550.0,HDFCBANK 1700 CE,2026-12-31 14:30:00,1700.00000,CE,5.0000,M,OPTSTK,XX,HDFCBANK',
      'NSE,D,60002,OPTSTK,0,HDFCBANK-Dec2026-1700-PE,550.0,HDFCBANK 1700 PE,2026-12-31 14:30:00,1700.00000,PE,5.0000,M,OPTSTK,XX,HDFCBANK',
      'NSE,D,60003,OPTSTK,0,HDFCBANK-Dec2026-1900-CE,550.0,HDFCBANK 1900 CE,2026-12-31 14:30:00,1900.00000,CE,5.0000,M,OPTSTK,XX,HDFCBANK',
      'NSE,D,60004,OPTSTK,0,ICICIBANK-Dec2026-1300-CE,700.0,ICICIBANK 1300 CE,2026-12-31 14:30:00,1300.00000,CE,5.0000,M,OPTSTK,XX,ICICIBANK',
    ].join('\n')).rows;

    const out = discoverFootprintUniverse(stockOptRows, {
      pinnedStockUnderlyings: ['HDFCBANK', 'ICICIBANK'],
      stockSpots: new Map([['HDFCBANK', 1702], ['ICICIBANK', 1298]]),
      pinnedStockOptionRadius: 0,
    });
    expect(out.pinnedStockOptions.map((o) => o.symbol).sort()).toEqual([
      'HDFCBANK-DEC2026-1700-CE',
      'HDFCBANK-DEC2026-1700-PE',
      'ICICIBANK-DEC2026-1300-CE',
    ]);
    expect(out.pinnedStockOptions.every((o) => o.instrumentType === 'OPTSTK' && o.priorityTier === 3)).toBe(true);
    expect(pinnedStockOptionSetting(undefined)).toContain('HDFCBANK');
    expect(pinnedStockOptionSetting(undefined)).toContain('ICICIBANK');
    expect(pinnedStockOptionSetting(undefined)).toHaveLength(50);
    expect(pinnedStockOptionSetting('NONE')).toEqual([]);
  });

  it('does not guess ATM strikes when live spot is missing', () => {
    const out = discoverFootprintUniverse(fnoRows, { pinnedOptionRadius: 5 });
    expect(out.pinnedIndexOptions).toEqual([]);
    expect(out.unavailable.some((u) => u.symbol.includes('NIFTY') && u.reason.includes('spot price'))).toBe(true);
  });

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
