/**
 * Widen the autonomous paper agents (owner decision 2026-12-22).
 *
 *   npm run agents:widen -w @startova/database            # dry run: prints the plan, writes nothing
 *   npm run agents:widen -w @startova/database -- --apply # writes it
 *
 * Two changes, both PAPER only:
 *
 * 1. **Index agent (`autonomous-brain`) on FINNIFTY and MIDCPNIFTY.** It already
 *    scans both; every accepted setup was refused `no-profile` because no
 *    profile existed. Each new profile copies the account and the risk numbers
 *    of an existing armed index profile (`--template`, default
 *    `autonomous-BANKNIFTY`), so it trades the same paper wallet under the same
 *    limits. An existing profile for the symbol is only switched on, never
 *    rewritten.
 *
 * 2. **Zone agent holds up to 10 positions.** `maxOpenPositions` 3 → 10 and
 *    `maxOrdersPerDay` 6 → 20 (entries counted). So that ten positions fit
 *    inside the no-leverage ceiling, `capitalAllocationPct` (the cap on one
 *    position) goes 20 → 10 and `maxPortfolioExposurePct` 60 → 100. Each trade
 *    still sizes from the same 0.5% per-trade risk; only the cap on one
 *    position's notional is lower.
 *
 * Every write leaves an `execution.profile.widened` audit row naming this
 * script. Nothing here can reach a live broker: `ExecutionEnvironment` has one
 * member, PAPER. The API still needs `AUTONOMOUS_ENGINE_ENABLED=true` (index
 * agent) and `ZONE_PAPER_EXECUTION=on` (zone agent) to act on these profiles.
 */
import { PrismaClient, type ExecutionProfile, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();

const AUTONOMOUS_AGENT = 'autonomous-brain';
const NEW_INDEX_SYMBOLS = ['FINNIFTY', 'MIDCPNIFTY'] as const;
const ZONE_PROFILE = 'zone-structure-nse-cash';
const ZONE_LIMITS = {
  maxOpenPositions: 10,
  maxOrdersPerDay: 20,
  capitalAllocationPct: 10,
  maxPortfolioExposurePct: 100,
} as const;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const APPLY = process.argv.includes('--apply');

/** The copyable settings of a profile: everything but its identity, market and switch. */
function settingsOf(p: ExecutionProfile): Omit<Prisma.ExecutionProfileUncheckedCreateInput, 'name' | 'symbol' | 'enabled'> {
  const { id: _id, name: _name, symbol: _symbol, enabled: _enabled, createdAt: _c, updatedAt: _u, ...rest } = p;
  return { ...rest, labEnabled: false } as Omit<Prisma.ExecutionProfileUncheckedCreateInput, 'name' | 'symbol' | 'enabled'>;
}

async function audit(profile: { id: string; name: string; agent: string; symbol: string }, change: Record<string, unknown>) {
  await prisma.auditEvent.create({
    data: {
      eventType: 'execution.profile.widened',
      metadata: { profileId: profile.id, profileName: profile.name, agent: profile.agent, symbol: profile.symbol, change, operator: 'widen-agents' } as Prisma.InputJsonValue,
    },
  });
}

async function widenIndexAgent() {
  const templateName = arg('template') ?? 'autonomous-BANKNIFTY';
  const template = await prisma.executionProfile.findUnique({ where: { name: templateName } });
  if (!template || template.agent !== AUTONOMOUS_AGENT || !template.enabled || template.environment !== 'PAPER') {
    console.error(`Template ${templateName} must be an enabled PAPER ${AUTONOMOUS_AGENT} profile. Pass --template <name>.`);
    process.exitCode = 1;
    return;
  }
  console.log(`Index agent: template ${template.name} (${template.accountScope}, risk ${template.riskPerTradePct}%, max open ${template.maxOpenPositions})`);

  for (const symbol of NEW_INDEX_SYMBOLS) {
    const existing = await prisma.executionProfile.findFirst({ where: { agent: AUTONOMOUS_AGENT, symbol } });
    if (existing?.enabled) {
      console.log(`  = ${existing.name}: already enabled, left as it is`);
      continue;
    }
    if (existing) {
      console.log(`  ~ ${existing.name}: switch on (settings unchanged)`);
      if (APPLY) {
        const p = await prisma.executionProfile.update({ where: { id: existing.id }, data: { enabled: true } });
        await audit(p, { enabled: { from: false, to: true } });
      }
      continue;
    }
    const name = `autonomous-${symbol}`;
    console.log(`  + ${name}: create and switch on, copying ${template.name}'s account and limits`);
    if (APPLY) {
      const p = await prisma.executionProfile.create({ data: { ...settingsOf(template), name, symbol, enabled: true } });
      await audit(p, { created: true, template: template.name, enabled: true });
    }
  }
}

async function widenZoneAgent() {
  const zone = await prisma.executionProfile.findUnique({ where: { name: ZONE_PROFILE } });
  if (!zone) {
    console.log(`Zone agent: no ${ZONE_PROFILE} profile; nothing to change (create it with agents:zone).`);
    return;
  }
  const before = {
    maxOpenPositions: zone.maxOpenPositions,
    maxOrdersPerDay: zone.maxOrdersPerDay,
    capitalAllocationPct: zone.capitalAllocationPct == null ? null : Number(zone.capitalAllocationPct),
    maxPortfolioExposurePct: zone.maxPortfolioExposurePct == null ? null : Number(zone.maxPortfolioExposurePct),
  };
  console.log(`Zone agent: ${zone.name}`);
  for (const key of Object.keys(ZONE_LIMITS) as (keyof typeof ZONE_LIMITS)[]) {
    console.log(`  ${key.padEnd(24)} ${String(before[key]).padStart(6)} -> ${ZONE_LIMITS[key]}`);
  }
  const keys = Object.keys(ZONE_LIMITS) as (keyof typeof ZONE_LIMITS)[];
  if (keys.every((k) => before[k] === ZONE_LIMITS[k])) {
    console.log('  already at these limits; nothing to write');
    return;
  }
  if (APPLY) {
    const p = await prisma.executionProfile.update({ where: { id: zone.id }, data: { ...ZONE_LIMITS } });
    await audit(p, { from: before, to: ZONE_LIMITS });
  }
}

async function main() {
  console.log(APPLY ? 'APPLYING (paper profiles only)\n' : 'DRY RUN: nothing is written. Re-run with --apply to write.\n');
  await widenIndexAgent();
  console.log('');
  await widenZoneAgent();
  console.log('');
  console.log(APPLY ? 'Done. The running API picks these up on its next pass; no restart needed.' : 'Dry run complete.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
