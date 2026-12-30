import { afterEach, describe, expect, it, vi } from 'vitest';
import { CANDLE_MS, STRUCTURE_RULES_VERSION } from './structure-engine';
import { StructureScanService, freshForRecords, isCredentialFault, lastClosedBucket, parseCandles } from './structure-scan.service';
import { attachStructure, indexStructures, rowStructure, structureScanEnabled, type SnapshotRow } from './structure-view';
import { STRENGTH_INDICES, structureIndexUniverse } from './market-intel';
import { PRICE_SHAPED } from './structure-view';

// Unit fixtures only: hand-built rows for the pure join and a stubbed store.
const NOW = Date.parse('2026-12-21T05:00:30Z'); // Monday 10:30:30 IST

const side = {
  vwap: true,
  ob: 'fresh',
  bos: true,
  fvg: 'open',
  sweep: false,
  retest: 0,
  state: { key: 'fresh-untested', label: 'Fresh zone, untested' },
  working: ['a', 'b'],
};

function snap(over: Partial<SnapshotRow> = {}): SnapshotRow {
  return {
    symbol: 'AAA',
    ruleVersion: STRUCTURE_RULES_VERSION,
    lastClosedAt: new Date(NOW - 2 * CANDLE_MS),
    scannedAt: new Date(NOW - 20_000),
    evidence: { bull: side, bear: { ...side, ob: 'none', state: { key: 'no-zone', label: 'No active zone' } } },
    ...over,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('structure scan switch and inputs', () => {
  it('is off unless explicitly on', () => {
    expect(structureScanEnabled({})).toBe(false);
    expect(structureScanEnabled({ WORKSTATION_STRUCTURE_SCAN: 'true' })).toBe(false);
    expect(structureScanEnabled({ WORKSTATION_STRUCTURE_SCAN: ' ON ' })).toBe(true);
  });

  it('parses bridge candles and drops malformed rows instead of repairing them', () => {
    const out = parseCandles({
      candles: [
        { timestamp: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
        { timestamp: 2, open: 'x', high: 2, low: 1, close: 1 },
        null,
      ],
    });
    expect(out).toEqual([{ t: 1, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 }]);
    expect(parseCandles({ nope: true })).toEqual([]);
  });

  it('names the newest settled 5-minute candle', () => {
    // 10:30:30 IST: the 10:25 candle closed at 10:30 and has settled 30 s.
    expect(lastClosedBucket(NOW)).toBe(Date.parse('2026-12-21T04:55:00Z'));
  });
});

describe('structure on board rows', () => {
  const opts = { enabled: true, marketOpen: true, now: NOW };

  it('says why a row has no evidence, never filling one in', () => {
    expect(rowStructure('bull', undefined, opts)).toEqual({ status: 'unavailable', reason: 'not_scanned' });
    expect(rowStructure('bull', undefined, { ...opts, enabled: false })).toEqual({ status: 'unavailable', reason: 'scan_off' });
    expect(rowStructure('bull', snap({ ruleVersion: 'structure-v0' }), opts)).toEqual({ status: 'unavailable', reason: 'old_rules' });
    expect(rowStructure('bull', snap({ evidence: { unavailable: 'too_few_candles' }, lastClosedAt: null }), opts)).toEqual({
      status: 'unavailable',
      reason: 'too_few_candles',
    });
    expect(rowStructure('bull', snap({ evidence: { bull: { ...side, ob: 'weird' } } }), opts)).toEqual({ status: 'unavailable', reason: 'not_scanned' });
  });

  it('carries the side evidence and labels it stale when the market is open and the scan is behind', () => {
    const fresh = rowStructure('bull', snap(), opts);
    expect(fresh).toMatchObject({ status: 'ok', ob: 'fresh', state: { key: 'fresh-untested' }, stale: false });
    const old = rowStructure('bull', snap({ lastClosedAt: new Date(NOW - 10 * CANDLE_MS) }), opts);
    expect(old).toMatchObject({ status: 'ok', stale: true });
    const closed = rowStructure('bull', snap({ lastClosedAt: new Date(NOW - 10 * CANDLE_MS) }), { ...opts, marketOpen: false });
    expect(closed).toMatchObject({ stale: false });
    expect(rowStructure('bear', snap(), opts)).toMatchObject({ ob: 'none', state: { key: 'no-zone' } });
  });

  it('drops the VWAP and structure "not available" notes once rows carry evidence', () => {
    const row = { symbol: 'AAA' } as never;
    const intel = {
      status: 'ok',
      boards: { bull: { rows: [row] }, bear: { rows: [] } },
      unavailable: [
        { what: 'Relative volume', needs: 'x' },
        { what: 'VWAP side', needs: 'x' },
        { what: 'Structure states such as "Waiting for retest"', needs: 'x' },
      ],
    } as never;
    const out = attachStructure(intel, [snap()], opts);
    expect(out.structure).toMatchObject({ enabled: true, withEvidence: 1 });
    expect(out.unavailable.map((u) => u.what)).toEqual(['Relative volume']);
    const none = attachStructure(intel, [], opts);
    expect(none.unavailable).toHaveLength(3);
    expect(none.structure.lastScanAt).toBeNull();
  });
});

describe('headline index structure (market brief)', () => {
  const opts = { enabled: true, marketOpen: true, now: NOW };

  it('scans the strength indices the bridge carries, in their order, and nothing else from that group', () => {
    const feed = {
      indices: [
        { symbol: 'SENSEX', ltp: 80000 },
        { symbol: 'INDIAVIX', ltp: 13 },
        { symbol: 'NIFTY', ltp: null }, // closed market, no price yet: candles still exist
        { symbol: 'BANKNIFTY', ltp: 52000 },
        { symbol: 'bad symbol!' },
      ],
      stocks: [{ symbol: 'RELIANCE', ltp: 1500 }],
    };
    expect(structureIndexUniverse(feed)).toEqual(['NIFTY', 'BANKNIFTY', 'SENSEX']);
    expect(structureIndexUniverse({})).toEqual([]);
    for (const s of structureIndexUniverse(feed)) expect(STRENGTH_INDICES).toContain(s);
  });

  it('reads an index like a board row: both sides, a reason when unscanned, never a price', () => {
    const leaky = snap({
      symbol: 'NIFTY',
      evidence: { bull: { ...side, working: ['VWAP 24,512.35 below', 'Zone formed, untested'] }, bear: side },
    });
    const out = indexStructures(['NIFTY', 'SENSEX'], [leaky], opts);
    expect(out.map((x) => x.symbol)).toEqual(['NIFTY', 'SENSEX']);
    expect(out[0].bull).toMatchObject({ status: 'ok', state: { key: 'fresh-untested' } });
    expect(out[1]).toEqual({
      symbol: 'SENSEX',
      bull: { status: 'unavailable', reason: 'not_scanned' },
      bear: { status: 'unavailable', reason: 'not_scanned' },
    });
    // Timestamps are ISO strings; the customer-facing text is the state and the working lines.
    const bull = out[0].bull as { working: string[]; state: { label: string } };
    expect(bull.working).toEqual(['Zone formed, untested']);
    for (const line of [...bull.working, bull.state.label]) expect(PRICE_SHAPED.test(line)).toBe(false);
    expect(indexStructures(['NIFTY'], [], { ...opts, enabled: false })[0].bull).toEqual({ status: 'unavailable', reason: 'scan_off' });
  });
});

describe('StructureScanService', () => {
  function store(prev: { lastClosedAt: Date | null; ruleVersion: string } | null = null) {
    const calls = { upserts: [] as any[], created: [] as any[], updates: [] as any[] };
    const prisma = {
      structureSnapshot: { upsert: async (a: any) => void calls.upserts.push(a), findUnique: async () => prev },
      structureZone: {
        createMany: async (a: any) => void calls.created.push(a),
        findMany: async () => [],
        update: async (a: any) => void calls.updates.push(a),
      },
    };
    return { prisma, calls };
  }
  const market = { bridgeBase: () => 'http://bridge.test', feed: async () => ({ marketOpen: true, stocks: [] }) };
  const records = { writeForScan: vi.fn(async () => 0), warn: vi.fn() };
  const stage = { store: async () => undefined };
  const sectors = { sectorOf: async () => new Map<string, string>() };
  afterEach(() => {
    records.writeForScan.mockClear();
    records.warn.mockClear();
  });

  /** 40 closed 5-minute candles ending at `lastOpen`, as the bridge serves them. */
  function bridgeCandles(lastOpen: number) {
    return Array.from({ length: 40 }, (_, i) => {
      const t = lastOpen - (39 - i) * CANDLE_MS;
      const base = 100 + Math.sin(i / 3) * 2;
      return { timestamp: t, open: base, high: base + 1, low: base - 1, close: base + 0.2, volume: 1000 };
    });
  }

  it('does nothing unless this process holds the lease', async () => {
    const { prisma, calls } = store();
    const svc = new StructureScanService(prisma as never, { isLeader: () => false, register: () => {} } as never, market as never, records as never, sectors as never, stage as never);
    await svc.tick(NOW);
    expect(calls.upserts).toHaveLength(0);
  });

  it('stores an unreachable symbol as unavailable, with no evidence invented', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    const { prisma, calls } = store();
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    svc.wait = async () => undefined;
    const out = await svc.scan(['AAA'], NOW);
    expect(out.counts).toEqual({ ok: 0, unavailable: 1, credentialFault: false });
    expect(calls.upserts[0].create).toMatchObject({ symbol: 'AAA', lastClosedAt: null, evidence: { unavailable: 'candles_unreachable' } });
    expect(calls.created).toHaveLength(0);
  });

  it('keeps the last good read when a fetch fails, so a rate limit never blanks the board', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    const { prisma, calls } = store({ lastClosedAt: new Date(NOW - 10 * CANDLE_MS), ruleVersion: STRUCTURE_RULES_VERSION });
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    svc.wait = async () => undefined;
    const out = await svc.scan(['AAA'], NOW);
    expect(out.counts.unavailable).toBe(1);
    expect(calls.upserts).toHaveLength(0);
  });

  it('treats a rate-limit answer as a failed read, and reads the missed symbols again in the same pass', async () => {
    const lastOpen = lastClosedBucket(NOW);
    let calls429 = 0;
    const fetchMock = vi.fn(async (url: string) => {
      const limited = (url.includes('BBB') && calls429++ === 0) || url.includes('CCC');
      // The bridge answers 200 with no candles and a named fault.
      return { ok: true, json: async () => (limited ? { candles: [], source: 'error', fault: 'rate-limit', needsOperator: false } : { candles: bridgeCandles(lastOpen) }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    const { prisma, calls } = store();
    const waits: number[] = [];
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    svc.wait = async (ms) => void waits.push(ms);
    const out = await svc.scan(['AAA', 'BBB', 'CCC'], NOW);
    expect(out.counts).toEqual({ ok: 2, unavailable: 1, credentialFault: false });
    // One pause brings BBB back. CCC stays refused, and the pass does not wait for it longer than a minute.
    expect(waits.reduce((a, b) => a + b, 0)).toBe(75_000);
    expect(fetchMock.mock.calls.filter(([u]) => u.includes('AAA'))).toHaveLength(1);
    const last = (symbol: string) => calls.upserts.filter((u) => u.create.symbol === symbol).pop()!.create;
    expect(last('BBB').lastClosedAt).not.toBeNull();
    expect(last('CCC').evidence).toEqual({ unavailable: 'candles_unreachable' });
  });

  /** REGRESSION, 28 to 30 December 2026: the scan read nothing, or too late, and called itself fine. */
  describe('when Dhan is slow or refuses', () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `S${String(i).padStart(3, '0')}`);
    const service = (prisma: unknown) => {
      const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
      svc.wait = async () => undefined;
      return svc;
    };
    const good = () => ({ ok: true, json: async () => ({ candles: bridgeCandles(lastClosedBucket(NOW)) }) });
    const busy = () => ({ ok: true, json: async () => ({ candles: [], source: 'error', fault: 'rate-limit' }) });

    it('has eight requests open, so a slow answer does not set the pace', async () => {
      let open = 0, most = 0;
      vi.stubGlobal('fetch', vi.fn(async () => { most = Math.max(most, ++open); await new Promise((r) => setTimeout(r, 5)); open -= 1; return good(); }));
      expect((await service(store().prisma).scan(names(40), NOW)).counts.ok).toBe(40);
      expect(most).toBe(8);
    });

    it('stops at a refusal and goes on after the pause, instead of losing every share that is left', async () => {
      // Dhan lets a dozen through, then refuses until a pause was made: 28 December.
      let left = 12;
      const fetch = vi.fn(async () => (left-- > 0 ? good() : busy()));
      vi.stubGlobal('fetch', fetch);
      const svc = service(store().prisma), waits: number[] = [];
      svc.wait = async (ms) => { waits.push(ms); left = 12; };
      expect((await svc.scan(names(100), NOW)).counts).toEqual({ ok: 100, unavailable: 0, credentialFault: false });
      expect(fetch.mock.calls.length - 100, 'refused requests for one pause are those that were open').toBeLessThanOrEqual(waits.length * 8);
    });

    it('gives up in time for the next candle when the refusals do not end', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => busy()));
      const svc = service(store().prisma);
      let waited = 0;
      svc.wait = async (ms) => { waited += ms; };
      expect((await svc.scan(names(50), NOW)).counts).toEqual({ ok: 0, unavailable: 50, credentialFault: false });
      expect(waited).toBe(60_000);
    });

    it('writes the records it has before it waits for the shares it missed', async () => {
      const events: string[] = [];
      let first = true;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => { if (url.includes('S001') && first) { first = false; return { ok: false, json: async () => ({}) }; } return good(); }));
      records.writeForScan.mockImplementation((async (symbol: string) => { events.push(symbol); return 0; }) as never);
      const { prisma } = store();
      const run = { create: vi.fn(), update: vi.fn(async (_: any) => undefined), deleteMany: vi.fn() };
      const svc = service({ ...prisma, intelligenceRun: run, decisionRecord: { groupBy: async () => [] } });
      svc.wait = async () => void events.push('wait');
      await svc.runPipeline(names(3), NOW, { marketOpen: true, ranks: null }, 'candle', lastClosedBucket(NOW));
      expect(events.slice(0, 2).sort()).toEqual(['S000', 'S002']);
      expect(events.slice(2)).toEqual(['wait', 'S001']);
      records.writeForScan.mockImplementation(async () => 0);
    });

    it.each([[0, 'error'], [12, 'error'], [181, 'ok']] as const)('a pass that read %i of 230 shares ends as "%s"', async (read, status) => {
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (Number(/S(\d+)/.exec(url)![1]) < read ? good() : { ok: false, json: async () => ({}) })));
      const run = { create: vi.fn(), update: vi.fn(async (_: any) => undefined), deleteMany: vi.fn() };
      const svc = service({ ...store().prisma, intelligenceRun: run, decisionRecord: { groupBy: async () => [] } });
      const out = await svc.runPipeline(names(230), NOW, { marketOpen: true, ranks: null }, 'candle', lastClosedBucket(NOW));
      expect(out.ok).toBe(read);
      expect(run.update.mock.calls.at(-1)![0].data).toMatchObject({ status });
    });
  });

  it('asks the bridge for the symbol URL-encoded, on the fixed host', async () => {
    const fetch = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ candles: [] }) }));
    vi.stubGlobal('fetch', fetch);
    const { prisma } = store();
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    await svc.scan(['M&M'], NOW);
    expect(fetch.mock.calls[0][0]).toBe('http://bridge.test/candles?symbol=M%26M&interval=5m&days=8');
  });

  it('a fresh read hands the result to the evidence records with the board ranks', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ candles: bridgeCandles(lastClosedBucket(NOW)) }) })));
    const { prisma } = store();
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    const ranks = new Map([['AAA', { bull: 2, bear: null }]]);
    await svc.runPipeline(['AAA'], NOW, { marketOpen: true, ranks }, 'candle', lastClosedBucket(NOW));
    expect(records.writeForScan).toHaveBeenCalledTimes(1);
    expect(records.writeForScan.mock.calls[0]).toEqual([
      'AAA',
      expect.objectContaining({ lastClosedAt: lastClosedBucket(NOW) }),
      ranks,
      NOW,
      expect.objectContaining({ bull: expect.objectContaining({ timeframes: expect.any(Object) }), bear: expect.any(Object) }),
    ]);
  });

  it('a stale read while the market is open writes no record entry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ candles: bridgeCandles(lastClosedBucket(NOW) - 6 * CANDLE_MS) }) })));
    const { prisma, calls } = store();
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    await svc.runPipeline(['AAA'], NOW, { marketOpen: true, ranks: null }, 'candle', lastClosedBucket(NOW));
    expect(calls.upserts).toHaveLength(1); // the snapshot still records what was read
    expect(records.writeForScan).not.toHaveBeenCalled();
  });

  it('unreadable candles write no record entry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    const { prisma } = store();
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    svc.wait = async () => undefined;
    await svc.runPipeline(['AAA'], NOW, { marketOpen: true, ranks: null }, 'candle', lastClosedBucket(NOW));
    expect(records.writeForScan).not.toHaveBeenCalled();
  });

  it('stores an index read but writes it no evidence record, so no agent can act on an index', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ candles: bridgeCandles(lastClosedBucket(NOW)) }) })));
    const { prisma, calls } = store();
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    const out = await svc.runPipeline(['NIFTY', 'AAA'], NOW, { marketOpen: true, ranks: null, contextOnly: new Set(['NIFTY']) }, 'candle', lastClosedBucket(NOW));
    expect(out).toEqual({ ok: 2, unavailable: 0, credentialFault: false });
    expect(calls.upserts.map((u) => u.create.symbol).sort()).toEqual(['AAA', 'NIFTY']);
    expect(records.writeForScan).toHaveBeenCalledTimes(1);
    expect((records.writeForScan.mock.calls as unknown[][])[0][0]).toBe('AAA');
  });

  it('a pass reads the headline indices first, then the stocks, each once', async () => {
    const fetch = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ candles: bridgeCandles(lastClosedBucket(NOW)) }) }));
    vi.stubGlobal('fetch', fetch);
    const { prisma } = store();
    const feedMarket = {
      ...market,
      feed: async () => ({
        marketOpen: true,
        indices: [{ symbol: 'NIFTY', ltp: 24000 }, { symbol: 'SENSEX', ltp: 80000 }],
        stocks: [{ symbol: 'RELIANCE', ltp: 1500, instrumentId: 'r1' }],
      }),
    };
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, feedMarket as never, records as never, sectors as never, stage as never);
    await svc.tick(NOW);
    const asked = fetch.mock.calls.map((c) => new URL(c[0]).searchParams.get('symbol'));
    expect(asked.slice(0, 2).sort()).toEqual(['NIFTY', 'SENSEX']);
    expect(asked.sort()).toEqual(['NIFTY', 'RELIANCE', 'SENSEX']);
    expect((records.writeForScan.mock.calls as unknown[][]).map((c) => c[0])).toEqual(['RELIANCE']);
  });

  it('a record write failure never stops the scan', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ candles: bridgeCandles(lastClosedBucket(NOW)) }) })));
    records.writeForScan.mockRejectedValueOnce(new Error('relation "DecisionRecord" does not exist'));
    const { prisma } = store();
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    expect(await svc.runPipeline(['AAA'], NOW, { marketOpen: true, ranks: null }, 'candle', lastClosedBucket(NOW))).toEqual({ ok: 1, unavailable: 0, credentialFault: false });
    expect(records.warn).toHaveBeenCalledTimes(1);
  });
});

