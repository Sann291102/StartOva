import { PrismaClient, InstrumentType } from '@prisma/client';
// Default import, not `import * as`: this file has no `"type"` in its
// package.json, so Node reparses it as ESM once it sees `import` syntax, and
// bcryptjs v2 is CommonJS. A namespace import then exposes the exports under
// `.default` and `bcrypt.hash` is undefined at runtime.
import bcrypt from 'bcryptjs';
import { mayCreateDemoAccount } from '../src/demo-account';
const prisma = new PrismaClient();

const expiry = new Date('2026-07-30T00:00:00.000Z');

async function upsertInstrument(data: any, ltp: string, prev: string) {
  const instrument = await prisma.instrument.upsert({
    where: { symbol: data.symbol },
    update: data,
    create: data,
  });
  const existing = await prisma.quote.findFirst({ where: { instrumentId: instrument.id } });
  if (existing) {
    await prisma.quote.update({ where: { id: existing.id }, data: { ltp, previousClose: prev, source: 'simulated' } });
  } else {
    await prisma.quote.create({ data: { instrumentId: instrument.id, ltp, previousClose: prev, source: 'simulated' } });
  }
  return instrument;
}

async function main() {
  await upsertInstrument({
    symbol: 'NIFTY', displayName: 'NIFTY 50', type: InstrumentType.INDEX, exchange: 'NSE', lotSize: 1
  }, '24850.00', '24720.00');

  await upsertInstrument({
    symbol: 'BANKNIFTY', displayName: 'NIFTY BANK', type: InstrumentType.INDEX, exchange: 'NSE', lotSize: 1
  }, '52750.00', '52510.00');

  // Milestone 4, Step 2 (Market Data): the Index Dashboard needs 5 indices;
  // only NIFTY/BANKNIFTY existed. Data-only addition — existing Instrument
  // model, no schema change.
  await upsertInstrument({
    symbol: 'FINNIFTY', displayName: 'NIFTY FIN SERVICE', type: InstrumentType.INDEX, exchange: 'NSE', lotSize: 1
  }, '26480.90', '26396.70');

  await upsertInstrument({
    symbol: 'MIDCPNIFTY', displayName: 'NIFTY MIDCAP SELECT', type: InstrumentType.INDEX, exchange: 'NSE', lotSize: 1
  }, '13120.50', '13074.60');

  await upsertInstrument({
    symbol: 'SENSEX', displayName: 'BSE SENSEX', type: InstrumentType.INDEX, exchange: 'BSE', lotSize: 1
  }, '78250.60', '77848.50');

  const strikes = [24700, 24800, 24900, 52600, 52700, 52800];
  for (const strike of strikes) {
    const underlying = strike < 30000 ? 'NIFTY' : 'BANKNIFTY';
    const lotSize = underlying === 'NIFTY' ? 75 : 35;
    for (const optionType of ['CE', 'PE']) {
      const symbol = `${underlying}26JUL${strike}${optionType}`;
      const ltp = optionType === 'CE' ? (Math.max(50, Math.random() * 220 + 80)).toFixed(2) : (Math.max(50, Math.random() * 210 + 70)).toFixed(2);
      await upsertInstrument({
        symbol,
        displayName: `${underlying} ${expiry.toISOString().slice(0,10)} ${strike} ${optionType}`,
        type: InstrumentType.OPTION,
        exchange: 'NSE',
        underlying,
        expiryDate: expiry,
        strikePrice: strike,
        optionType,
        lotSize,
      }, ltp, (Number(ltp) * 0.96).toFixed(2));
    }
  }
  console.log('Seeded StartOva prototype instruments and quotes');

  await seedPlans();
}

