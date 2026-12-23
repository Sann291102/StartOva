import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Order, OrderStatus, Prisma } from '@prisma/client';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { nonOverlapping } from '../common/non-overlapping';
import { onPaperAccount } from './account-lock';
import { LEFTOVER_EXIT_REASON, tradableQuantity } from './leftover-exits';
import { MarketPriceService } from './market-price.service';
import { OrderService } from './order.service';

const POLL_MS = 3_000;

/**
 * The lease name. Fills are the reason leader election exists: two instances
 * evaluating one resting order can both conclude it fills, and the user ends
 * up with two positions from one order. See common/leader-election.ts.
 */
const JOB = 'matching-engine';

type OrderWithInstrument = Prisma.OrderGetPayload<{ include: { instrument: true } }>;

const UNPAID_REASON = 'Cancelled: not enough paper money at the price it would have filled at.';
const RESTING: OrderStatus[] = ['OPEN', 'TRIGGER_PENDING'];

/**
 * Fills resting LIMIT/SL/SL_M orders against the live Dhan bridge — there is
 * no real exchange order book to rest on, so this plain interval poller is
 * the paper engine's matching engine. One `/quotes` snapshot per tick (see
 * MarketPriceService's own 2s cache) covers every resting order regardless
 * of count, so polling cost doesn't scale with order volume.
 *
 * Plain `setInterval` via Nest's lifecycle hooks rather than `@nestjs/schedule`
 * — this service needs nothing that package provides beyond "run every N
 * seconds," so it isn't a new dependency for one line of behavior.
 */
