/**
 * What Tara looks up, against a real Postgres with made-up rows (TEST DATA).
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/ai/tools/context-tools.db.spec.ts
 *
 * Skips without TEST_DATABASE_URL; refuses port 5433 (the shared development database).
 */
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import { CHECK_AGENT } from '../../workstation/pipeline-run';
import { agentObservations, marketStructure, ownDecisions, quantContext } from './context-tools';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('context-tools.db.spec refuses to run against port 5433 (the shared development database).');

const SYMBOL = `TEST${Date.now() % 1_000_000}`;
/** Thursday 24 December 2026, 12:31 in India. */
const NOW = new Date('2026-12-24T07:01:00Z');

describe.skipIf(!DATABASE_URL)('what Tara can look up (real Postgres)', () => {
  let client: PrismaClient, prisma: PrismaService, me = '', other = '', instrumentId = '';

  beforeAll(async () => {
    client = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    prisma = client as unknown as PrismaService;
    instrumentId = (await client.instrument.create({ data: { symbol: SYMBOL, displayName: SYMBOL, type: 'EQUITY', exchange: 'NSE' } as never })).id;
    const wave = (i: number, step: number) => 1000 + step * i + 8 * Math.sin(i / 2.5), bar = (timeframe: string, bucketStart: Date, i: number, step: number) => ({ instrumentId, timeframe, bucketStart, open: wave(i - 1, step), close: wave(i, step), high: Math.max(wave(i, step), wave(i - 1, step)) + (wave(i, step) > wave(i - 1, step) ? 2 : 1), low: Math.min(wave(i, step), wave(i - 1, step)) - (wave(i, step) < wave(i - 1, step) ? 2 : 1), volume: BigInt(1000 + i), source: 'test-data' });
    const quarter = [21, 22, 23, 24].flatMap((day, d) => Array.from({ length: 25 }, (_, k) => new Date(Date.UTC(2026, 11, day, 3, 45 + 15 * k))).map((t, k) => bar('15m', t, d * 25 + k, 2)));
    const daily = Array.from({ length: 150 }, (_, i) => bar('1d', new Date(Date.UTC(2026, 11, 24) - (149 - i) * 86_400_000), i, 1));
    await client.candle.createMany({ data: [...quarter, ...daily] as never });
    const user = (n: string) => client.user.create({ data: { email: `lookup-${n}-${SYMBOL}@example.com`, passwordHash: 'not-a-real-hash' } as never });
    [me, other] = [(await user('me')).id, (await user('other')).id];
    const order = (userId: string, placedByAgent: string | null) => ({ userId, instrumentId, side: 'BUY', type: 'MARKET', status: 'FILLED', quantity: 5, filledQuantity: 5, placedAt: new Date(NOW.getTime() - 3_600_000), placedByAgent });
    await client.order.createMany({ data: [order(me, null), order(other, 'zone-structure')] as never });
    const check = (key: string, result: string) => ({ key, label: key, result, detail: `${key} says ${result}` });
    await client.decisionRecord.create({ data: { recordKey: `${SYMBOL}|bull|z`, seq: 1, symbol: SYMBOL, side: 'bull', zoneId: 'secret-zone', state: 'waiting_retest', reasonCode: 'x', summary: 'Waiting for the first retest.', checks: [check('latest_bos', 'pass'), check('vwap_side', 'fail'), check('recent_sweep', 'not_assessed')], moveOn: [], invalidate: [], ruleVersion: 'test', candleAt: NOW, scanAt: NOW } });
  });
  afterAll(async () => {
    await client.order.deleteMany({ where: { instrumentId } });
    await client.candle.deleteMany({ where: { instrumentId } });
    await client.instrument.delete({ where: { id: instrumentId } });
    await client.user.deleteMany({ where: { id: { in: [me, other] } } });
    // The record stays: a trigger of the database allows no deleting of evidence.
    await client.$disconnect();
  });

  it('the structure stands on finished bars, with their time', async () => {
    const e = await marketStructure(prisma, { symbol: SYMBOL.toLowerCase(), timeframe: '15m' }, NOW);
    // 12:15 to 12:30 is the newest finished bar at 12:31. Later rows are there and are not read.
    expect(e).toMatchObject({ status: 'ok', asOf: '2026-12-24T06:45:00.000Z', freshness: 'live', data: { symbol: SYMBOL, structure: { state: 'uptrend' } } });
  });

  it('says when what is stored is old', async () => {
    const monday = new Date('2026-12-28T06:00:00Z');
    expect((await marketStructure(prisma, { symbol: SYMBOL, timeframe: '15m' }, monday)).freshness).toBe('stale');
  });

  it('statistics leave today out while it is not over, and say how many cases', async () => {
    const e = await quantContext(prisma, { symbol: SYMBOL }, NOW), d = e.data as { days: number; sentences: string[] };
    expect(e.asOf).toBe('2026-12-23T00:00:00.000Z');
    expect(d.days).toBe(149);
    expect(d.sentences.join(' ')).toMatch(/A usual day of/);
    expect(d.sentences.join(' ')).not.toMatch(/NaN|undefined|will /);
    expect(e.missingFields).toContain('relation_to_index_needs_30_common_days');
  });

  it('an instrument nobody has is no answer, and neither is a strange name', async () => {
    for (const f of [marketStructure, quantContext]) {
      expect(await f(prisma, { symbol: 'NOSUCH1' }, NOW)).toMatchObject({ status: 'unavailable', data: null });
      expect((await f(prisma, { symbol: "x'; DROP TABLE" }, NOW)).source).toBe('validation');
    }
  });

  it('the agents: who agrees, who does not, and never the zone they follow', async () => {
    const e = await agentObservations(prisma, { symbol: SYMBOL }, CHECK_AGENT, NOW);
    expect(e.data).toMatchObject({ sides: [{ side: 'bullish', agrees: 1, disagrees: 1 }], conflicts: [expect.stringContaining('vwap_side')] });
    expect(JSON.stringify(e)).not.toContain('secret-zone');
  });

  it('paper trades: the caller’s own, and nobody else’s', async () => {
    const mine = await ownDecisions(prisma, me, {}, NOW);
    expect(mine.data).toMatchObject([{ symbol: SYMBOL, placedBy: 'you', decision: null }]);
    expect(mine.data as unknown[]).toHaveLength(1);
    expect((await ownDecisions(prisma, me, { symbol: 'NOSUCH1' }, NOW)).status).toBe('unavailable');
  });
});
