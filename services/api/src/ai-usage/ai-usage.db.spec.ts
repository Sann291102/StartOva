/**
 * The AI allowance against a real Postgres: the atomic reserve, release,
 * token accounting, admin exemption and the switch.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/ai-usage/ai-usage.db.spec.ts
 *
 * Skips without TEST_DATABASE_URL; refuses port 5433 (the shared development
 * database). It creates its own throwaway @example.com users and deletes
 * their rows afterwards.
 */
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EntitlementsService } from '../entitlements/entitlements.service';
import type { PrismaService } from '../prisma/prisma.service';
import { AiQuotaExceededException } from './ai-quota.exception';
import { AiUsageService } from './ai-usage.service';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
const hasDatabase = DATABASE_URL.length > 0;
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('ai-usage.db.spec refuses to run against port 5433 (the shared development database).');
}

const MARK = `aiusage-${Date.now()}`;
const NOW = new Date('2026-12-22T06:00:00Z'); // 11:30 IST

describe.skipIf(!hasDatabase)('AI allowance (real Postgres)', () => {
  let prisma: PrismaClient;
  let usage: AiUsageService;
  const users: string[] = [];

  async function user(opts: { admin?: boolean; plan?: string } = {}): Promise<string> {
    const u = await prisma.user.create({
      data: {
        email: `${MARK}-${users.length}@example.com`,
        passwordHash: 'not-a-real-hash',
        isAdmin: Boolean(opts.admin),
      } as never,
    });
    users.push(u.id);
    if (opts.plan) {
      const plan = await prisma.plan.findUniqueOrThrow({ where: { code: opts.plan } });
      await prisma.subscription.create({
        data: { userId: u.id, planId: plan.id, status: 'ACTIVE', expiresAt: new Date(Date.now() + 86_400_000) } as never,
      });
    }
    return u.id;
  }

  const counter = async (userId: string, metric: string) =>
    (await prisma.usageCounter.findUnique({
      where: { userId_metric_periodKey: { userId, metric, periodKey: '2026-12-22' } },
    }))?.used ?? 0;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const p = prisma as unknown as PrismaService;
    usage = new AiUsageService(p, new EntitlementsService(p));
  });

  afterEach(() => {
    delete process.env.AI_QUOTA_ENFORCED;
    delete process.env.AI_MAX_TOKENS_PER_REQUEST;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.usageCounter.deleteMany({ where: { userId: { in: users } } });
    await prisma.subscription.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('the migration gives Free 5/40,000 and Intelligence 50/250,000 with AI research', async () => {
    const grants = await prisma.planGrant.findMany({
      where: { plan: { code: { in: ['free', 'intelligence'] } }, capability: { in: ['ai_assistant', 'ai_tokens', 'ai_research'] } },
      include: { plan: { select: { code: true } } },
    });
    const by = (code: string, cap: string) => grants.find((g) => g.plan.code === code && g.capability === cap);
    expect(by('free', 'ai_assistant')?.quotaLimit).toBe(5);
    expect(by('free', 'ai_tokens')?.quotaLimit).toBe(40_000);
    expect(by('free', 'ai_research')).toBeUndefined();
    expect(by('intelligence', 'ai_assistant')?.quotaLimit).toBe(50);
    expect(by('intelligence', 'ai_tokens')?.quotaLimit).toBe(250_000);
    expect(by('intelligence', 'ai_research')).toBeDefined();
  });

  it('ten concurrent requests against a limit of five: exactly five are counted', async () => {
    const id = await user();
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => usage.reserve(id, 'tara', NOW)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(refused).toHaveLength(5);
    for (const r of refused) {
      expect(r.reason).toBeInstanceOf(AiQuotaExceededException);
      const body = (r.reason as AiQuotaExceededException).getResponse() as Record<string, unknown>;
      expect(body).toMatchObject({ statusCode: 429, code: 'ai_quota_exhausted', metric: 'requests', limit: 5, used: 5 });
      expect(body.resetsAt).toBe('2026-12-22T18:30:00.000Z');
    }
    expect(await counter(id, 'ai.requests')).toBe(5);
  });

  it('a request that never reached a model is released; one that did keeps its count and adds tokens', async () => {
    const id = await user();
    const a = await usage.reserve(id, 'tara', NOW);
    await usage.settle(a, { tokens: 0, modelCalled: false });
    expect(await counter(id, 'ai.requests')).toBe(0);

    const b = await usage.reserve(id, 'tara', NOW);
    await usage.settle(b, { tokens: 1234, modelCalled: true });
    await usage.settle(b, { tokens: 9999, modelCalled: true }); // settling twice changes nothing
    expect(await counter(id, 'ai.requests')).toBe(1);
    expect(await counter(id, 'ai.tokens')).toBe(1234);
  });

  it('refuses once the day\'s tokens are spent, and caps a request to what is left', async () => {
    const id = await user();
    const first = await usage.reserve(id, 'tara', NOW);
    expect(first.tokenBudget).toBe(40_000);
    await usage.settle(first, { tokens: 30_000, modelCalled: true });

    const second = await usage.reserve(id, 'tara', NOW);
    expect(second.tokenBudget).toBe(10_000);
    await usage.settle(second, { tokens: 10_500, modelCalled: true });

    await expect(usage.reserve(id, 'tara', NOW)).rejects.toMatchObject({ state: { metric: 'tokens', limit: 40_000, used: 40_500 } });
    expect(await counter(id, 'ai.requests')).toBe(2);
  });

  it('an Intelligence customer gets 50 a day', async () => {
    const id = await user({ plan: 'intelligence' });
    const snap = await usage.usage(id, NOW);
    expect(snap.requests).toEqual({ used: 0, limit: 50, remaining: 50 });
    expect(snap.tokens).toEqual({ used: 0, limit: 250_000, remaining: 250_000 });
    expect(snap.resetsAt).toBe('2026-12-22T18:30:00.000Z');
  });

  it('an admin is never refused but is counted (owner D7)', async () => {
    const id = await user({ admin: true });
    for (let i = 0; i < 7; i++) {
      const r = await usage.reserve(id, 'tara', NOW);
      await usage.settle(r, { tokens: 100, modelCalled: true });
    }
    expect(await counter(id, 'ai.requests')).toBe(7);
    expect(await counter(id, 'ai.tokens')).toBe(700);
    expect((await usage.usage(id, NOW)).exempt).toBe(true);
  });

  it('with AI_QUOTA_ENFORCED=off nobody is refused, and everything is still counted', async () => {
    process.env.AI_QUOTA_ENFORCED = 'off';
    const id = await user();
    for (let i = 0; i < 6; i++) await usage.reserve(id, 'tara', NOW);
    expect(await counter(id, 'ai.requests')).toBe(6);
  });

  it('the next IST day starts from zero', async () => {
    const id = await user();
    for (let i = 0; i < 5; i++) await usage.reserve(id, 'tara', NOW);
    await expect(usage.reserve(id, 'tara', NOW)).rejects.toBeInstanceOf(AiQuotaExceededException);
    const tomorrow = new Date('2026-12-22T18:30:00Z'); // midnight IST
    await expect(usage.reserve(id, 'tara', tomorrow)).resolves.toMatchObject({ periodKey: '2026-12-23' });
  });
});
