import { Logger } from '@nestjs/common';
import type { Order, Prisma, ProductType } from '@prisma/client';
import type { NotificationService } from '../notification/notification.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * A resting order that only reduces a position blocks no money, because closing
 * gives money back. Once that position is gone the same order would OPEN one,
 * unpaid: a forgotten stop did exactly that. So it lives as long as its position
 * (owner decision, 23 December 2026) and never trades more than is left of it.
 *
 * "Only reduces" is read from the order itself: it rests and blocks nothing. An
 * order that opens always blocks its margin.
 */
export const LEFTOVER_EXIT_REASON = 'Cancelled: the position this order was meant to close is closed or was moved.';

export interface PositionKey {
  userId: string;
  instrumentId: string;
  productType: ProductType;
}

/** Call in the transaction that closed the position. `except` is the order doing the closing. */
export async function cancelLeftoverExits(tx: Prisma.TransactionClient, { userId, instrumentId, productType }: PositionKey, except?: string): Promise<void> {
  await tx.order.updateMany({
    where: {
      userId,
      instrumentId,
      productType,
      status: { in: ['OPEN', 'TRIGGER_PENDING'] },
      marginBlocked: 0,
      ...(except ? { id: { not: except } } : {}),
    },
    data: { status: 'CANCELLED', rejectReason: LEFTOVER_EXIT_REASON },
  });
}

/** How much of a resting order may still trade: all of it, or what is left of the position it reduces. */
export async function tradableQuantity(tx: Prisma.TransactionClient, order: Order): Promise<number> {
  if (Number(order.marginBlocked) > 0) return order.quantity;
  const { userId, instrumentId, productType } = order;
  const position = await tx.position.findUnique({
    where: { userId_instrumentId_productType: { userId, instrumentId, productType } },
    select: { quantity: true },
  });
  const held = position?.quantity ?? 0;
  return Math.min(order.quantity, Math.max(0, order.side === 'SELL' ? held : -held));
}

/**
 * Tell a person which of their resting orders ended with their position. Each
 * order is announced once, however often this runs. It never throws: the trade
 * it follows has already happened.
 */
export async function announceLeftoverExits(
  prisma: PrismaService,
  notifications: NotificationService | undefined,
  { userId, instrumentId, productType }: PositionKey,
): Promise<void> {
  if (!notifications) return;
  try {
    const ended = await prisma.order.findMany({
      where: {
        userId,
        instrumentId,
        productType,
        status: 'CANCELLED',
        rejectReason: LEFTOVER_EXIT_REASON,
        placedByAgent: null,
        updatedAt: { gte: new Date(Date.now() - 60_000) },
      },
      include: { instrument: { select: { symbol: true } } },
    });
    for (const order of ended) {
      const { symbol } = order.instrument;
      await notifications.create(userId, {
        category: 'trade',
        title: 'Order cancelled',
        body: `${order.side} ${symbol} × ${order.quantity} was cancelled because the position it was meant to close is closed or was moved.`,
        dedupeKey: `trade:order:${order.id}:leftover`,
        metadata: { orderId: order.id, symbol, side: order.side, quantity: order.quantity, status: 'CANCELLED', link: '/orders' },
      });
    }
  } catch (err) {
    new Logger('LeftoverExits').warn(`could not announce cancelled orders: ${(err as Error).message}`);
  }
}