describe('Dhan credential fault', () => {
  const AUTH = { candles: [], source: 'error', fault: 'auth', error: 'Dhan access token expired', needsOperator: true };

  it('recognises the bridge credential fault, and nothing else', () => {
    expect(isCredentialFault(AUTH)).toBe(true);
    expect(isCredentialFault({ candles: [] })).toBe(false);
    expect(isCredentialFault(null)).toBe(false);
  });

  function setup(bodies: unknown[]) {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => bodies.shift() ?? AUTH }));
    vi.stubGlobal('fetch', fetch);
    const upserts: unknown[] = [];
    const prisma = {
      structureSnapshot: { upsert: async (a: unknown) => void upserts.push(a) },
      structureZone: { createMany: async () => {}, findMany: async () => [], update: async () => {} },
    };
    const market = { bridgeBase: () => 'http://bridge.test', feed: async () => ({ marketOpen: false, stocks: [] }) };
    const records = { writeForScan: vi.fn(async () => 0), warn: vi.fn() };
    const stage = { store: async () => undefined };
    const sectors = { sectorOf: async () => new Map<string, string>() };
    const svc = new StructureScanService(prisma as never, { isLeader: () => true } as never, market as never, records as never, sectors as never, stage as never);
    return { svc, fetch, upserts };
  }

  it('stops the pass at the first fault and overwrites no stored evidence', async () => {
    const { svc, fetch, upserts } = setup([]);
    const out = await svc.scan(Array.from({ length: 40 }, (_, i) => `S${i}`), NOW);
    expect(out.counts.credentialFault).toBe(true);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(8); // the eight that were open, then stop
    expect(upserts).toHaveLength(0);
  });

  it('is not marked done, so the scan resumes by itself after login', async () => {
    const { svc } = setup([]);
    const scan = vi
      .spyOn(svc, 'runPipeline')
      .mockResolvedValueOnce({ ok: 0, unavailable: 0, credentialFault: true })
      .mockResolvedValueOnce({ ok: 0, unavailable: 0, credentialFault: true })
      .mockResolvedValueOnce({ ok: 3, unavailable: 0, credentialFault: false });
    await svc.tick(NOW); // closed market, token expired: paused
    await svc.tick(NOW + 30_000); // still expired: tried again
    await svc.tick(NOW + 60_000); // token renewed: one full pass
    await svc.tick(NOW + 90_000); // closed market, already scanned: idle
    expect(scan).toHaveBeenCalledTimes(3);
  });
});

describe('freshForRecords', () => {
  it('accepts the newest candle and up to two behind while open; anything after close', () => {
    const last = lastClosedBucket(NOW);
    expect(freshForRecords(last, NOW, true)).toBe(true);
    expect(freshForRecords(last - 2 * CANDLE_MS, NOW, true)).toBe(true);
    expect(freshForRecords(last - 3 * CANDLE_MS, NOW, true)).toBe(false);
    expect(freshForRecords(last - 100 * CANDLE_MS, NOW, false)).toBe(true);
  });
});