// Subscription plans + capability grants (entitlement architecture, Q7).
// Grants use the capability keys from @startova/types (Capability enum).
async function seedPlans() {
  const plans: {
    code: string;
    name: string;
    description: string;
    trialDays: number;
    graceDays: number;
    grants: { capability: string; quotaMetric?: string; quotaLimit?: number; quotaPeriod?: 'DAY' | 'MONTH' }[];
  }[] = [
    {
      code: 'free',
      name: 'Free',
      description: 'Paper trading with a realistic virtual account.',
      trialDays: 0,
      graceDays: 0,
      // AI allowance: migration 20261222120000_ai_usage_allowance.
      grants: [
        { capability: 'paper_trading' },
        { capability: 'ai_assistant', quotaMetric: 'ai.requests', quotaLimit: 5, quotaPeriod: 'DAY' },
        { capability: 'ai_tokens', quotaMetric: 'ai.tokens', quotaLimit: 40000, quotaPeriod: 'DAY' },
        { capability: 'backtest_runs', quotaMetric: 'backtest.runs', quotaLimit: 5, quotaPeriod: 'DAY' },
        { capability: 'price_alerts', quotaLimit: 5 },
      ],
    },
    {
      // Sold as a monthly Stripe subscription. Also inserted by migration
      // 20261116000000_email_auth_stripe_billing, because the seed does not
      // run in production.
      code: 'learning_pro',
      name: 'Learning Pro',
      description: 'Every Learning Hub course, billed monthly.',
      trialDays: 0,
      graceDays: 3,
      grants: [{ capability: 'learning_pro' }],
    },
    {
      code: 'startova_pro',
      name: 'StartOva Pro',
      description: 'AI Research and the Neural Brain on top of paper trading.',
      trialDays: 14,
      graceDays: 3,
      grants: [
        { capability: 'paper_trading' },
        { capability: 'ai_research', quotaMetric: 'ai_requests', quotaLimit: 200, quotaPeriod: 'DAY' },
        { capability: 'neural_brain', quotaMetric: 'ai_requests', quotaLimit: 200, quotaPeriod: 'DAY' },
        { capability: 'ai_assistant', quotaMetric: 'ai.requests', quotaLimit: 50, quotaPeriod: 'DAY' },
        { capability: 'ai_tokens', quotaMetric: 'ai.tokens', quotaLimit: 250000, quotaPeriod: 'DAY' },
        { capability: 'backtest_runs', quotaMetric: 'backtest.runs', quotaLimit: 20, quotaPeriod: 'DAY' },
        { capability: 'price_alerts', quotaLimit: 20 },
      ],
    },
    {
      code: 'sentinel_pro',
      name: 'StartOva Intelligence (earlier plan)',
      description: 'The plan that StartOva Intelligence replaced. Existing subscriptions renew on it.',
      trialDays: 7,
      graceDays: 3,
      grants: [
        { capability: 'intelligence_agents' },
        { capability: 'paper_trading' },
        { capability: 'sentinel', quotaMetric: 'sentinel_requests', quotaLimit: 500, quotaPeriod: 'DAY' },
        { capability: 'advanced_market_intelligence' },
        { capability: 'neural_brain', quotaMetric: 'ai_requests', quotaLimit: 300, quotaPeriod: 'DAY' },
        { capability: 'ai_assistant', quotaMetric: 'ai.requests', quotaLimit: 50, quotaPeriod: 'DAY' },
        { capability: 'ai_tokens', quotaMetric: 'ai.tokens', quotaLimit: 250000, quotaPeriod: 'DAY' },
        { capability: 'backtest_runs', quotaMetric: 'backtest.runs', quotaLimit: 20, quotaPeriod: 'DAY' },
        { capability: 'price_alerts', quotaLimit: 20 },
        { capability: 'ai_research' },
      ],
    },
    // Owner pricing 2026-12-22 (also inserted by migration 20261222090000 for production).
    {
      code: 'intelligence',
      name: 'StartOva Intelligence',
      description: "Live market structure, the agents' reading and the evidence behind it. Prepaid pass.",
      trialDays: 0,
      graceDays: 0,
      grants: [
        { capability: 'sentinel', quotaMetric: 'sentinel_requests', quotaLimit: 500, quotaPeriod: 'DAY' },
        { capability: 'intelligence_addon' },
        { capability: 'intelligence_agents' },
        { capability: 'paper_trading' },
        { capability: 'advanced_market_intelligence' },
        { capability: 'neural_brain', quotaMetric: 'ai_requests', quotaLimit: 300, quotaPeriod: 'DAY' },
        { capability: 'ai_assistant', quotaMetric: 'ai.requests', quotaLimit: 50, quotaPeriod: 'DAY' },
        { capability: 'ai_tokens', quotaMetric: 'ai.tokens', quotaLimit: 250000, quotaPeriod: 'DAY' },
        { capability: 'backtest_runs', quotaMetric: 'backtest.runs', quotaLimit: 20, quotaPeriod: 'DAY' },
        { capability: 'price_alerts', quotaLimit: 20 },
        { capability: 'ai_research' },
      ],
    },
    // Owner decisions 2027-01-01 (also inserted by migration 20270104100000 for production).
    ...(
      [
        ['basic', 'Basic', 15, 75000, 10, false],
        ['gold', 'Gold', 30, 150000, 20, true],
        ['premium', 'Premium', 50, 250000, 50, true],
      ] as const
    ).map(([key, word, questions, tokens, daily, agents]) => ({
      code: `intelligence_${key}`,
      name: `StartOva Intelligence ${word}`,
      description: `StartOva Intelligence, ${word} plan. Paid once for 28 days.`,
      trialDays: 0,
      graceDays: 0,
      grants: [
        { capability: 'sentinel', quotaMetric: 'sentinel_requests', quotaLimit: 500, quotaPeriod: 'DAY' as const },
        { capability: 'intelligence_addon' },
        { capability: 'paper_trading' },
        { capability: 'advanced_market_intelligence' },
        { capability: 'neural_brain', quotaMetric: 'ai_requests', quotaLimit: 300, quotaPeriod: 'DAY' as const },
        { capability: 'ai_assistant', quotaMetric: 'ai.requests', quotaLimit: questions, quotaPeriod: 'DAY' as const },
        { capability: 'ai_tokens', quotaMetric: 'ai.tokens', quotaLimit: tokens, quotaPeriod: 'DAY' as const },
        { capability: 'backtest_runs', quotaMetric: 'backtest.runs', quotaLimit: daily, quotaPeriod: 'DAY' as const },
        { capability: 'price_alerts', quotaLimit: daily },
        { capability: 'ai_research' },
        ...(agents ? [{ capability: 'intelligence_agents' }] : []),
      ],
    })),
    {
      code: 'autonomous_paper',
      name: 'Autonomous Paper Trading',
      description: 'Add-on to StartOva Intelligence: the agent opens and closes simulated (paper) trades from Intelligence research. Paper only. Prepaid pass.',
      trialDays: 0,
      graceDays: 0,
      grants: [{ capability: 'paper_autopilot' }],
    },
    {
      code: 'startova_ultimate',
      name: 'StartOva Ultimate',
      description: 'Everything: StartOva Intelligence, AI Research, portfolio intelligence and premium agents.',
      trialDays: 7,
      graceDays: 5,
      grants: [
        { capability: 'intelligence_agents' },
        { capability: 'paper_trading' },
        { capability: 'sentinel', quotaMetric: 'sentinel_requests', quotaLimit: 2000, quotaPeriod: 'DAY' },
        { capability: 'ai_research', quotaMetric: 'ai_requests', quotaLimit: 1000, quotaPeriod: 'DAY' },
        { capability: 'neural_brain', quotaMetric: 'ai_requests', quotaLimit: 1000, quotaPeriod: 'DAY' },
        { capability: 'advanced_market_intelligence' },
        { capability: 'portfolio_intelligence' },
        { capability: 'premium_agents' },
        { capability: 'ai_assistant', quotaMetric: 'ai.requests', quotaLimit: 50, quotaPeriod: 'DAY' },
        { capability: 'ai_tokens', quotaMetric: 'ai.tokens', quotaLimit: 250000, quotaPeriod: 'DAY' },
        { capability: 'backtest_runs', quotaMetric: 'backtest.runs', quotaLimit: 20, quotaPeriod: 'DAY' },
        { capability: 'price_alerts', quotaLimit: 20 },
      ],
    },
    {
      code: 'enterprise',
      name: 'Enterprise',
      description: 'Organization plan — unmetered capabilities, custom terms.',
      trialDays: 0,
      graceDays: 15,
      grants: [
        { capability: 'intelligence_agents' },
        { capability: 'paper_trading' },
        { capability: 'sentinel' },
        { capability: 'ai_research' },
        { capability: 'neural_brain' },
        { capability: 'advanced_market_intelligence' },
        { capability: 'portfolio_intelligence' },
        { capability: 'premium_agents' },
        { capability: 'ai_assistant', quotaMetric: 'ai.requests', quotaLimit: 50, quotaPeriod: 'DAY' },
        { capability: 'ai_tokens', quotaMetric: 'ai.tokens', quotaLimit: 250000, quotaPeriod: 'DAY' },
        { capability: 'backtest_runs', quotaMetric: 'backtest.runs', quotaLimit: 20, quotaPeriod: 'DAY' },
        { capability: 'price_alerts', quotaLimit: 20 },
      ],
    },
  ];

  for (const p of plans) {
    const plan = await prisma.plan.upsert({
      where: { code: p.code },
      update: { name: p.name, description: p.description, trialDays: p.trialDays, graceDays: p.graceDays, active: true },
      create: { code: p.code, name: p.name, description: p.description, trialDays: p.trialDays, graceDays: p.graceDays },
    });
    await prisma.planGrant.deleteMany({ where: { planId: plan.id } });
    await prisma.planGrant.createMany({
      data: p.grants.map((g) => ({
        planId: plan.id,
        capability: g.capability,
        quotaMetric: g.quotaMetric ?? null,
        quotaLimit: g.quotaLimit ?? null,
        quotaPeriod: g.quotaPeriod ?? null,
      })),
    });
  }
  console.log(`Seeded ${plans.length} subscription plans with capability grants`);
}

