/**
 * Price alerts against a REAL Postgres: one message per alert, the limit of the
 * plan, and nobody reads or changes another person's. Prices are TEST DATA.
 *
 *     TEST_DATABASE_URL=postgresql://…:5445/… npx vitest run src/alerts/alerts.db.spec.ts
 *
 * Skips without TEST_DATABASE_URL and refuses port 5433 (the owner's database).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeaderElectionService } from '../common/leader-election';
import { EntitlementsService } from '../entitlements/entitlements.service';
import type { EmailService } from '../mail/email.service';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import type { MarketPriceService } from '../sim/market-price.service';
import { alertText, alertTitle, isMet, valueOf } from './alert-rules';
import { AlertsService } from './alerts.service';

describe('when an alert is met', () => {
  const q = (ltp: number, previousClose: number | null = 100) => ({ ltp, previousClose });
  it('at the value, beyond it after a jump, and never without a price', () => {
    expect([isMet('ABOVE', 110, q(109.99)), isMet('ABOVE', 110, q(110)), isMet('ABOVE', 110, q(150))]).toEqual([false, true, true]);
    expect([isMet('BELOW', 90, q(90.01)), isMet('BELOW', 90, q(90)), isMet('BELOW', 90, q(0))]).toEqual([false, true, false]);
  });
  it('counts a move of the day up and down, and only from a known close', () => {
    expect([isMet('MOVE', 3, q(103)), isMet('MOVE', 3, q(97)), isMet('MOVE', 3, q(102.9)), isMet('MOVE', 3, q(150, null))]).toEqual([true, true, false, false]);
    expect([valueOf('MOVE', q(97)), valueOf('MOVE', q(97, null)), valueOf('ABOVE', q(2450))]).toEqual(['−3.00%', null, '2,450.00']);
  });
  it('says what happened and not what to do', () => {
    const text = `${alertTitle('METAL02', 'ABOVE', 2300)} ${alertText('ABOVE', '2,300.53', new Date('2026-12-21T20:00:00Z'))}`;
    expect(text).toBe('METAL02 reached 2,300 from below The price was 2,300.53. Your alert, set 22 Dec.');
    expect(text).not.toMatch(/\b(buy|sell|target|stop)\b/i);
  });
});

const URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(URL)) throw new Error('alerts.db.spec refuses to run against port 5433.');

describe.skipIf(!URL)('price alerts (real Postgres)', () => {
  let prisma: PrismaService;
  let alerts: AlertsService;
  let me: string;
  let other: string;
  const users: string[] = [];
  const email = { dispatch: vi.fn() };
  /** What the bridge answers now; an Error when it is away. */
  let price: number | Error = 100;
  // Its own symbol, so that alerts of other test files are never touched.
  const SYMBOL = `TESTAL${randomUUID().slice(0, 6).toUpperCase()}`;

  const service = () => {
    const prices = {
      liveQuotes: async (symbols: string[]) => {
        if (price instanceof Error) throw price;
        return symbols.filter((s) => s === SYMBOL).map((symbol) => ({ symbol, ltp: price, previousClose: 100 }));
      },
      resolveInstrument: async () => ({ displayName: 'TEST DATA' }),
    };
    return new AlertsService(prisma, prices as unknown as MarketPriceService, new NotificationService(prisma), new EntitlementsService(prisma), {} as LeaderElectionService, email as unknown as EmailService);
  };
  const person = async (verified = true) => {
    const { id } = await prisma.user.create({ data: { email: `alerts-${randomUUID()}@example.com`, emailVerifiedAt: verified ? new Date() : null } });
    users.push(id);
    return id;
  };
  const messages = (userId: string) => prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  const above = (value: number, over = {}) => alerts.create(me, { symbol: SYMBOL, kind: 'ABOVE', value, ...over });

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    prisma = new PrismaService();
    await prisma.$connect();
  }, 60_000);
  beforeEach(async () => {
    price = 100;
    email.dispatch.mockClear();
    alerts = service();
    [me, other] = [await person(), await person()];
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.notification.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('sends exactly one message, also from two servers at once and after a restart', async () => {
    await above(110, { byEmail: true });
    await alerts.pass();
    expect(await messages(me)).toEqual([]);
    price = 131; // It jumped over the value.
    await Promise.all([alerts.pass(), service().pass(), service().pass()]);
    await service().pass();
    expect(await messages(me)).toMatchObject([{ title: `${SYMBOL} reached 110 from below`, metadata: { kind: 'price_alert' } }]);
    expect(email.dispatch).toHaveBeenCalledTimes(1);
    expect((await alerts.list(me)).alerts).toMatchObject([{ state: 'SENT', sentValue: '131.00' }]);
  });

  it('turned on again it is sent once more, but not while the value is reached', async () => {
    const { id } = await above(110);
    price = 111;
    await alerts.pass();
    await expect(alerts.change(me, id, { paused: false })).rejects.toThrow(/is there already, at 111.00/);
    price = 100;
    expect(await alerts.change(me, id, { paused: false })).toMatchObject({ state: 'ACTIVE', sentAt: null });
    price = 112;
    await alerts.pass();
    expect(await messages(me)).toHaveLength(2);
  });

  it('refuses a value that is reached already, a stock without a price, and everything while prices are away', async () => {
    await expect(above(100)).rejects.toMatchObject({ status: 400 });
    await expect(alerts.create(me, { symbol: 'NOSUCH', kind: 'BELOW', value: 5 })).rejects.toThrow(/no live price/);
    const { id } = await above(110);
    price = new Error('bridge away');
    await expect(above(120)).rejects.toMatchObject({ status: 503 });
    await expect(alerts.pass()).rejects.toThrow('bridge away');
    price = 115;
    await alerts.pass();
    expect((await alerts.list(me)).alerts.find((a) => a.id === id)?.state).toBe('SENT');
  });

  it('makes one alert when the same is asked for twice at once', async () => {
    const both = await Promise.allSettled([above(110), above(110)]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await alerts.list(me)).toMatchObject({ used: 1 });
  });

  it('a paused one is silent; pausing and deleting work without a price', async () => {
    const { id } = await above(110);
    price = new Error('bridge away');
    expect(await alerts.change(me, id, { paused: true })).toMatchObject({ state: 'PAUSED' });
    price = 120;
    await alerts.pass();
    expect(await messages(me)).toEqual([]);
    await alerts.remove(me, id);
    expect(await alerts.list(me)).toMatchObject({ alerts: [], used: 0 });
  });

  it('holds the limit of the plan, also for requests that come together', async () => {
    const limit = await alerts.limitFor(me);
    const all = await Promise.allSettled(Array.from({ length: limit + 3 }, (_, i) => above(110 + i)));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(limit);
    expect(await alerts.list(me)).toMatchObject({ used: limit, limit });
    // A sent one gives its place back, and takes it again when it is turned on.
    // Which of them got a place is chance, so the price goes just past the lowest.
    price = Math.min(...(await alerts.list(me)).alerts.map((a) => a.value)) + 0.5;
    await alerts.pass();
    const sent = (await alerts.list(me)).alerts.find((a) => a.state === 'SENT')!;
    await above(200);
    price = 100;
    await expect(alerts.change(me, sent.id, { paused: false })).rejects.toMatchObject({ status: 409 });
  });

  it('is only the person’s own, and an address that is not confirmed gets no email', async () => {
    const { id } = await above(110);
    expect((await alerts.list(other)).alerts).toEqual([]);
    await expect(alerts.change(other, id, { paused: true })).rejects.toMatchObject({ status: 404 });
    await expect(alerts.remove(other, id)).rejects.toMatchObject({ status: 404 });

    const unconfirmed = await person(false);
    await alerts.create(unconfirmed, { symbol: SYMBOL, kind: 'MOVE', value: 5, byEmail: true });
    price = 94;
    await alerts.pass();
    expect(await messages(unconfirmed)).toHaveLength(1);
    expect(email.dispatch).not.toHaveBeenCalled();

    const [message] = await messages(unconfirmed);
    const feed = new NotificationService(prisma);
    await expect(feed.remove(me, message.id)).rejects.toMatchObject({ status: 404 });
    await feed.remove(unconfirmed, message.id);
    expect(await messages(unconfirmed)).toEqual([]);
  });

  it('an alert on a line follows the line, says where it stood, and is changed on the chart only', async () => {
    // The stamp of today's daily candle, also when it is still night.
    const from = `${new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)}T00:00:00.000Z`;
    const line = (over = {}) => alerts.create(me, { symbol: SYMBOL, kind: 'LINE_ABOVE', value: 110, line: { from, step: 0 }, ...over });
    await expect(alerts.create(me, { symbol: SYMBOL, kind: 'LINE_ABOVE', value: 110 })).rejects.toMatchObject({ status: 400 });
    await expect(alerts.create(me, { symbol: SYMBOL, kind: 'ABOVE', value: 110, line: { from, step: 0 } })).rejects.toMatchObject({ status: 400 });
    await expect(line({ line: { from: '2020-01-01T00:00:00Z', step: 0 } })).rejects.toMatchObject({ status: 400 });
    await expect(line({ line: { from: new Date(Date.now() + 2 * 86_400_000).toISOString(), step: 0 } })).rejects.toMatchObject({ status: 400 });
    await expect(line({ value: 90 })).rejects.toMatchObject({ status: 400 });
    const made = await line();
    expect(made).toMatchObject({ kind: 'LINE_ABOVE', lineNow: 110, state: 'ACTIVE' });
    await expect(line()).rejects.toMatchObject({ status: 409 });
    await expect(alerts.change(me, made.id, { value: 120 })).rejects.toMatchObject({ status: 400 });
    await expect(alerts.change(me, made.id, { kind: 'ABOVE' })).rejects.toMatchObject({ status: 400 });
    price = 109;
    await alerts.pass();
    expect(await messages(me)).toHaveLength(0);
    price = 110.5;
    await alerts.pass();
    await alerts.pass();
    const sent = await messages(me);
    expect(sent.map((m) => m.title)).toEqual([`${SYMBOL} reached your line from below`]);
    expect(sent[0].body).toContain('The price was 110.50, your line stood at 110.00.');
  });
});
