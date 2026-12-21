import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { bannedWording } from './evidence-record';
import { EvidenceRecordService, HISTORY_LIMIT, isoSecond } from './evidence-record.service';
import { CANDLE_MS, STRUCTURE_RULES_VERSION, type SideEvidence, type StructureResult, type StructureStateKey, type Zone } from './structure-engine';

// Unit fixtures only: an in-memory, append-only stand-in for the two tables.
// The real database's trigger is proved separately against Postgres.
const NOW = Date.parse('2026-12-21T05:00:30Z'); // Monday 10:30:30 IST
const LAST = Date.parse('2026-12-21T04:55:00Z');
const FORMED = Date.parse('2026-12-21T04:15:00Z');

type Row = Record<string, any>;

function fakePrisma() {
  const rows: Row[] = [];
  let clock = 1;
  const pick = (r: Row, select?: Record<string, boolean>) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : { ...r });
  const match = (r: Row, where: Row = {}) => Object.entries(where).every(([k, v]) => r[k] === v);
  const sorted = (list: Row[], orderBy: any) => {
    const keys: [string, 'asc' | 'desc'][] = (Array.isArray(orderBy) ? orderBy : [orderBy]).filter(Boolean).flatMap((o: Row) => Object.entries(o)) as never;
    return [...list].sort((a, b) => {
      for (const [k, dir] of keys) {
        const x = a[k] instanceof Date ? a[k].getTime() : a[k];
        const y = b[k] instanceof Date ? b[k].getTime() : b[k];
        if (x !== y) return (x < y ? -1 : 1) * (dir === 'desc' ? -1 : 1);
      }
      return 0;
    });
  };
  const decisionRecord = {
    findMany: async ({ where, orderBy, take, select }: Row) => sorted(rows.filter((r) => match(r, where)), orderBy).slice(0, take ?? 1e9).map((r) => pick(r, select)),
    findFirst: async (a: Row) => (await decisionRecord.findMany({ ...a, take: 1 }))[0] ?? null,
    create: async ({ data }: Row) => {
      if (rows.some((r) => r.recordKey === data.recordKey && r.seq === data.seq)) {
        throw new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' });
      }
      const row = { id: `rec-${rows.length + 1}`, createdAt: new Date(NOW + clock++), ...data };
      rows.push(row);
      return row;
    },
    // No update/delete: the table is append-only.
  };
  let snapshot: Row | null = null;
  const prisma = {
    decisionRecord,
    structureZone: { findUnique: async () => ({ id: 'zone-uuid-1' }) },
    structureSnapshot: { findUnique: async () => snapshot },
  };
  return { prisma, rows, setSnapshot: (s: Row | null) => void (snapshot = s) };
}

function side(key: StructureStateKey, over: Partial<SideEvidence> = {}): SideEvidence {
  const zone = key !== 'no-zone';
  return {
    vwap: true,
    ob: key === 'fresh-untested' ? 'fresh' : zone && key !== 'zone-broken' ? 'touched' : 'none',
    bos: true,
    fvg: 'none',
    sweep: false,
    retest: key === 'retest-in-progress' || key === 'retested' ? 1 : 0,
    state: { key, label: key },
    zoneFormedAt: zone ? FORMED : null,
    working: ['VWAP 2,345.60: last close 2,350.10 is above it'],
    ...over,
  };
}

function result(bull: SideEvidence, bear: SideEvidence = side('no-zone', { bos: false }), status: Zone['status'] = 'fresh'): StructureResult {
  const zones: Zone[] = [{ kind: 'demand', top: 2350.5, bottom: 2340.25, formedAt: FORMED, departureEnd: 10, departureAtr: 2, touches: status === 'fresh' ? 0 : 1, status, brokenAt: status === 'broken' ? LAST : null, touchedAt: status === 'fresh' ? [] : [LAST] }];
  return { rulesVersion: STRUCTURE_RULES_VERSION, lastClosedAt: LAST, closedCandles: 60, atr: 4.25, vwap: 2345.6, zones, bull, bear, events: [] };
}

