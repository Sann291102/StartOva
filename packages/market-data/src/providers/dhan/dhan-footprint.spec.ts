import { describe, expect, it } from 'vitest';
import { FEED_CODE, parseFrame } from './dhan-binary-parser';
import { parseScripMaster } from './dhan-scrip-master';
import { checkDhanProfile, dhanFootprintTick, footprintInstruments, footprintSetting } from './dhan-footprint';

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
      { key: 'NSE:ALPHA', exchange: 'NSE', symbol: 'ALPHA', name: 'Alpha Industries', tickSize: 0.1, exchangeSegment: 'NSE_EQ', securityId: '2885' },
      { key: 'BSE:ALPHA', exchange: 'BSE', symbol: 'ALPHA', name: 'Alpha Industries', tickSize: 0.05, exchangeSegment: 'BSE_EQ', securityId: '500325' },
    ]);
    expect(missing).toEqual([]);
  });

  it('can name one exchange, and says what it could not find', () => {
    const { instruments, missing } = footprintInstruments(rows, footprintSetting('NSE:ALPHA, BETA, NSE:ALPHA,NOPE'));
    expect(instruments.map((i) => i.key)).toEqual(['NSE:ALPHA', 'NSE:BETA']);
    expect(missing).toEqual(['BSE:BETA', 'NSE:NOPE', 'BSE:NOPE']);
  });

  it('is ten stocks when nothing is set, and never more than twenty', () => {
    expect(footprintSetting(undefined)).toHaveLength(20);
    expect(footprintSetting(Array.from({ length: 30 }, (_, i) => `S${i}`).join(','))).toHaveLength(40);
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
