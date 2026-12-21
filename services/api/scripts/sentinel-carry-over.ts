/**
 * Carry customers' Sentinel watches into StartOva Intelligence as pins
 * (PR D, Sentinel customer retirement).
 *
 * What moves: the SYMBOL of each Sentinel watch, as an Intelligence pin (the
 * "Pin to my watch" list on the evidence panel), when Intelligence reads that
 * symbol. Newest watch first, within the 20-pin limit, never a symbol the
 * customer already pinned. The rules live in
 * `src/workstation/sentinel-carry-over.ts` and are unit-tested there.
 *
 * What does not move and is never touched: the watch rows themselves (legs,
 * levels, state, milestones), WatchObservation, JournalEntry, UserStrategy and
 * SentinelObservation. This script only READS those tables. Its only write is
 * `IntelligencePin` inserts with skipDuplicates, so running it twice changes
 * nothing the second time.
 *
 * Usage:
 *   npx ts-node -T -P services/api/tsconfig.json services/api/scripts/sentinel-carry-over.ts
 *       Dry run (default): prints counts per reason and writes nothing.
 *   ... --apply
 *       Inserts the pins, one insert statement per customer.
 *
 * The output carries counts and user ids only (no email, no levels), so it can
 * be pasted into a ticket.
 */
import { PrismaClient } from '@prisma/client';
import { planCarryOver, type SkipReason } from '../src/workstation/sentinel-carry-over';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');

async function main(): Promise<void> {
  const watches = await prisma.watchSession.findMany({ select: { userId: true, symbol: true, createdAt: true } });
  const users = Array.from(new Set(watches.map((w) => w.userId)));
  const symbols = Array.from(new Set(watches.map((w) => w.symbol.trim().toUpperCase())));

  const [snapshots, pins] = await Promise.all([
    prisma.structureSnapshot.findMany({ where: { symbol: { in: symbols } }, select: { symbol: true } }),
    prisma.intelligencePin.findMany({ where: { userId: { in: users } }, select: { userId: true, symbol: true } }),
  ]);
  const scanned = new Set(snapshots.map((s) => s.symbol));
  const existing = new Map<string, Set<string>>();
  for (const p of pins) {
    const set = existing.get(p.userId) ?? new Set<string>();
    set.add(p.symbol);
    existing.set(p.userId, set);
  }

  const plan = planCarryOver(watches, scanned, existing);
  const skippedBy: Record<SkipReason, number> = { not_scanned: 0, invalid_symbol: 0, already_pinned: 0, pin_limit: 0 };
  let toPin = 0;
  for (const p of plan) {
    toPin += p.pin.length;
    for (const s of p.skipped) skippedBy[s.reason] += 1;
  }

  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: ${watches.length} watches from ${users.length} customers`);
  console.log(`  pins to add: ${toPin}`);
  console.log(`  left as they are: ${JSON.stringify(skippedBy)}`);
  for (const p of plan) {
    if (p.pin.length || p.skipped.length) {
      console.log(`  user ${p.userId}: pin [${p.pin.join(', ')}]${p.skipped.length ? `; skip ${p.skipped.map((s) => `${s.symbol}(${s.reason})`).join(', ')}` : ''}`);
    }
  }

  if (!APPLY) {
    console.log('Nothing written. Pass --apply to add the pins.');
    return;
  }
  let written = 0;
  for (const p of plan) {
    if (p.pin.length === 0) continue;
    const res = await prisma.intelligencePin.createMany({
      data: p.pin.map((symbol) => ({ userId: p.userId, symbol })),
      skipDuplicates: true,
    });
    written += res.count;
  }
  console.log(`Added ${written} pins. Watch rows were not changed.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
