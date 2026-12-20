import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The append-only rule is enforced by the DATABASE, not by the service: this
 * runs against a real, migrated Postgres. Set INTELLIGENCE_DB_TEST_URL to a
 * throwaway database (never the shared dev database); skipped without it.
 * The probe rows it inserts can never be removed, by design, so it uses a
 * symbol no scan produces.
 */
const URL = process.env.INTELLIGENCE_DB_TEST_URL;

describe.skipIf(!URL)('DecisionRecord is append-only at the database', () => {
  // Built in beforeAll, not here: vitest still runs a skipped describe's body
  // to collect its tests, and a client with no URL throws at construction.
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: URL } } });
  });
  afterAll(() => prisma?.$disconnect());

  const key = `TESTPROBE|bull|${Date.now()}|${randomUUID().slice(0, 8)}`;
  const row = (seq: number) => ({
    recordKey: key,
    seq,
    symbol: 'TESTPROBE',
    side: 'bull',
    state: 'waiting_retest',
    reasonCode: 'zone_formed',
    summary: 'TEST DATA: trigger probe',
    checks: [],
    moveOn: [],
    invalidate: [],
    ruleVersion: 'structure-v1',
    candleAt: new Date(),
    scanAt: new Date(),
  });

  it('accepts an insert', async () => {
    const r = await prisma.decisionRecord.create({ data: row(1) });
    expect(r.seq).toBe(1);
  });

  it('rejects UPDATE', async () => {
    await expect(prisma.decisionRecord.updateMany({ where: { recordKey: key }, data: { state: 'invalidated' } })).rejects.toThrow(/append-only/);
  });

  it('rejects DELETE', async () => {
    await expect(prisma.decisionRecord.deleteMany({ where: { recordKey: key } })).rejects.toThrow(/append-only/);
  });

  it('rejects TRUNCATE', async () => {
    await expect(prisma.$executeRawUnsafe('TRUNCATE "DecisionRecord"')).rejects.toThrow(/append-only/);
  });

  it('rejects a second entry with the same (recordKey, seq)', async () => {
    await expect(prisma.decisionRecord.create({ data: row(1) })).rejects.toThrow(/Unique constraint/i);
    expect(await prisma.decisionRecord.count({ where: { recordKey: key } })).toBe(1);
  });
});
