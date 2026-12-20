import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Short leases so failover can be observed in seconds. Hoisted above the
// imports, because leader-election.ts reads them when it is first loaded.
vi.hoisted(() => {
  process.env.JOB_LEASE_TTL_MS = '1500';
  process.env.JOB_LEASE_RENEW_MS = '300';
});

import { LeaderElectionService } from '../common/leader-election';
import { DisciplineService } from '../discipline/discipline.service';
import { PrismaService } from '../prisma/prisma.service';
import type { LivePrice, MarketPriceService } from './market-price.service';
import { OrderService, REDUCE_ONLY_REFUSED } from './order.service';
import { SquareOffService } from './square-off.service';

/**
 * The platform MIS square-off sweep under failure, against a REAL Postgres
 * (owner checklist, 2026-12-20): a leader-lock failure that leaves two
 * instances sweeping, an API restart, and duplicate sweeps racing each other
 * or an agent's own exit for the same position.
 *
 * REAL: the schema, `OrderService` (fills, the reduce-only row lock),
 * `SquareOffService.sweep` and its policy, and `LeaderElectionService` against
 * the real `JobLease` table (with a test-only job name, so a running API's own
 * sweep lease is never touched).
 * STUBBED: only the Dhan bridge (`MarketPriceService`). Every symbol starts
 * with TESTSQ and every price is TEST DATA.
 *
 * Throwaway database only:
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/sim/square-off-recovery.db.spec.ts
 */

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('square-off-recovery.db.spec refuses port 5433 (the shared dev database).');
}
const RUN = Date.now().toString(36).toUpperCase();
const sym = (tag: string) => `TESTSQ${tag}${RUN}`;
const JOB = `test-square-off-sweep-${RUN}`;

const prices = new Map<string, number>();

class StubMarketPrice {
  constructor(private readonly prisma: PrismaService) {}
  async resolveInstrument(symbol: string) {
    return this.prisma.instrument.upsert({
      where: { symbol },
      create: {
        symbol, displayName: `${symbol} (TEST DATA)`, exchange: 'NSE', exchangeSegment: 'NSE_EQ', securityId: `test-${symbol}`,
        type: 'EQUITY', lotSize: 1, tickSize: 0.05, active: true,
      },
      update: { active: true },
    });
  }
  async getPrice(instrument: { symbol: string }): Promise<LivePrice> {
    const ltp = prices.get(instrument.symbol) ?? 100;
    return { ltp, bid: ltp - 0.05, ask: ltp + 0.05, marketOpen: true };
  }
}

/** Next Monday (a trading day) at the given IST minute. */
function monday(minute: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7));
  const utc = minute - 330;
  d.setUTCHours(Math.floor(utc / 60), utc % 60, 0, 0);
  return d;
}

const alwaysLeader = { register: () => undefined, isLeader: () => true } as unknown as LeaderElectionService;

