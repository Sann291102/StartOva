/**
 * Create (or show, arm, disarm) the institutional traders' paper profiles.
 *
 *   npm run agents:institutional -w @startova/database             create them, disarmed
 *   npm run agents:institutional -w @startova/database -- --arm
 *   npm run agents:institutional -w @startova/database -- --disarm
 *   npm run agents:institutional -w @startova/database -- --account you@example.com
 *
 * ## A paper account of their own
 *
 * By default both traders share one system paper account that nobody can sign in
 * to. The agents that were there before keep their account, so a loss, a limit or a
 * position of these traders can never stop or block one of theirs.
 *
 * `--account` puts them on a person's account instead, so their trades stand in that
 * person's Portfolio. That account must have allowed agent paper trading (console:
 * Execution, Accounts), and then the daily loss limit, the exposure and "one position
 * per stock" are SHARED with every other agent on it.
 *
 * ## Nothing trades because of this script alone
 *
 * Arming needs `--arm` AND, in the API's environment, INSTITUTIONAL_TRADERS=on,
 * INSTITUTIONAL_PAPER_EXECUTION=measured or on, and PAPER_EXECUTION_ENABLED=true.
 *
 * Per trade 0.5% of the account at risk, at most 20% (options 5%) of it in one
 * position, no trailing and no partial exits, flat by 15:10. Paper only.
 */
import { PrismaClient, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();
const OWN = 'institutional-traders@paper.startova.internal';
const PROFILES = [
  { name: 'institutional-stocks', agent: 'institutional-stocks', symbol: 'NSE_FNO_STOCKS', capitalAllocationPct: 20, maxPortfolioExposurePct: 60 },
  { name: 'institutional-options', agent: 'institutional-options', symbol: 'NSE_FNO_OPTIONS', capitalAllocationPct: 5, maxPortfolioExposurePct: 15 },
];
const flag = (n: string) => process.argv.includes(`--${n}`);
const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };

async function main() {
  if (flag('disarm')) {
    const { count } = await prisma.executionProfile.updateMany({ where: { name: { in: PROFILES.map((p) => p.name) } }, data: { enabled: false } });
    console.log(`Disarmed ${count} institutional traders. Open paper positions stay managed.`);
    return;
  }
  const email = arg('account');
  if (process.argv.includes('--account') && !email) throw new Error('--account needs an email.');
  const person = email ? await prisma.user.findUnique({ where: { email }, select: { id: true, email: true, passwordHash: true, googleId: true, agentPaperTradingEnabledAt: true } }) : null;
  if (email && !person) throw new Error(`There is no account ${email}.`);
  const signsIn = !!person && (person.passwordHash !== null || person.googleId !== null);
  if (signsIn && !person.agentPaperTradingEnabledAt) throw new Error(`${email} has not allowed agent paper trading. Allow it in the console first (Execution, Accounts).`);
  const account = person ?? (await prisma.user.upsert({ where: { email: OWN }, create: { email: OWN, country: 'IN', isAdmin: false }, update: {}, select: { id: true, email: true } }));
  await prisma.paperWallet.upsert({ where: { userId: account.id }, create: { userId: account.id }, update: {} });

  for (const p of PROFILES) {
    const before = await prisma.executionProfile.findUnique({ where: { name: p.name }, select: { id: true, accountUserId: true } });
    if (before && person && before.accountUserId !== account.id && (await prisma.executionPosition.count({ where: { profileId: before.id, state: { not: 'CLOSED' } } })) > 0) throw new Error(`${p.name} holds an open position. Change its account when it is flat.`);
    const bind: Prisma.ExecutionProfileUncheckedUpdateInput = { accountUserId: account.id, accountScope: signsIn ? 'USER_PAPER' : 'SYSTEM_PAPER' };
    const saved = await prisma.executionProfile.upsert({
      where: { name: p.name },
      create: {
        ...p, strategyId: 'institutional-seven-steps', strategyName: 'Return to the order block after a sweep', accountUserId: account.id, accountScope: signsIn ? 'USER_PAPER' : 'SYSTEM_PAPER',
        environment: 'PAPER', enabled: flag('arm'), lots: 1, productType: 'MIS', orderType: 'MARKET', maxOpenPositions: 3, maxOrdersPerDay: 6, maxLossPerDay: 10_000, maxDrawdownPct: 2,
        squareOffMinute: 910, riskPerTradePct: 0.5, rewardPerTradePct: 1.5, trailStepPoints: 0, partialExitEnabled: false, maxQuoteAgeMs: 15_000,
      },
      // Without --account an existing profile keeps the account it has. Limits set in the console stay.
      update: { ...(person ? bind : {}), ...(flag('arm') ? { enabled: true } : {}) },
      select: { name: true, enabled: true, account: { select: { email: true } } },
    });
    console.log(`${saved.enabled ? 'ARMED   ' : 'disarmed'} ${saved.name} on ${saved.account.email}`);
  }
  await prisma.auditEvent.create({ data: { eventType: 'execution.institutional-traders.seeded', metadata: { armed: flag('arm'), account: account.email, operator: 'script' } } });
  console.log('They also need, for the API: INSTITUTIONAL_TRADERS=on, INSTITUTIONAL_PAPER_EXECUTION=measured (or on), PAPER_EXECUTION_ENABLED=true.');
}

main().catch((err: Error) => { console.error(err.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
