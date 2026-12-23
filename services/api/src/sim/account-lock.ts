import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;
type Database = { $transaction<T>(act: (tx: Tx) => Promise<T>): Promise<T> };

/** The last action queued per account in this process. */
const queues = new Map<string, Promise<unknown>>();

/**
 * Runs one money-moving action of ONE paper account, after every earlier one.
 *
 * Placing, filling, changing, cancelling and expiring an order, settling a
 * delivery purchase, selling settled shares, converting a position and
 * resetting the balance all read a row, decide, and write the result back.
 * Under Postgres' default isolation a transaction alone does not stop two of
 * them from reading the same row before either writes: a cancel sent twice
 * returned the blocked money twice, and of two fills on one position one was
 * lost.
 *
 * Two layers, for two reasons:
 *
 *  · The wallet row is locked (`FOR UPDATE`). This is what makes it correct,
 *    also between two API servers.
 *  · Within this process the actions of one account queue up BEFORE they open a
 *    transaction. Without that, twenty orders from one account would hold twenty
 *    database connections while waiting for each other, and everybody else would
 *    wait for a connection.
 *
 * Rules for `act`:
 *
 *  1. Decide only on what is read through `tx` in here. Anything read earlier
 *     may be old.
 *  2. No price request inside: a slow bridge must never hold an account.
 *  3. Never call this again for the same account inside `act`: it would wait
 *     for itself.
 *
 * Different accounts never wait for each other. `freeCash` is 0 for an account
 * that has no wallet yet.
 */
export async function onPaperAccount<T>(db: Database, userId: string, act: (tx: Tx, freeCash: number) => Promise<T>): Promise<T> {
  const before = queues.get(userId) ?? Promise.resolve();
  const mine = before.then(() =>
    db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ cashBalance: unknown }>>`
        SELECT "cashBalance" FROM "PaperWallet" WHERE "userId" = ${userId} FOR UPDATE
      `;
      return act(tx, Number(rows[0]?.cashBalance ?? 0));
    }),
  );
  // The next in line waits for this one to end, not for it to succeed.
  const settled = mine.then(
    () => undefined,
    () => undefined,
  );
  queues.set(userId, settled);
  void settled.then(() => {
    if (queues.get(userId) === settled) queues.delete(userId);
  });
  return mine;
}
