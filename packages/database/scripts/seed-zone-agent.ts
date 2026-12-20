/**
 * Create (or update) the zone agent's paper-execution profile (M4-B), DISARMED.
 *
 *   npm run agents:zone -w @startova/database -- --account <system-paper-account-email>
 *   npm run agents:zone -w @startova/database -- --account <email> --enable
 *   npm run agents:zone -w @startova/database -- --disable
 *
 * ## It joins an EXISTING paper account
 *
 * The zone agent trades on the same paper wallet as the Sentinel agents, so
 * the account-wide limits (daily loss, drawdown, account exposure, one MIS
 * position per stock) see every agent at once. `--account` names that account
 * by email; the script refuses to invent one and refuses any account a person
 * can sign in to (a password or a Google identity): the zone profile is a
 * SYSTEM_PAPER profile, and `ExecutionAccountService` re-checks that on every
 * pass anyway.
 *
 * ## Nothing trades because of this script
 *
 * The profile is created with `enabled = false`, and an existing profile keeps
 * its `enabled` state when the script is re-run. Arming needs `--enable` here
 * (or the console) AND `ZONE_PAPER_EXECUTION=on` AND
 * `PAPER_EXECUTION_ENABLED=true` in the API's environment.
 *
 * ## The profile's numbers
 *
 * `symbol` is a marker (`NSE_FNO_STOCKS`): the agent trades whichever scanned
 * F&O stock its evidence record names, checked per trade against the scanned
 * universe. Risk 0.5% of equity per trade with a structural stop beyond the
 * zone and a 3R target; at most 20% of equity in one position; at most 3 open
 * and 6 orders a day; trading stops at a 10,000 realized loss or a 2% give-back
 * on the day; no trailing and no partial exits; flat by 15:10 IST.
 * `minConfidence` is unused: the zone agent has no confidence model.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const NAME = 'zone-structure-nse-cash';
const AGENT = 'zone-structure';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

async function main() {
  if (flag('disable')) {
    const updated = await prisma.executionProfile.update({ where: { name: NAME }, data: { enabled: false }, select: { name: true, enabled: true } });
    console.log(`DISABLED ${updated.name}`);
    return;
  }

  const email = arg('account');
  if (!email) {
    console.error('Usage: --account <existing system paper account email> [--enable] | --disable');
    process.exit(1);
  }
  const account = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, passwordHash: true, googleId: true },
  });
  if (!account) {
    console.error(`No account ${email}. Create the system paper account first (npm run execution:profile ...).`);
    process.exit(1);
  }
  if (account.passwordHash != null || account.googleId != null) {
    console.error(`${email} can be signed in to, so it is a person's account, not a system paper account. Refusing.`);
    process.exit(1);
  }

  const profile = await prisma.executionProfile.upsert({
    where: { name: NAME },
    create: {
      name: NAME,
      agent: AGENT,
      strategyId: 'zone-first-retest',
      strategyName: 'First retest of a fresh zone',
      symbol: 'NSE_FNO_STOCKS',
      accountUserId: account.id,
      accountScope: 'SYSTEM_PAPER',
      environment: 'PAPER',
      enabled: false, // never armed on creation
      lots: 1,
      productType: 'MIS',
      orderType: 'MARKET',
      maxOpenPositions: 3,
      maxOrdersPerDay: 6,
      maxLossPerDay: 10_000,
      maxDrawdownPct: 2,
      maxPortfolioExposurePct: 60,
      squareOffMinute: 910,
      capitalAllocationPct: 20,
      riskPerTradePct: 0.5,
      rewardPerTradePct: 1.5,
      trailStepPoints: 0,
      partialExitEnabled: false,
      maxQuoteAgeMs: 15_000,
    },
    // Re-running re-points the account only; it never arms or disarms.
    update: { accountUserId: account.id, agent: AGENT, productType: 'MIS' },
    select: { id: true, name: true, enabled: true },
  });

  if (flag('enable')) {
    await prisma.executionProfile.update({ where: { id: profile.id }, data: { enabled: true } });
    console.log(`ENABLED ${profile.name}. It still needs ZONE_PAPER_EXECUTION=on and PAPER_EXECUTION_ENABLED=true in the API.`);
    return;
  }
  console.log(`Profile "${profile.name}" ready on ${account.email} (enabled: ${profile.enabled}).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
