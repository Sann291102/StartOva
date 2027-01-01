import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import { DisciplineService } from './discipline.service';

/**
 * Trading rules set once, against a REAL Postgres. Nothing is stubbed; every
 * moment is passed in.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/discipline/discipline-rules.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('discipline-rules.db.spec refuses port 5433 (the shared dev database).');

/** Wednesday 23 December 2026 is a trading day; Friday 25 is Christmas, an NSE holiday. */
const ist = (day: string, time: string) => new Date(`2026-12-${day}T${time}:00+05:30`);
const RULES = { maxMinutes: 240, maxTrades: 10, maxLoss: 10_000, targetProfit: null };

describe.skipIf(!DATABASE_URL)('trading rules, set once (real Postgres)', () => {
  let prisma: PrismaService;
  let service: DisciplineService;
  let me: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    service = new DisciplineService(prisma);
  }, 60_000);
  beforeEach(async () => {
    me = (await prisma.user.create({ data: { email: `rules-${randomUUID()}@example.com` } })).id;
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.user.deleteMany({ where: { email: { startsWith: 'rules-', endsWith: '@example.com' } } });
    await prisma.$disconnect();
  });

  const limitsOn = async (at: Date) => {
    const { session } = await service.today(me, at);
    return session && [session.maxMinutes, session.maxTrades, session.maxLoss];
  };

  it('asks once: the next trading days open by themselves, and a holiday stays closed', async () => {
    expect(await service.today(me, ist('23', '10:00'))).toMatchObject({ needsPanel: true, session: null });
    await service.saveRules(me, RULES, ist('23', '10:00'));
    expect(await limitsOn(ist('23', '10:01'))).toEqual([240, 10, 10_000]);

    expect(await service.today(me, ist('24', '09:00'))).toMatchObject({ needsPanel: false, reason: 'before_market_open', session: null });
    const thursday = await service.today(me, ist('24', '09:16'));
    expect(thursday).toMatchObject({ needsPanel: false, session: { maxTrades: 10, budget: { tradesTaken: 0, elapsedMinutes: 0 } } });
    expect(await service.today(me, ist('25', '10:00'))).toMatchObject({ needsPanel: false, reason: 'not_a_trading_day', session: null });
    expect(await limitsOn(ist('28', '10:00'))).toEqual([240, 10, 10_000]);
  });

  it('opens a day once, however many requests arrive together', async () => {
    await service.saveRules(me, RULES, ist('23', '10:00'));
    const answers = await Promise.all(Array.from({ length: 12 }, () => service.today(me, ist('24', '10:00'))));
    expect(new Set(answers.map((a) => a.session?.id)).size).toBe(1);
    expect(await prisma.disciplineSession.count({ where: { userId: me, tradingDate: '2026-12-24' } })).toBe(1);
  });

  it('a stricter rule starts at once, a looser one on the next trading day', async () => {
    await service.saveRules(me, RULES, ist('23', '10:00'));
    // Fewer trades, more loss, in one change.
    const answer = await service.saveRules(me, { ...RULES, maxTrades: 5, maxLoss: 25_000 }, ist('24', '11:00'));
    expect(answer).toMatchObject({ rules: { maxTrades: 5, maxLoss: 10_000 }, next: { from: '2026-12-28', maxTrades: 5, maxLoss: 25_000 } });
    expect(await limitsOn(ist('24', '11:01'))).toEqual([240, 5, 10_000]);
    expect(await limitsOn(ist('28', '09:20'))).toEqual([240, 5, 25_000]);
    expect(await service.rules(me, ist('28', '09:21'))).toMatchObject({ rules: { maxLoss: 25_000 }, next: null });
  });

  it('a second change of mind replaces the one that waits', async () => {
    await service.saveRules(me, RULES, ist('23', '10:00'));
    await service.saveRules(me, { ...RULES, maxTrades: 20 }, ist('23', '11:00'));
    expect((await service.saveRules(me, RULES, ist('23', '12:00'))).next).toBeNull();
    expect(await limitsOn(ist('24', '10:00'))).toEqual([240, 10, 10_000]);
  });

  it('while no trading day is under way a looser rule holds from the next one', async () => {
    await service.saveRules(me, RULES, ist('23', '10:00'));
    const answer = await service.saveRules(me, { ...RULES, maxLoss: 50_000 }, ist('25', '12:00'));
    expect(answer).toMatchObject({ rules: { maxLoss: 50_000 }, next: null });
    expect(await limitsOn(ist('28', '10:00'))).toEqual([240, 10, 50_000]);
  });

  it('two changes at the same moment never mix or loosen the day', async () => {
    await service.saveRules(me, RULES, ist('23', '10:00'));
    await Promise.all([3, 20, 7, 50].map((maxTrades) => service.saveRules(me, { ...RULES, maxTrades }, ist('23', '11:00'))));
    expect(await limitsOn(ist('23', '11:01'))).toEqual([240, 3, 10_000]);
  });

  it('offers the last limits of somebody who set them by the day, and saves nothing unasked', async () => {
    await service.startSession(me, { maxMinutes: 120, maxTrades: 4, maxLoss: 2_500 }, ist('22', '10:00'));
    expect(await service.rules(me, ist('23', '10:00'))).toEqual({ rules: null, next: null, last: { maxMinutes: 120, maxTrades: 4, maxLoss: 2_500, targetProfit: null, pauseMinutes: 0 } });
    expect(await service.today(me, ist('23', '10:00'))).toMatchObject({ needsPanel: true });
    expect(await prisma.disciplineRules.count({ where: { userId: me } })).toBe(0);
  });

  it('limits an order of a person who did not open the website that day', async () => {
    await service.saveRules(me, { ...RULES, maxTrades: 1 }, ist('23', '10:00'));
    const plan = await service.evaluatePlacement(me, 'open', {}, ist('24', '10:00'));
    expect(plan.sessionId).not.toBeNull();
    await prisma.$transaction((tx) => service.recordPlacement(tx, plan));
    await expect(service.evaluatePlacement(me, 'open', {}, ist('24', '10:05'))).rejects.toMatchObject({ status: 409 });
    // Closing a position is never held up.
    await expect(service.evaluatePlacement(me, 'reduce', {}, ist('24', '10:05'))).resolves.toBeTruthy();
  });

  it('the older route for one day is no way around the rules', async () => {
    await service.saveRules(me, RULES, ist('23', '10:00'));
    const loose = await service.startSession(me, { maxMinutes: 1440, maxTrades: 500, maxLoss: 10_000_000 }, ist('24', '09:20'));
    expect(loose).toMatchObject({ maxMinutes: 240, maxTrades: 10, maxLoss: 10_000 });
    expect(await service.saveRules(me, { ...RULES, maxLoss: 50_000 }, ist('24', '09:21'))).toMatchObject({ rules: { maxLoss: 10_000 } });
  });

  it('closing a position does not start the clock of the day, and its loss counts once the day starts', async () => {
    await service.saveRules(me, RULES, ist('23', '10:00'));
    expect((await service.evaluatePlacement(me, 'reduce', {}, ist('24', '09:16'))).sessionId).toBeNull();
    const instrument = await prisma.instrument.create({ data: { symbol: `TESTRULES${randomUUID().slice(0, 8)}`, displayName: 'TEST DATA', exchange: 'NSE', type: 'EQUITY' } });
    try {
      const order = await prisma.order.create({ data: { userId: me, instrumentId: instrument.id, side: 'SELL', quantity: 1 } });
      await prisma.trade.create({ data: { orderId: order.id, userId: me, instrumentId: instrument.id, side: 'SELL', quantity: 1, fillPrice: 100, charges: 0, realizedPnl: -750, executedAt: ist('24', '09:16') } });
      const { session } = await service.today(me, ist('24', '13:00'));
      expect(session).toMatchObject({ budget: { realizedPnl: -750, elapsedMinutes: 0, remainingLoss: 9_250 } });
    } finally {
      await prisma.trade.deleteMany({ where: { userId: me } });
      await prisma.order.deleteMany({ where: { userId: me } });
      await prisma.instrument.delete({ where: { id: instrument.id } });
    }
  });

  it('lists the limits a person went past, and never those of somebody else', async () => {
    await service.saveRules(me, RULES, ist('23', '10:00'));
    const session = await prisma.disciplineSession.findFirstOrThrow({ where: { userId: me } });
    await prisma.disciplineOverride.create({ data: { sessionId: session.id, userId: me, limitType: 'MAX_TRADES', reason: 'TEST DATA my own reason', tokenNonce: randomUUID() } });
    for (const limit of [undefined, 1, 0, -5, Number.NaN]) expect(await service.overrideHistory(me, { limit })).toMatchObject([{ limitType: 'MAX_TRADES', reason: 'TEST DATA my own reason', tradingDate: '2026-12-23' }]);
    const other = await prisma.user.create({ data: { email: `rules-${randomUUID()}@example.com` } });
    expect(await service.overrideHistory(other.id)).toEqual([]);
  });

  it('refuses numbers outside the bounds, and changes nothing of another person', async () => {
    const other = me;
    await service.saveRules(other, RULES, ist('23', '10:00'));
    me = (await prisma.user.create({ data: { email: `rules-${randomUUID()}@example.com` } })).id;
    for (const wrong of [{ maxTrades: 0 }, { maxTrades: 2.5 }, { maxMinutes: 1441 }, { maxLoss: 0 }, { targetProfit: -1 }]) {
      await expect(service.saveRules(me, { ...RULES, ...wrong }, ist('23', '10:00'))).rejects.toMatchObject({ status: 400 });
    }
    await service.saveRules(me, { ...RULES, maxTrades: 3 }, ist('23', '10:00'));
    expect(await service.rules(other, ist('23', '10:01'))).toMatchObject({ rules: { maxTrades: 10 } });
  });
});