describe.skipIf(!DATABASE_URL)('square-off sweep: leader-lock failure, restart and duplicate execution (real Postgres)', () => {
  let prisma: PrismaService;
  let orders: OrderService;
  let marketPrice: MarketPriceService;
  let userId = '';
  let profileId = '';
  const leaders: LeaderElectionService[] = [];

  /** An open MIS long on the test account, last touched on `day` (TEST DATA). */
  async function openLong(symbol: string, quantity: number, day: Date) {
    prices.set(symbol, 100);
    const order = await orders.placeOrder(userId, { symbol, side: 'BUY', type: 'MARKET', quantity, productType: 'MIS' });
    // The sweep reads "carried overnight" from the row's last activity day;
    // pin it to the simulated session so only the rule under test applies.
    await prisma.$executeRaw`UPDATE "Position" SET "updatedAt" = ${day} WHERE "userId" = ${userId} AND "instrumentId" = ${order.instrumentId}`;
    return order;
  }

  const held = async (symbol: string) =>
    (await prisma.position.findFirst({ where: { userId, instrument: { symbol }, productType: 'MIS' } }))?.quantity ?? 0;
  const sells = (symbol: string) => prisma.trade.count({ where: { userId, instrument: { symbol }, side: 'SELL' } });

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.DISCIPLINE_OVERRIDE_SECRET ??= 'square-off-recovery-spec-secret-not-a-real-one';
    prisma = new PrismaService();
    await prisma.$connect();
    marketPrice = new StubMarketPrice(prisma) as unknown as MarketPriceService;
    orders = new OrderService(prisma, marketPrice, new DisciplineService(prisma));
    const user = await prisma.user.create({ data: { email: `square-off-recovery-${RUN.toLowerCase()}@agents.example.com`, country: 'IN' } });
    userId = user.id;
    const profile = await prisma.executionProfile.create({
      data: {
        name: `square-off-recovery-${RUN}`, agent: 'zone-structure', symbol: 'NSE_FNO_STOCKS', accountUserId: userId, accountScope: 'SYSTEM_PAPER',
        environment: 'PAPER', enabled: false, productType: 'MIS', orderType: 'MARKET', maxOpenPositions: 5, maxOrdersPerDay: 5,
        maxLossPerDay: 100_000, capitalAllocationPct: 20, riskPerTradePct: 0.5, rewardPerTradePct: 1.5, trailStepPoints: 0, squareOffMinute: 910,
      },
    });
    profileId = profile.id;
  }, 60_000);

  afterAll(async () => {
    if (!prisma) return;
    for (const l of leaders) await l.onModuleDestroy().catch(() => undefined);
    await prisma.$executeRaw`DELETE FROM "JobLease" WHERE "name" = ${JOB}`;
    const intents = await prisma.executionIntent.findMany({ where: { profileId }, select: { id: true } });
    const ids = intents.map((i) => i.id);
    await prisma.order.updateMany({ where: { OR: [{ executionIntentId: { in: ids } }, { exitOfIntentId: { in: ids } }] }, data: { executionIntentId: null, exitOfIntentId: null } });
    await prisma.executionPosition.deleteMany({ where: { intentId: { in: ids } } });
    await prisma.executionOutcome.deleteMany({ where: { intentId: { in: ids } } });
    await prisma.executionIntent.deleteMany({ where: { profileId } });
    await prisma.executionProfile.deleteMany({ where: { id: profileId } });
    await prisma.trade.deleteMany({ where: { userId } });
    await prisma.position.deleteMany({ where: { userId } });
    await prisma.order.deleteMany({ where: { userId } });
    await prisma.paperWallet.deleteMany({ where: { userId } });
    await prisma.disciplineSession.deleteMany({ where: { userId } });
    await prisma.auditEvent.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  // ---- The lease ------------------------------------------------------------

  it('gives the lease to exactly one of two candidates', async () => {
    const a = new LeaderElectionService(prisma);
    const b = new LeaderElectionService(prisma);
    leaders.push(a, b);
    a.register(JOB);
    b.register(JOB);
    await (a as unknown as { tick(): Promise<void> }).tick();
    await (b as unknown as { tick(): Promise<void> }).tick();
    expect([a.isLeader(JOB), b.isLeader(JOB)]).toEqual([true, false]);
  });

  it('fails over when the holder dies without releasing (API crash), and the dead holder stops believing it leads', async () => {
    const [a, b] = leaders;
    // a stops renewing (its process is gone). Within the TTL nobody else may take it.
    await (b as unknown as { tick(): Promise<void> }).tick();
    expect(b.isLeader(JOB)).toBe(false);
    await new Promise((r) => setTimeout(r, 1700));
    expect(a.isLeader(JOB)).toBe(false);
    await (b as unknown as { tick(): Promise<void> }).tick();
    expect(b.isLeader(JOB)).toBe(true);
  });

  it('a holder whose renewals fail (database unreachable) never extends its lease, and the other candidate takes over', async () => {
    const [a, b] = leaders;
    // b leads now. Its renewals start failing.
    // A stand-in client whose every statement fails (never a change to the shared one).
    const failing = { $queryRaw: () => Promise.reject(new Error('TEST DATA: database unreachable')) } as unknown as PrismaService;
    (b as unknown as { prisma: PrismaService }).prisma = failing;
    await (b as unknown as { tick(): Promise<void> }).tick();
    // A blip keeps the remembered deadline, never a new one.
    expect(b.isLeader(JOB)).toBe(true);
    await new Promise((r) => setTimeout(r, 1700));
    await (b as unknown as { tick(): Promise<void> }).tick();
    expect(b.isLeader(JOB)).toBe(false);
    await (a as unknown as { tick(): Promise<void> }).tick();
    expect(a.isLeader(JOB)).toBe(true);
    (b as unknown as { prisma: PrismaService }).prisma = prisma;
  });

  it('hands the lease over at once on a clean shutdown (restart or deploy)', async () => {
    const [a, b] = leaders;
    await a.onModuleDestroy();
    expect(a.isLeader(JOB)).toBe(false);
    await (b as unknown as { tick(): Promise<void> }).tick();
    expect(b.isLeader(JOB)).toBe(true);
  });

  it('sweeps only while this instance holds the lease', async () => {
    let leading = false;
    const leader = { register: () => undefined, isLeader: () => leading } as unknown as LeaderElectionService;
    const svc = new SquareOffService(prisma, orders, marketPrice, leader);
    const sweep = vi.spyOn(svc, 'sweep').mockResolvedValue({ examined: 0, squaredOff: 0, settled: 0, skipped: 0, errors: 0, blocked: 0 });
    await (svc as unknown as { tick(): Promise<void> }).tick();
    expect(sweep).not.toHaveBeenCalled();
    leading = true;
    await (svc as unknown as { tick(): Promise<void> }).tick();
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  // ---- Duplicate execution --------------------------------------------------

  it('two instances sweeping at once (lease overlap) close an unmanaged MIS position exactly once, never flipping it short', async () => {
    const s = sym('DUP');
    const at = monday(15 * 60 + 16);
    await openLong(s, 10, at);
    const first = new SquareOffService(prisma, orders, marketPrice, alwaysLeader);
    const second = new SquareOffService(prisma, orders, marketPrice, alwaysLeader);
    const [x, y] = await Promise.all([first.sweep(at), second.sweep(at)]);
    expect(await held(s)).toBe(0);
    expect(await sells(s)).toBe(1);
    // Totals across all positions the sweeps saw; this symbol was closed once.
    expect(x.squaredOff + y.squaredOff).toBeGreaterThanOrEqual(1);
    const wallet = await prisma.paperWallet.findUnique({ where: { userId } });
    expect(Number(wallet!.marginUsed)).toBe(0);
  }, 60_000);

  it('the sweep and an agent closing the same position at once close it exactly once', async () => {
    const s = sym('RACE');
    const at = monday(15 * 60 + 17);
    await openLong(s, 10, at);
    const sweeper = new SquareOffService(prisma, orders, marketPrice, alwaysLeader);
    const results = await Promise.allSettled([
      sweeper.sweep(at),
      // The zone agent's own close (reduce-only, as closeAsAgent places it).
      orders.placeOrder(userId, { symbol: s, side: 'SELL', type: 'MARKET', quantity: 10, productType: 'MIS', placedByAgent: 'zone-structure', reduceOnly: true }),
    ]);
    expect(await held(s)).toBe(0);
    expect(await sells(s)).toBe(1);
    // If the agent lost the race it was refused, not filled.
    const agent = results[1];
    if (agent.status === 'rejected') expect((agent.reason as Error).message).toBe(REDUCE_ONLY_REFUSED);
  }, 60_000);

  it('a double exit (e.g. a double-clicked Exit) is refused the second time instead of opening a short', async () => {
    const s = sym('DBL');
    await openLong(s, 10, monday(11 * 60));
    const instrumentId = (await prisma.instrument.findUnique({ where: { symbol: s } }))!.id;
    const results = await Promise.allSettled([orders.exitPosition(userId, instrumentId, 'MIS'), orders.exitPosition(userId, instrumentId, 'MIS')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await held(s)).toBe(0);
    expect(await sells(s)).toBe(1);
  }, 60_000);

  // ---- Agent-managed positions and restart -----------------------------------

  async function managedLong(symbol: string, day: Date) {
    const order = await openLong(symbol, 10, day);
    const intent = await prisma.executionIntent.create({
      data: {
        profileId, idempotencyKey: `square-off-recovery:${symbol}`, status: 'FILLED', agent: 'zone-structure', symbol, side: 'BUY',
        instrumentKind: 'EQUITY', bias: 'bullish', contractSymbol: symbol, lots: 1, quantity: 10, productType: 'MIS', orderType: 'MARKET',
        stopPrice: 95, decidedAt: day,
      },
    });
    await prisma.order.update({ where: { id: order.id }, data: { executionIntentId: intent.id, placedByAgent: 'zone-structure' } });
    await prisma.executionOutcome.create({
      data: { intentId: intent.id, entryPrice: 100.05, quantity: 10, realizedPnl: 0, charges: 0, result: 'OPEN', exitReason: 'PENDING', entryAt: day },
    });
    const position = await prisma.executionPosition.create({
      data: {
        intentId: intent.id, profileId, userId, instrumentId: order.instrumentId, contractSymbol: symbol, productType: 'MIS', symbol, optionType: null,
        state: 'OPEN', quantity: 10, initialQuantity: 10, entryPrice: 100.05, entryAt: day, stopPrice: 95, targetPrice: 115,
        highWaterPrice: 100.05, lowWaterPrice: 100.05, lastPrice: 100.05, lastPriceAt: day, unrealizedPnl: 0,
      },
    });
    return { intent, position };
  }

  it('leaves an agent-managed position to its agent until 15:25, then two racing sweeps close it once and label it the agent\'s (API down at 15:10)', async () => {
    const s = sym('AGT');
    const { intent, position } = await managedLong(s, monday(11 * 60));
    const a = new SquareOffService(prisma, orders, marketPrice, alwaysLeader);
    const b = new SquareOffService(prisma, orders, marketPrice, alwaysLeader);

    await a.sweep(monday(15 * 60 + 20));
    expect(await held(s)).toBe(10);
    expect((await prisma.executionPosition.findUnique({ where: { id: position.id } }))!.state).toBe('OPEN');

    // Nobody managed it at 15:10 (the agent's process was down). 15:26: the backstop.
    const at = monday(15 * 60 + 26);
    await Promise.all([a.sweep(at), b.sweep(at)]);
    expect(await held(s)).toBe(0);
    expect(await sells(s)).toBe(1);
    const after = await prisma.executionPosition.findUnique({ where: { id: position.id } });
    expect(after!.state).toBe('EXITING');
    expect(after!.exitReason).toBe('SQUARE_OFF');
    const exit = await prisma.order.findFirst({ where: { userId, instrument: { symbol: s }, side: 'SELL' } });
    expect(exit!.exitOfIntentId).toBe(intent.id);
    expect((await prisma.executionOutcome.findUnique({ where: { intentId: intent.id } }))!.exitReason).toBe('SQUARE_OFF');
  }, 60_000);

  it('after an API restart, a fresh sweep closes an MIS position the old process left open overnight, at 09:20', async () => {
    const s = sym('NIGHT');
    const tuesday = (minute: number) => new Date(monday(minute).getTime() + 86_400_000);
    await openLong(s, 10, monday(14 * 60 + 50));
    // The process that opened it is gone; this one has never seen it.
    const restarted = new SquareOffService(prisma, orders, marketPrice, alwaysLeader);
    await restarted.sweep(tuesday(9 * 60 + 15));
    expect(await held(s)).toBe(10); // the market has not reached the catch-up minute
    await restarted.sweep(tuesday(9 * 60 + 21));
    expect(await held(s)).toBe(0);
    expect(await sells(s)).toBe(1);
  }, 60_000);
});
