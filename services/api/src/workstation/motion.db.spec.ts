import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import { computeMarketIntel } from './market-intel';
import type { MotionOk } from './motion';
import { MotionService } from './motion.service';
import { StageService } from './stage.service';
import type { Candle } from './structure-engine';

/**
 * The moving pictures against a REAL Postgres: what the scan stores is what the pictures read.
 * TEST DATA: made-up stocks and prices, answers worked out by hand. STUBBED: the price feed and
 * the sectors, which have tests of their own.
 *
 *     TEST_DATABASE_URL=postgresql://… npx vitest run src/workstation/motion.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('motion.db.spec refuses port 5433 (the shared dev database).');

const P = `MOVE${randomUUID().slice(0, 4).toUpperCase()}`;
const [A, B, C] = [`${P}A`, `${P}B`, `${P}C`];
const DAY = 86_400_000;
const TODAY = '2026-12-22';
const at = (hhmm: string, day = TODAY) => Date.parse(`${day}T${hhmm}:00+05:30`);
const NOW = new Date(at('10:02'));
/** `n` candles from 09:15, high and low one rupee from the close. */
const day = (date: string, close: (i: number) => number, v: number, n = 75): Candle[] => Array.from({ length: n }, (_, i) => ({ t: at('09:15', date) + i * 300_000, o: close(i), h: close(i) + 1, l: close(i) - 1, c: close(i), v }));
const before = ['2026-12-17', '2026-12-18', '2026-12-21'].flatMap((d) => day(d, () => 100, 200));