/**
 * Demo account with an already-active Sentinel Pro subscription, so the
 * live Sentinel OS can be verified end to end without building a billing
 * flow first. Real signups start on the Free plan, per the entitlement
 * architecture — this account is the one exception, seeded deliberately.
 */
async function seedDemoAccount() {
  if (!mayCreateDemoAccount(process.env)) {
    console.log('Skipped the demo account: this is not a database on this machine.');
    return;
  }
  const email = 'founder@startova.local';
  const passwordHash = await bcrypt.hash('sentinel-demo', 10);
  const user = await prisma.user.upsert({
    where: { email },
    update: { passwordHash },
    create: { email, passwordHash },
  });

  const plan = await prisma.plan.findUnique({ where: { code: 'sentinel_pro' } });
  if (!plan) throw new Error('sentinel_pro plan must be seeded before the demo account');

  const existing = await prisma.subscription.findFirst({
    where: { userId: user.id, planId: plan.id, status: 'ACTIVE' },
  });
  if (!existing) {
    await prisma.subscription.create({
      data: { userId: user.id, planId: plan.id, status: 'ACTIVE', billingProvider: 'none' },
    });
  }
  console.log(`Seeded demo account ${email} with an active Intelligence subscription`);
}

main()
  .then(seedDemoAccount)
  .finally(() => prisma.$disconnect());
