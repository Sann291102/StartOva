/**
 * The daily backtest runs against a real Postgres: twenty runs sent together,
 * the day's number, giving a run back, cancelling, and another person's run.
 *
 * Skips without TEST_DATABASE_URL; refuses port 5433 (the shared development
 * database). Creates its own throwaway @example.com people and deletes them.
 */
import { BadGatewayException, GatewayTimeoutException, ServiceUnavailableException, ValidationPipe } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LeaderElectionService } from '../common/leader-election';
import { EntitlementsService } from '../entitlements/entitlements.service';
import type { PrismaService } from '../prisma/prisma.service';
import { BacktestAllowance, dailyRunLimit } from './backtest-allowance';
import { BacktestChoices } from './backtest-choices';
import { CompareBacktestsDto, CreateBacktestDto } from './backtest.controller';
import { BacktestRunnerService, publicFailureReason } from './backtest-runner.service';
import { BacktestService } from './backtest.service';
import { BacktestScanRejected, type SentinelBacktestClient } from './sentinel-backtest.client';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('backtest-allowance.db.spec refuses to run against port 5433 (the shared development database).');
}

const RUN = {
  symbol: 'NIFTY',
  exchange: 'NSE',
  timeframe: '15m',
  startAt: '2026-06-01T00:00:00Z',
  endAt: '2026-07-01T00:00:00Z',
};
const MARK = `btruns-${Date.now()}`;

describe('the number of runs a plan gives', () => {
  const grant = (quotaLimit: number | null) => ({ capability: 'backtest_runs', quotaLimit });
  it('takes the best live plan, then the free plan, then the default', () => {
    expect(dailyRunLimit([grant(20), grant(5)], 5)).toBe(20);
    expect(dailyRunLimit([{ capability: 'ai_tokens', quotaLimit: 9 }], 7)).toBe(7);
    expect(dailyRunLimit([], undefined)).toBe(5);
    expect(dailyRunLimit([grant(0)], 5)).toBe(0);
  });
});

describe('what a customer reads when a run fails', () => {
  it('keeps the sentence about their own request, and never an internal one', () => {
    expect(publicFailureReason(new BacktestScanRejected('{"message":"Unknown symbol ABC."}'))).toBe('Unknown symbol ABC.');
    for (const err of [
      new ServiceUnavailableException('SENTINEL_SERVICE_TOKEN is not configured'),
      new GatewayTimeoutException('Sentinel did not complete the replay within 300000ms'),
      new BadGatewayException('Sentinel service unreachable: ECONNREFUSED 127.0.0.1:4010'),
      new Error('Invalid `prisma.backtest.create()` invocation'),
    ]) {
      expect(publicFailureReason(err)).not.toMatch(/sentinel|token|ECONN|127\.0|prisma/i);
    }
  });
});

describe('the body of a new run', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const check = (body: object) => pipe.transform(body, { type: 'body', metatype: CreateBacktestDto });
  it('accepts a normal run', async () => {
    await expect(check(RUN)).resolves.toMatchObject({ symbol: 'NIFTY' });
  });
  it.each([
    ['a date that is not a date', { startAt: 'yesterday' }],
    ['a bar size that does not exist', { timeframe: '7m' }],
    ['a very long name', { label: 'x'.repeat(81) }],
    ['a very long symbol', { symbol: 'X'.repeat(41) }],
    ['an unknown way of sizing', { sizingMode: 'ALL_IN' }],
    ['a capital with no end', { initialCapital: 1e15 }],
    ['no open position at all', { maxOpenPositions: 0 }],
  ])('refuses %s', async (_name, change) => {
    await expect(check({ ...RUN, ...change })).rejects.toMatchObject({ status: 400 });
  });
  it('compares two to six runs', async () => {
    const compare = (ids: string[]) => pipe.transform({ ids }, { type: 'body', metatype: CompareBacktestsDto });
    await expect(compare(['a'])).rejects.toMatchObject({ status: 400 });
    await expect(compare(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).rejects.toMatchObject({ status: 400 });
    await expect(compare(['a', 'b'])).resolves.toBeDefined();
  });
});