describe.skipIf(!DATABASE_URL)('the moving pictures (real Postgres)', () => {
  let prisma: PrismaService;
  const sectors = { sectorOf: async () => new Map([[A, 'Banks']]) };
  const quote = (symbol: string) => ({ instrumentId: symbol, symbol, displayName: `Test data ${symbol}`, ltp: 103, previousClose: 100, open: 100, high: 104, low: 99, volume: 10, session: TODAY, updatedAt: NOW.toISOString() });
  const feed = { marketOpen: true, stocks: [A, B, C].map(quote), indices: [], sectors: [] };
  const market = { compute: async (now: Date) => ({ intel: computeMarketIntel(feed, now, TODAY), feed }), feed: async () => feed };
  const mine = { symbol: { startsWith: P } };

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
  }, 60_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!prisma) return;
    await prisma.stageSession.deleteMany({ where: mine });
    await prisma.stageBaseline.deleteMany({ where: mine });
    await prisma.dailyHistoryState.deleteMany({ where: mine });
    await prisma.candle.deleteMany({ where: { instrument: mine } });
    await prisma.instrument.deleteMany({ where: mine });
    await prisma.$disconnect();
  });

  it('one pass of the scan is enough for every picture of the day', async () => {
    const stage = new StageService(prisma, market as never, sectors as never);
    // Nine closed candles: the first six stay near 100, the seventh closes at 103, above both ranges, on three times the usual volume.
    const today = day(TODAY, (i) => (i < 6 ? 100 : 103), 200, 9).map((c, i) => (i === 8 ? { ...c, v: 600 } : c));
    await stage.store(A, [...before, ...today], NOW.getTime());
    // A second stock without a day before, and a third the scan did not reach.
    await stage.store(B, day(TODAY, () => 99, 100, 9), NOW.getTime());

    const row = await prisma.stageBaseline.findUniqueOrThrow({ where: { symbol: A } });
    expect(row).toMatchObject({ session: TODAY, day: '2026-12-21', high: 101, low: 99, close: 100, sessions: 3 });
    expect((row.usual as number[]).slice(0, 2)).toEqual([200, 200]);
    expect(await prisma.stageBaseline.findUnique({ where: { symbol: B } })).toBeNull();

    const out = (await new MotionService(prisma, market as never, sectors as never, stage).motion(NOW)) as MotionOk;
    expect(out).toMatchObject({ status: 'ok', session: TODAY, asOf: 8 });
    const a = out.stocks.find((s) => s.symbol === A)!;
    expect(a.opening.m30).toEqual({ high: 101, low: 99, exits: [[6, 1, 1]] });
    expect(a.before).toEqual({ day: '2026-12-21', high: 101, low: 99, exits: [[6, 1, 1]] });
    expect(out.stocks.find((s) => s.symbol === B)!.before).toEqual({ unavailable: 'no_day' });
    expect(out.left).toEqual([{ symbol: C, reason: expect.any(String) }]);
    expect(out.tide.counts[8]).toEqual([1, 1, 0]);
    expect(out.busy.stocks).toEqual([expect.objectContaining({ symbol: A, ratio: 3, movePct: 0 })]);
    expect(out.money.sectors.map((s) => s.name)).toEqual(['Banks', 'Other']);
  });

  it('the day before is written once a session, and again for the next one', async () => {
    const stage = new StageService(prisma, market as never, sectors as never);
    await stage.store(A, [...before, ...day(TODAY, () => 100, 200, 9)], NOW.getTime());
    const first = await prisma.stageBaseline.findUniqueOrThrow({ where: { symbol: A } });
    await stage.store(A, [...before, ...day(TODAY, () => 100, 200, 10)], at('10:07'));
    expect((await prisma.stageBaseline.findUniqueOrThrow({ where: { symbol: A } })).updatedAt).toEqual(first.updatedAt);
    await stage.store(A, [...before, ...day(TODAY, () => 110, 200), ...day('2026-12-23', () => 111, 200, 2)], at('09:26', '2026-12-23'));
    expect(await prisma.stageBaseline.findUniqueOrThrow({ where: { symbol: A } })).toMatchObject({ session: '2026-12-23', day: TODAY, high: 111, low: 109 });
  });

  it('a normal day is the average of 60 whole ones, and a stock with fewer is named', async () => {
    // Monday at eleven. The last finished session is Thursday the 24th; Friday was a holiday.
    const monday = new Date(at('11:00', '2026-12-28'));
    const last = Date.parse('2026-12-24T00:00:00Z');
    const keep = async (symbol: string, days: number, high: (i: number) => number) => {
      const { id } = await prisma.instrument.create({ data: { symbol, displayName: symbol, type: 'EQUITY', exchange: 'NSE' } });
      await prisma.dailyHistoryState.create({ data: { symbol, bars: days } });
      await prisma.candle.createMany({ data: Array.from({ length: days }, (_, i) => ({ instrumentId: id, timeframe: '1d', source: 'dhan', bucketStart: new Date(last - i * DAY), open: 100, high: high(i), low: 100, close: 100, volume: 1n })) });
    };
    // The newest 30 days are 4 rupees wide and the 30 before 2: three percent on the average. What is older does not count.
    await keep(A, 90, (i) => (i < 30 ? 104 : i < 60 ? 102 : 150));
    await keep(B, 40, () => 101);
    // The candle of the running day, which another job may store before the close, is no whole day.
    const { id } = await prisma.instrument.findUniqueOrThrow({ where: { symbol: A } });
    await prisma.candle.create({ data: { instrumentId: id, timeframe: '1d', source: 'dhan', bucketStart: new Date('2026-12-28T00:00:00Z'), open: 100, high: 190, low: 100, close: 180, volume: 1n } });
    const answer = await new MotionService(prisma, market as never, sectors as never, {} as never).calm(monday);
    if (answer.status !== 'ok') throw new Error('not ok');
    expect(answer.stocks.filter((s) => s.symbol.startsWith(P))).toEqual([{ symbol: A, name: `Test data ${A}`, sector: 'Banks', dayPct: 3, close: 100 }]);
    // 40 stored days are 39 with a close before them.
    expect(answer.short.filter((s) => s.symbol.startsWith(P))).toEqual([{ symbol: B, days: 39 }]);
    expect(answer.day).toBe('2026-12-24');
  });
});