const market = (over: Row = {}) => ({
  intel: async () => ({
    status: 'ok',
    marketOpen: true,
    sessionLive: true,
    breadth: { label: 'Broad advance', advancing: 120, declining: 80 },
    boards: { bull: { rows: [{ symbol: 'ABC', rank: 4 }] }, bear: { rows: [] } },
    ...over,
  }),
});

const RANKS = new Map([['ABC', { bull: 4, bear: null }]]);

describe('EvidenceRecordService.writeForScan', () => {
  it('opens a record, then writes nothing for a repeat with no change', async () => {
    const { prisma, rows } = fakePrisma();
    const svc = new EvidenceRecordService(prisma as never, market() as never);
    expect(await svc.writeForScan('ABC', result(side('fresh-untested')), RANKS, NOW)).toBe(1);
    expect(rows[0]).toMatchObject({ seq: 1, side: 'bull', state: 'waiting_retest', prevState: null, reasonCode: 'zone_formed', zoneId: 'zone-uuid-1' });
    expect(await svc.writeForScan('ABC', result(side('fresh-untested')), RANKS, NOW + CANDLE_MS)).toBe(0);
    expect(rows).toHaveLength(1);
  });

  it('follows the zone through retest and break, then never reopens it', async () => {
    const { prisma, rows } = fakePrisma();
    const svc = new EvidenceRecordService(prisma as never, market() as never);
    await svc.writeForScan('ABC', result(side('fresh-untested')), RANKS, NOW);
    await svc.writeForScan('ABC', result(side('retest-in-progress'), undefined, 'touched'), RANKS, NOW + CANDLE_MS);
    await svc.writeForScan('ABC', result(side('zone-broken', { bos: false }), undefined, 'broken'), RANKS, NOW + 2 * CANDLE_MS);
    await svc.writeForScan('ABC', result(side('fresh-untested')), RANKS, NOW + 3 * CANDLE_MS);
    expect(rows.map((r) => [r.seq, r.state, r.prevState, r.reasonCode])).toEqual([
      [1, 'waiting_retest', null, 'zone_formed'],
      [2, 'retest_in_progress', 'waiting_retest', 'zone_touched'],
      [3, 'invalidated', 'retest_in_progress', 'zone_broken'],
    ]);
  });

  it('an opposing break invalidates the open record and opens nothing', async () => {
    const { prisma, rows } = fakePrisma();
    const svc = new EvidenceRecordService(prisma as never, market() as never);
    await svc.writeForScan('ABC', result(side('fresh-untested')), RANKS, NOW);
    await svc.writeForScan('ABC', result(side('fresh-untested', { bos: false }), side('no-zone', { bos: true })), RANKS, NOW + CANDLE_MS);
    expect(rows.filter((r) => r.side === 'bull').map((r) => [r.seq, r.state, r.reasonCode])).toEqual([
      [1, 'waiting_retest', 'zone_formed'],
      [2, 'invalidated', 'opposing_bos'],
    ]);
  });

  it('stored text carries no price, even though the engine working does', async () => {
    const { prisma, rows } = fakePrisma();
    const svc = new EvidenceRecordService(prisma as never, market() as never);
    await svc.writeForScan('ABC', result(side('fresh-untested')), RANKS, NOW);
    const r = rows[0];
    expect(bannedWording(JSON.stringify([r.summary, r.checks, r.moveOn, r.invalidate]))).toEqual([]);
  });
});

