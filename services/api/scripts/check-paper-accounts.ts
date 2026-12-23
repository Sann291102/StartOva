/**
 * Which paper accounts no longer add up?
 *
 * Before the account lock (`src/sim/account-lock.ts`) simultaneous actions on
 * one account could return blocked money twice, lose a fill, or settle a
 * purchase several times. The lock stops new cases; this finds old ones.
 *
 * READ ONLY. It writes nothing and has no option to. Correcting an account is a
 * separate decision, taken after looking at this list.
 *
 * Usage (DATABASE_URL names the database):
 *   npx ts-node -T -P services/api/tsconfig.json services/api/scripts/check-paper-accounts.ts
 *
 * The output holds user ids and amounts, no email or name.
 */
import { PrismaClient } from '@prisma/client';
import { checkAccount } from '../src/sim/account-check';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const wallets = await prisma.paperWallet.findMany({ orderBy: { createdAt: 'asc' } });
  const wrong: Array<Record<string, unknown>> = [];

  for (const w of wallets) {
    const { userId } = w;
    const since = w.resetAt ? { executedAt: { gte: w.resetAt } } : {};
    // One snapshot of the account, so an order arriving meanwhile is not a fault.
    const [wallet, trades, positions, resting, holdings] = await prisma.$transaction(
      [
        prisma.paperWallet.findUniqueOrThrow({ where: { userId } }),
        prisma.trade.aggregate({ where: { userId, ...since }, _sum: { charges: true }, _count: true }),
        prisma.position.aggregate({ where: { userId }, _sum: { marginUsed: true } }),
        prisma.order.aggregate({ where: { userId, status: { in: ['OPEN', 'TRIGGER_PENDING'] } }, _sum: { marginBlocked: true } }),
        prisma.holding.findMany({ where: { userId, quantity: { gt: 0 } }, select: { quantity: true, avgCost: true } }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const verdict = checkAccount({
      startingBalance: Number(wallet.startingBalance),
      cashBalance: Number(wallet.cashBalance),
      marginUsed: Number(wallet.marginUsed),
      realizedPnl: Number(wallet.realizedPnl),
      charges: Number(trades._sum.charges ?? 0),
      trades: trades._count,
      positionMargin: Number(positions._sum.marginUsed ?? 0),
      restingMargin: Number(resting._sum.marginBlocked ?? 0),
      settledCost: holdings.reduce((sum, h) => sum + h.quantity * Number(h.avgCost), 0),
      settledUnits: holdings.reduce((sum, h) => sum + h.quantity, 0),
    });
    if (!verdict.ok) wrong.push({ userId, cash: Number(wallet.cashBalance), cashDrift: verdict.cashDrift, marginDrift: verdict.marginDrift, belowZero: verdict.negativeCash });
  }

  console.log(`${wallets.length} paper accounts checked, ${wrong.length} do not add up. Nothing was changed.`);
  if (wrong.length) console.table(wrong);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