@Injectable()
export class MatchingEngineService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchingEngineService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly marketPrice: MarketPriceService,
    private readonly orders: OrderService,
    private readonly leader: LeaderElectionService,
  ) {}

  onModuleInit(): void {
    this.leader.register(JOB);
    this.timer = setInterval(() => void this.tick(), POLL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** One pass at a time: a price may take longer to arrive than POLL_MS. */
  private readonly tick = nonOverlapping(() => this.pass());

  private async pass(): Promise<void> {
    // Every replica keeps its timer running and every replica asks first. The
    // check is local and synchronous, so a follower's tick costs a map lookup.
    if (!this.leader.isLeader(JOB)) return;

    let resting: OrderWithInstrument[];
    try {
      resting = await this.prisma.order.findMany({
        where: { status: { in: ['OPEN', 'TRIGGER_PENDING'] } },
        include: { instrument: true },
      });
    } catch (err) {
      this.logger.error('tick: failed to load resting orders', err as Error);
      return;
    }
    if (resting.length === 0) return;

    for (const order of resting) {
      try {
        await this.evaluate(order);
      } catch (err) {
        // One order's evaluation failing (e.g. its instrument's live price is
        // momentarily unreachable) must never stop the rest of the book from
        // being evaluated this tick.
        this.logger.error(`tick: failed to evaluate order ${order.id} (${order.instrument.symbol})`, err as Error);
      }
    }
  }

  private async evaluate(order: OrderWithInstrument): Promise<void> {
    if (order.expiresAt && order.expiresAt.getTime() < Date.now()) {
      await this.expireOrder(order);
      return;
    }

    const price = await this.marketPrice.getPrice(order.instrument); // throws (caught by tick's per-order try/catch) if unpriceable right now — order stays resting, retried next tick

    if (order.status === 'TRIGGER_PENDING') {
      const trigger = Number(order.triggerPrice);
      // SL/SL_M BUY protects a short (or enters a breakout) — triggers when
      // price rises to the trigger. SELL protects a long — triggers when
      // price falls to it. Standard stop-order semantics.
      const triggered = order.side === 'BUY' ? price.ltp >= trigger : price.ltp <= trigger;
      if (!triggered) return;

      if (order.type === 'SL_M') {
        const fillPrice = order.side === 'BUY' ? price.ask : price.bid;
        await this.doFill(order, fillPrice, price.ltp, price.previousClose);
        return;
      }

      // SL -> now a resting LIMIT at `order.price`. Re-check in the same
      // tick (not next tick) in case the trigger and the limit are both
      // satisfied by the same price move.
      const opened = await this.whileUnchanged(order, (tx, current) =>
        tx.order.update({ where: { id: current.id }, data: { status: 'OPEN' }, include: { instrument: true } }),
      );
      if (!opened) return;
      order = opened;
    }

    if (order.status === 'OPEN' && order.type !== 'MARKET') {
      const limitPrice = Number(order.price);
      const fillable = order.side === 'BUY' ? price.ask <= limitPrice : price.bid >= limitPrice;
      if (!fillable) return;
      // Fill at the limit price or better — the market can gap through a
      // limit, but the user is never filled worse than what they asked for.
      const fillPrice = order.side === 'BUY' ? Math.min(limitPrice, price.ask) : Math.max(limitPrice, price.bid);
      await this.doFill(order, fillPrice, price.ltp, price.previousClose);
    }
  }

  /** `sessionOpenMark` is yesterday's close from the same quote that decided
   *  this fill — `executeFill` stamps it as the position's session open on
   *  the first fill of a new day. */
  private async doFill(
    order: OrderWithInstrument,
    fillPrice: number,
    referenceLtp: number,
    sessionOpenMark?: number | null,
  ): Promise<void> {
    let unpaid = false;
    const filled = await this.whileUnchanged(order, async (tx, current, free) => {
      const quantity = await tradableQuantity(tx, current);
      if (quantity === 0) return tx.order.update({ where: { id: current.id }, data: { status: 'CANCELLED', rejectReason: LEFTOVER_EXIT_REASON } });
      if (!(await this.orders.canPayFill(tx, current, order.instrument, fillPrice, quantity, free))) {
        unpaid = true;
        return this.end(tx, current, 'CANCELLED', UNPAID_REASON);
      }
      return this.orders.executeFill(tx, current, order.instrument, fillPrice, quantity, referenceLtp, sessionOpenMark);
    });
    if (!filled) return;
    if (unpaid) return this.orders.notifyOrderUnpaid(filled, order.instrument.symbol);
    if (filled.status === 'CANCELLED') return void this.orders.notifyLeftoverExits(filled);
    this.orders.notifyOrderFilled(filled, order.instrument.symbol);
  }

  private async expireOrder(order: OrderWithInstrument): Promise<void> {
    await this.whileUnchanged(order, (tx, current) => this.end(tx, current, 'EXPIRED'));
  }

  /** End a resting order without a trade and give its blocked money back. */
  private async end(tx: Prisma.TransactionClient, order: Order, status: 'EXPIRED' | 'CANCELLED', reason?: string): Promise<Order> {
    if (Number(order.marginBlocked) > 0) {
      await tx.paperWallet.update({
        where: { userId: order.userId },
        data: { marginUsed: { decrement: order.marginBlocked }, cashBalance: { increment: order.marginBlocked } },
      });
    }
    return tx.order.update({ where: { id: order.id }, data: { status, ...(reason ? { rejectReason: reason } : {}) } });
  }

  /**
   * Act on an order only if it is still exactly the one that was evaluated.
   *
   * Between reading the book and acting on it lies a price request, in which the
   * owner may have cancelled or changed the order, or reset the account. With the
   * account locked the order is read again; if anything about it moved, nothing
   * happens and the next pass decides on the new terms.
   */
  private whileUnchanged<T>(
    seen: OrderWithInstrument,
    act: (tx: Prisma.TransactionClient, current: Order, free: number) => Promise<T>,
  ): Promise<T | null> {
    return onPaperAccount(this.prisma, seen.userId, async (tx, free) => {
      const current = await tx.order.findUnique({ where: { id: seen.id } });
      if (!current || !RESTING.includes(current.status)) return null;
      if (current.updatedAt.getTime() !== seen.updatedAt.getTime()) return null;
      return act(tx, current, free);
    });
  }
}