describe('EvidenceRecordService.evidence (GET /workstation/evidence/:symbol)', () => {
  async function seeded() {
    const f = fakePrisma();
    const svc = new EvidenceRecordService(f.prisma as never, market() as never);
    await svc.writeForScan('ABC', result(side('fresh-untested')), RANKS, NOW);
    await svc.writeForScan('ABC', result(side('retest-in-progress'), undefined, 'touched'), RANKS, NOW + CANDLE_MS);
    f.setSnapshot({ ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt: new Date(LAST), scannedAt: new Date(NOW), evidence: { bull: side('retest-in-progress'), bear: side('no-zone', { bos: false }) } });
    return { ...f, svc };
  }

  it('returns the open record with its history newest first', async () => {
    const { svc } = await seeded();
    const out = await svc.evidence('ABC', NOW + 60_000);
    expect(out.status).toBe('ok');
    if (out.status !== 'ok') return;
    const bull = out.sides.bull;
    expect(bull).toMatchObject({ status: 'record', open: true, state: 'retest_in_progress', stateLabel: 'Retest in progress', step: 3 });
    if (bull.status === 'none') return;
    expect(bull.history.map((h) => h.seq)).toEqual([2, 1]);
    expect(bull.checks).toHaveLength(10);
    expect(bull.tally).toMatchObject({ total: 10 });
    expect(out.sides.bear).toMatchObject({ status: 'none', reason: 'opposing_bos' });
    expect(out.context).toMatchObject({ available: true, breadth: { label: 'Broad advance' }, board: { bull: 4, bear: null } });
  });

  it('the JSON carries no zone id, record key, price or banned word', async () => {
    const { svc } = await seeded();
    const json = JSON.stringify(await svc.evidence('ABC', NOW + 60_000));
    expect(json).not.toMatch(/zoneId|recordKey|zone-uuid|"top"|"bottom"|vwap"\s*:\s*\d|working/);
    expect(bannedWording(json)).toEqual([]);
  });

  it('a stale scan keeps the state and says since when', async () => {
    const { svc } = await seeded();
    const out = await svc.evidence('ABC', LAST + 30 * 60_000);
    if (out.status !== 'ok') throw new Error('expected ok');
    expect(out.sides.bull).toMatchObject({ state: 'retest_in_progress' });
    expect(out.freshness).toMatchObject({ stale: true, staleSince: '10:30' });
  });

  it('too little history: no record, with the reason', async () => {
    const f = fakePrisma();
    f.setSnapshot({ ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt: null, scannedAt: new Date(NOW), evidence: { unavailable: 'too_few_candles' } });
    const out = await new EvidenceRecordService(f.prisma as never, market() as never).evidence('ABC', NOW);
    if (out.status !== 'ok') throw new Error('expected ok');
    expect(out.sides.bull).toEqual({ status: 'none', reason: 'too_few_candles', note: 'Not enough closed candles to assess.' });
  });

  it('no record yet but a break on this side: Watching, shown live and unrecorded', async () => {
    const f = fakePrisma();
    f.setSnapshot({ ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt: new Date(LAST), scannedAt: new Date(NOW), evidence: { bull: side('no-zone'), bear: side('no-zone', { bos: false }) } });
    const out = await new EvidenceRecordService(f.prisma as never, market() as never).evidence('ABC', NOW);
    if (out.status !== 'ok') throw new Error('expected ok');
    expect(out.sides.bull).toMatchObject({ status: 'live', state: 'watching', history: [] });
  });

  it('history is capped at the limit', async () => {
    const f = fakePrisma();
    const svc = new EvidenceRecordService(f.prisma as never, market() as never);
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) {
      await svc.writeForScan('ABC', result(side('fresh-untested', { vwap: i % 2 === 0 })), RANKS, NOW + i * CANDLE_MS);
    }
    f.setSnapshot({ ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt: new Date(LAST), scannedAt: new Date(NOW), evidence: { bull: side('fresh-untested'), bear: side('no-zone', { bos: false }) } });
    const out = await svc.evidence('ABC', NOW);
    if (out.status !== 'ok' || out.sides.bull.status === 'none') throw new Error('expected a record');
    expect(out.sides.bull.history).toHaveLength(HISTORY_LIMIT);
    expect(out.sides.bull.history[0].seq).toBe(HISTORY_LIMIT + 10);
  });

  it('honours the market display gate', async () => {
    const f = fakePrisma();
    const out = await new EvidenceRecordService(f.prisma as never, { intel: async () => ({ status: 'disabled' }) } as never).evidence('ABC', NOW);
    expect(out).toEqual({ status: 'disabled', reason: 'display_not_permitted' });
  });

  it('times are whole seconds', () => {
    expect(isoSecond(Date.parse('2026-12-21T05:00:30.789Z'))).toBe('2026-12-21T05:00:30Z');
  });
});
