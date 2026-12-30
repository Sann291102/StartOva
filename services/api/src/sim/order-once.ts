import { ConflictException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import type { Order } from '@prisma/client';
import { IsOptional, IsUUID } from 'class-validator';
import type { PrismaService } from '../prisma/prisma.service';

export const KEY_USED = 'That order key was already used for another order.';

/** What a request that places an order may carry. A page without a key is served as before. */
export class OrderKeyDto {
  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'A UUID the client makes for one order. Sent again after an answer that never arrived, it gives back the first order instead of placing a second one.',
  })
  @IsOptional()
  @IsUUID()
  idempotencyKey?: string;
}

/** `alreadyPlaced` marks an order that was there before this request. */
export type PlacedOrder = Order & { alreadyPlaced?: true };
type SentOrder = Order & { instrument: { symbol: string } };

/**
 * One order for one key of one person.
 *
 * When the answer to an order is lost on the way back, nobody can tell whether it
 * was placed, and the person sends it again. With the key of the first request the
 * second one gives back that order.
 *
 * The key is looked up BEFORE anything else: the first order may have used up the
 * trades of the day or closed the position, and prices may be gone by now. None of
 * that says anything about an order that is placed already.
 *
 * Two requests at the same moment both find nothing. `Order (userId, idempotencyKey)`
 * is unique, so the later one fails as a whole, and whatever it failed on, the order
 * of the other one is its answer.
 */
export async function orderOnce<T>(
  prisma: PrismaService,
  userId: string,
  key: string | undefined,
  /** Is the order under this key the one that is asked for now? */
  same: (order: SentOrder) => boolean,
  place: () => Promise<T>,
  again: (order: Order) => T | Promise<T>,
): Promise<T> {
  if (!key) return place();
  const earlier = async (): Promise<{ answer: T } | null> => {
    const found = await prisma.order.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
      include: { instrument: { select: { symbol: true } } },
    });
    if (!found) return null;
    if (!same(found)) throw new ConflictException(KEY_USED);
    const { instrument: _, ...order } = found;
    return { answer: await again(order) };
  };
  const first = await earlier();
  if (first) return first.answer;
  try {
    return await place();
  } catch (err) {
    const other = await earlier();
    if (other) return other.answer;
    throw err;
  }
}
