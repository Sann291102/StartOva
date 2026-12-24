/**
 * Trade history and performance against a REAL Postgres: who closed a trade, the
 * sums of the whole list, the days of a year, and that nobody reads another
 * person's account.
 *
 *     TEST_DATABASE_URL=postgresql://…:5445/… npx vitest run src/sim/account-history.db.spec.ts
 *
 * Skips without TEST_DATABASE_URL and refuses port 5433 (the owner's database).
 */
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LeaderElectionService } from '../common/leader-election';
import type { PrismaService } from '../prisma/prisma.service';
import { isTradingDay, istDateKey } from '../discipline/market-calendar';
import { PerformanceService } from './performance.service';
import type { PortfolioService } from './portfolio.service';
import { TradeHistoryService } from './trade-history.service';

const URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(URL)) throw new Error('account-history.db.spec refuses to run against port 5433.');

const DAY = 86_400_000;

describe.skipIf(!URL)('history and performance (real Postgres)', () => {
  let prisma: PrismaClient;
  let history: TradeHistoryService;
  let performance: PerformanceService;
  let instrumentId: string;
  const users: string[] = [];
  let queries = 0;

  /** One closed round trip `ago` days back, by its own order. */
  async function closed(userId: string, ago: number, realizedPnl: number, order: { placedByAgent?: string; closedBySystem?: string } = {}) {
    const at = new Date(Date.now() - ago * DAY);
    const o = await prisma.order.create({ data: { userId, instrumentId, side: 'SELL', quantity: 10, filledQuantity: 10, status: 'FILLED', placedAt: at, ...order } });
    await prisma.trade.create({ data: { orderId: o.id, userId, instrumentId, side: 'SELL', quantity: 10, closedQuantity: 10, fillPrice: 100, charges: 2, realizedPnl, executedAt: at } });
  }
  async function person() {
    const u = await prisma.user.create({ data: { email: `m6-${randomUUID()}@example.com` } });
    await prisma.paperWallet.create({ data: { userId: u.id, startingBalance: 1_000_000, cashBalance: 1_000_000 } });
    users.push(u.id);
    return u.id;
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: URL } }, log: [{ emit: 'event', level: 'query' }] });
    (prisma as unknown as { $on: (e: string, f: () => void) => void }).$on('query', () => { queries += 1; });
    await prisma.$connect();
    instrumentId = (await prisma.instrument.findFirstOrThrow({ select: { id: true } })).id;
    const db = prisma as unknown as PrismaService;
    history = new TradeHistoryService(db);
    const summary = async () => ({ netWorth: 1_000_452, dailyPnl: 30, todaysRealizedPnl: 0, unrealizedPnl: 30, todaysCharges: 0, startingBalance: 1_000_000, overallPnl: 50 });
    performance = new PerformanceService(db, { summary } as unknown as PortfolioService, {} as LeaderElectionService);
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.portfolioSnapshot.deleteMany({ where: { userId: { in: users } } });
    await prisma.trade.deleteMany({ where: { userId: { in: users } } });
    await prisma.order.deleteMany({ where: { userId: { in: users } } });
    await prisma.paperWallet.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('names who closed a trade, and the sums are those of the CSV', async () => {
    const me = await person();
    const other = await person();
    await closed(me, 1, 100);
    await closed(me, 2, -40, { closedBySystem: 'SQUARE_OFF' });
    await closed(me, 3, 25, { placedByAgent: 'autonomous-brain' });
    await closed(other, 1, 999);

    const all = await history.list(me, { pageSize: 1 });
    expect(all).toMatchObject({ total: 3, summary: { trades: 3, won: 2, lost: 1, result: 85 } });
    expect(all.rows).toHaveLength(1);
    const by = async (closedBy: 'you' | 'agent' | 'system') => (await history.list(me, { closedBy })).rows.map((r) => r.netPnl);
    expect([await by('you'), await by('system'), await by('agent')]).toEqual([[100], [-40], [25]]);

    const lines = (await history.exportCsv(me, {})).split('\r\n').slice(1).map((l) => l.split(','));
    expect(lines.reduce((a, l) => a + Number(l[7]), 0)).toBe(all.summary.result);
    expect(lines.map((l) => l[9])).toEqual(['You', 'Square-off', 'Agent']);
  });

  it('reads a year of days with a handful of queries, and the same figures everywhere', async () => {
    const me = await person();
    for (const [ago, result] of [[300, 500], [200, -100], [199, -50], [30, 80]] as const) await closed(me, ago, result);
    // The close of today was written before the account moved once more.
    const today = istDateKey();
    await prisma.portfolioSnapshot.create({ data: { userId: me, dateKey: today, openingValue: 1, closingValue: 1, cashBalance: 1, holdingsValue: 0, positionsValue: 0, marginUsed: 0, realizedPnl: 0, unrealizedPnl: 0, charges: 0, tradesCount: 0, winCount: 0, lossCount: 0 } });
    const now = isTradingDay(new Date()) ? 1_000_452 : 1_000_422;
    queries = 0;
    const [values, bars] = [await performance.portfolioValueSeries(me, '1Y'), await performance.dailyPnl(me, '1Y')];
    expect(values.length).toBeGreaterThan(180);
    expect(queries).toBeLessThan(12);
    expect(values[values.length - 1].value).toBe(now);
    // Also a trade of a day without a bar is in the sum.
    const first = values[0].value - bars[0].change;
    expect(first + bars.reduce((a, b) => a + b.change, 0)).toBeCloseTo(now, 2);

    const o = await performance.overview(me);
    expect(o).toMatchObject({ totalTrades: 4, winCount: 2, lossCount: 2, averageWin: 290, averageLoss: 75, expectancy: 107.5, longestLosingRun: 2 });
    expect(o.largestFallPct).toBeLessThan(0);
  });
});