describe.skipIf(!DATABASE_URL)('backtest runs of a day (real Postgres)', () => {
  let prisma: PrismaClient;
  let allowance: BacktestAllowance;
  let backtests: BacktestService;
  const people: string[] = [];

  async function person(plan?: string): Promise<string> {
    const u = await prisma.user.create({
      data: { email: `${MARK}-${people.length}@example.com`, passwordHash: 'not-a-real-hash' } as never,
    });
    people.push(u.id);
    if (plan) {
      const row = await prisma.plan.findUniqueOrThrow({ where: { code: plan } });
      await prisma.subscription.create({
        data: { userId: u.id, planId: row.id, status: 'ACTIVE', expiresAt: new Date(Date.now() + 86_400_000) } as never,
      });
    }
    return u.id;
  }
  const finishAll = (userId: string) =>
    prisma.backtest.updateMany({ where: { userId, status: 'QUEUED' }, data: { status: 'COMPLETED' } });
  const used = async (userId: string) => (await allowance.usage(userId)).used;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const p = prisma as unknown as PrismaService;
    allowance = new BacktestAllowance(p, new EntitlementsService(p));
    backtests = new BacktestService(p, allowance, new BacktestChoices(p, { strategies: async () => [] } as never));
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.backtest.deleteMany({ where: { userId: { in: people } } });
    await prisma.usageCounter.deleteMany({ where: { userId: { in: people } } });
    await prisma.subscription.deleteMany({ where: { userId: { in: people } } });
    await prisma.user.deleteMany({ where: { id: { in: people } } });
    await prisma.$disconnect();
  });

  it('the migration gives 5 runs to Free and 20 to Intelligence', async () => {
    expect(await allowance.limitFor(await person())).toBe(5);
    expect(await allowance.limitFor(await person('intelligence'))).toBe(20);
  });

  it('twenty runs sent together: three wait, and only those three are counted', async () => {
    const id = await person('intelligence');
    const sent = await Promise.allSettled(Array.from({ length: 20 }, () => backtests.create(id, RUN)));
    expect(sent.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(await prisma.backtest.count({ where: { userId: id } })).toBe(3);
    expect(await used(id)).toBe(3);
  }, 30_000);

  it('the sixth run of a free day is refused with 429 and saves nothing', async () => {
    const id = await person();
    for (let i = 0; i < 5; i += 1) {
      await backtests.create(id, RUN);
      await finishAll(id);
    }
    await expect(backtests.create(id, RUN)).rejects.toMatchObject({
      status: 429,
      response: { code: 'backtest_runs_exhausted', limit: 5 },
    });
    expect(await prisma.backtest.count({ where: { userId: id } })).toBe(5);
    expect(await allowance.usage(id)).toMatchObject({ limit: 5, used: 5, remaining: 0 });
  });

  it('a strategy of the paper agents is refused, and nothing is saved or counted', async () => {
    const id = await person();
    await expect(backtests.create(id, { ...RUN, strategyId: 'agent-trend-momentum' })).rejects.toMatchObject({ status: 400 });
    expect((await allowance.usage(id)).used).toBe(0);
  });

  it('a run that is refused for its settings is not counted', async () => {
    const id = await person();
    await expect(backtests.create(id, { ...RUN, endAt: RUN.startAt })).rejects.toMatchObject({ status: 400 });
    expect(await used(id)).toBe(0);
  });

  it('cancelling gives back a waiting run, and not one that had started', async () => {
    const id = await person();
    const waiting = await backtests.create(id, RUN);
    await expect(backtests.cancel(id, waiting.id)).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(await used(id)).toBe(0);
    await expect(backtests.cancel(id, waiting.id)).rejects.toMatchObject({ status: 409 });
    expect(await used(id)).toBe(0);

    const started = await backtests.create(id, RUN);
    await prisma.backtest.update({ where: { id: started.id }, data: { status: 'RUNNING' } });
    await backtests.cancel(id, started.id);
    expect(await used(id)).toBe(1);
  });

  it('another person can neither read nor cancel a run', async () => {
    const owner = await person();
    const other = await person();
    const run = await backtests.create(owner, RUN);
    await expect(backtests.get(other, run.id)).rejects.toMatchObject({ status: 404 });
    await expect(backtests.trades(other, run.id)).rejects.toMatchObject({ status: 404 });
    await expect(backtests.cancel(other, run.id)).rejects.toMatchObject({ status: 404 });
    expect((await backtests.get(owner, run.id)).status).toBe('QUEUED');
    expect(await used(owner)).toBe(1);
  });

  it('a run that failed because our service was away is given back; a timeout is not', async () => {
    const id = await person();
    const runner = (err: Error) =>
      new BacktestRunnerService(
        prisma as unknown as PrismaService,
        { scan: () => Promise.reject(err) } as unknown as SentinelBacktestClient,
        {} as LeaderElectionService,
        allowance,
      );
    const go = async (err: Error) => {
      const run = await backtests.create(id, RUN);
      await prisma.backtest.update({ where: { id: run.id }, data: { status: 'RUNNING' } });
      await runner(err).execute(run.id);
      return backtests.get(id, run.id);
    };
    expect(await go(new ServiceUnavailableException('SENTINEL_SERVICE_TOKEN missing'))).toMatchObject({
      status: 'FAILED',
      failureReason: 'Backtesting is unavailable right now. Nothing was saved. Try again later.',
    });
    expect(await used(id)).toBe(0);
    expect((await go(new GatewayTimeoutException('slow'))).status).toBe('FAILED');
    expect(await used(id)).toBe(1);
  });
});
