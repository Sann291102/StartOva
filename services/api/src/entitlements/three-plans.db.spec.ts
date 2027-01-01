/**
 * What the migration gave Basic, Gold and Premium, read from a real Postgres.
 *
 * Skips without TEST_DATABASE_URL; refuses port 5433 (the shared development
 * database). Reads only.
 */
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('three-plans.db.spec refuses to run against port 5433 (the shared development database).');
}

const PLANS = ['intelligence_basic', 'intelligence_gold', 'intelligence_premium'];
const ALL = ['advanced_market_intelligence', 'ai_assistant', 'ai_research', 'ai_tokens', 'backtest_runs', 'intelligence_addon', 'neural_brain', 'paper_trading', 'price_alerts', 'sentinel'];

describe.skipIf(!DATABASE_URL)('the three Intelligence plans in the database', () => {
  let prisma: PrismaClient;
  let plans: Array<{ code: string; active: boolean; graceDays: number; trialDays: number; grants: Array<{ capability: string; quotaMetric: string | null; quotaLimit: number | null; quotaPeriod: string | null }> }>;
  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    plans = await prisma.plan.findMany({ include: { grants: true } });
  });
  afterAll(() => prisma.$disconnect());

  const plan = (code: string) => plans.find((p) => p.code === code)!;
  const capabilities = (code: string) => plan(code).grants.map((g) => g.capability).sort();
  const limits = (capability: string) => Object.fromEntries(PLANS.map((c) => [c, plan(c).grants.find((g) => g.capability === capability)?.quotaLimit]));

  it('opens the agents from Gold up, and everything else for all three', () => {
    expect(capabilities('intelligence_basic')).toEqual(ALL);
    for (const c of ['intelligence_gold', 'intelligence_premium']) expect(capabilities(c)).toEqual([...ALL, 'intelligence_agents'].sort());
    for (const c of PLANS) expect(plan(c)).toMatchObject({ active: true, graceDays: 0, trialDays: 0 });
  });

  it('sets the daily limits', () => {
    expect(limits('ai_assistant')).toEqual({ intelligence_basic: 15, intelligence_gold: 30, intelligence_premium: 50 });
    expect(limits('ai_tokens')).toEqual({ intelligence_basic: 75_000, intelligence_gold: 150_000, intelligence_premium: 250_000 });
    for (const m of ['backtest_runs', 'price_alerts']) expect(limits(m)).toEqual({ intelligence_basic: 10, intelligence_gold: 20, intelligence_premium: 50 });
    expect(plan('intelligence_gold').grants.find((g) => g.capability === 'backtest_runs')).toMatchObject({ quotaMetric: 'backtest.runs', quotaPeriod: 'DAY' });
    expect(plan('intelligence_gold').grants.find((g) => g.capability === 'price_alerts')).toMatchObject({ quotaMetric: null, quotaPeriod: null });
  });

  it('takes nothing from a plan that was sold before', () => {
    for (const old of ['intelligence', 'sentinel_pro', 'startova_ultimate', 'enterprise']) {
      const p = plans.find((x) => x.code === old);
      if (p) expect(capabilities(old), old).toContain('intelligence_agents');
    }
    expect(plan('intelligence')).toBeTruthy();
  });
});
