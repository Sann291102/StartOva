import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Instrument, Order, OrderSide, OrderStatus, OrderType, OrderValidity, PaperWallet, Position, ProductType } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { computeOrderIntent } from '../discipline/discipline-limits';
import { DisciplineService } from '../discipline/discipline.service';
import { nextTradingDay } from '../discipline/market-calendar';
import { NotificationService } from '../notification/notification.service';
import { onPaperAccount } from './account-lock';
import { announceLeftoverExits, cancelLeftoverExits, type PositionKey } from './leftover-exits';
import { MarketPriceService } from './market-price.service';
import { istDayKey, todayIstSessionEnd } from './ist-time.util';
import { ATTRIBUTION_INCLUDE, attributionOf } from './order-attribution';
import { orderOnce, type PlacedOrder } from './order-once';
import { summarizeFills } from './round-trip';

export interface PlaceOrderInput {
  symbol: string;
  side: OrderSide;
  type: OrderType;
  quantity: number;
  productType?: ProductType;
  validity?: OrderValidity;
  /** Required for LIMIT and SL, ignored otherwise. */
  price?: number;
  /** Required for SL and SL_M, ignored otherwise. */
  triggerPrice?: number;
  /**
   * Discipline override — supplied only on a retry, after the trader has sat
   * through the friction prompt raised by a previous attempt. The token is
   * server-signed and single-use; the reason is the trader's own words.
   * Ignored entirely when no limit is breached.
   */
  overrideToken?: string;
  overrideReason?: string;
  /**
   * The agent placing this order, by name — omitted for a human placement.
   *
   * Carried through to `Order.placedByAgent` so "what did this agent do" is one
   * indexed query rather than a guess. Both of the autonomous paths set it, on
   * entries AND exits: an exit is as much the agent's act as the entry, and
   * attributing only entries under-reports agent activity by half.
   */
  placedByAgent?: string;
  /**
   * The execution intent this order submits, written on the order row in the
   * SAME transaction that creates (and, for MARKET, fills) it. Optional and
   * used only by agents that want the link to be atomic: an order then cannot
   * exist without its owner, and `Order.executionIntentId` being unique means
   * a second order for the same intent is refused by the database. Omitted,
   * nothing changes.
   */
  executionIntentId?: string;
  /**
   * The execution intent whose position this order CLOSES, written in the same
   * transaction (the counterpart of `executionIntentId`). Optional; agents only.
   */
  exitOfIntentId?: string;
  /**
   * MARKET only. The order may only reduce the position it closes: inside the
   * fill's own transaction the position row is locked (`FOR UPDATE`) and the
   * order is refused with 409 unless the position is on the opposite side and
   * at least this large. Two closers racing for one position (the square-off
   * sweep on two instances, the sweep and an agent's own exit, a double-clicked
   * Exit) are then serialized: the first flattens, the second is refused,
   * instead of both selling and flipping the account short. Never set by a
   * person's order (`PlaceOrderDto` does not carry it); `exitPosition` sets it.
   */
  reduceOnly?: boolean;
  /** The position the person saw, long above zero. Refused (409) when it is another one by now. MARKET only. */
  expectedPosition?: number;
  /** Made by the page for one order. Sent again, it gives back that order (see order-once.ts). */
  idempotencyKey?: string;
}

/** The 409 a reduce-only order raises when the position is no longer there to reduce. */
export const POSITION_MOVED = 'The position changed while you were deciding. Look at it again.';
export const REDUCE_ONLY_REFUSED = 'reduce-only: the position is already closed or smaller than this exit';

export interface ModifyOrderInput {
  quantity?: number;
  price?: number;
  triggerPrice?: number;
}

type Tx = Prisma.TransactionClient;

/** ₹10L paper capital, matches PaperWallet's schema default. Also what a wallet reset restores. */
export const STARTING_BALANCE = 1_000_000;
// 3bps of gross trade value — same convention as the original market-only engine.
// Exported so HoldingsService.sell can charge a holdings sale identically
// instead of re-declaring the rate.
export const CHARGES_RATE = 0.0003;

/**
 * Approximate SPAN+exposure rate for a short option, as a fraction of the
 * UNDERLYING notional. Calibrated against a live broker quote: NIFTY 28 Jul
 * 23950 PE, 1 lot (65), underlying ~23,900 → broker required ₹2,02,475.
 * 23,900 × 65 × 0.13 = ₹2,01,955, within 0.3%.
 */
const SHORT_OPTION_MARGIN_RATE = 0.13;
/** Futures margin, also on the underlying notional (the future's own price). */
const FUTURES_MARGIN_RATE = 0.15;
/** MIS equity/index intraday — ~5x simulated leverage. */
const INTRADAY_EQUITY_MARGIN_RATE = 0.2;

/**
 * Simplified simulated margin — NOT real SPAN/exposure margin. A paper engine
 * needs *some* number to block so "available balance" is meaningful and
 * "insufficient margin" can genuinely reject an order, without reimplementing
 * an exchange's margin engine.
 *
 * SHORT OPTIONS ARE THE CASE THIS FUNCTION EXISTS TO GET RIGHT. It previously
 * computed every leg off `price × quantity`, where `price` for an option is the
 * PREMIUM. For a long option that is correct — the premium is the whole cost
 * and the whole risk. For a SHORT option it is meaningless: the premium is what
 * the trader receives, and the risk is on the underlying. Selling one NIFTY
 * 23900 PE at ₹9.55 blocked 0.15 × 9.55 × 65 = ₹93, against a real broker
 * requirement of ₹2,02,475 — under-margined by a factor of ~2,175.
 *
 * That is the most dangerous possible error in a teaching account: it lets a
 * ₹10L paper wallet short unlimited options for free, and rewards the one
 * strategy that can actually bankrupt a real trader. Short-option and futures
 * margin is now taken on the underlying notional.
 *
 * `underlyingSpot` is the live underlying price when the caller has one (the
 * option-chain response carries it). When absent, the contract's own strike is
 * used — a close proxy near the money, and always far closer than the premium.
 *
 * CALLERS MUST NOT APPLY THIS TO A REDUCING ORDER. This function answers "what
 * does opening this exposure cost", and a closing order does the opposite — it
 * releases the position's margin. Charging it as new exposure made positions
 * impossible to exit: a SELL closing a long 780 NIFTY CALL was billed
 * 24,250 × 780 × 0.13 = ₹24.6L against a ₹10L wallet and rejected as
 * "Insufficient margin", three times in a row, with no way out of the trade.
 * `placeOrder` gates on `computeOrderIntent` for exactly this reason.
 */
// Exported so PositionService.convert / previewConvert can recompute margin
// for a proposed product-type conversion identically, instead of
// re-implementing this formula in the frontend or a second time here.
export function computeMargin(
  instrument: Instrument,
  side: OrderSide,
  productType: ProductType,
  price: number,
  quantity: number,
  underlyingSpot?: number,
): number {
  const premiumNotional = price * quantity;

  // Long option: premium paid in full, no leverage. Risk is capped at it.
  if (instrument.type === 'OPTION' && side === 'BUY') return premiumNotional;

  if (instrument.type === 'OPTION' && side === 'SELL') {
    // Reference price for the underlying, best available first.
    const reference =
      underlyingSpot && underlyingSpot > 0
        ? underlyingSpot
        : instrument.strikePrice != null
          ? Number(instrument.strikePrice)
          : null;
    // No way to value the underlying — refuse to invent a number. Falling back
    // to the premium here is exactly the bug this function is fixing.
    if (reference == null || !(reference > 0)) {
      throw new BadRequestException(
        `Cannot compute margin for ${instrument.symbol}: the underlying price is unavailable. Try again shortly.`,
      );
    }
    return reference * quantity * SHORT_OPTION_MARGIN_RATE;
  }

  if (productType === 'CNC') return premiumNotional; // cash delivery — no leverage
  // A future's own price IS its underlying notional, so premiumNotional is the
  // right base here despite the name.
  if (instrument.type === 'FUTURE') return premiumNotional * FUTURES_MARGIN_RATE;
  return premiumNotional * INTRADAY_EQUITY_MARGIN_RATE;
}

/** Applies one fill to a position's (quantity, avgPrice), correctly handling
 *  add / partial-close / full-close / close-and-flip, and returns the
 *  realized P&L this specific fill locked in (0 unless it closes something).
 *
 *  Exported for `order-fill.spec.ts` only — it stays pure and dependency-free
 *  precisely so the money arithmetic can be asserted without a database or a
 *  Nest context. Nothing outside this module should call it at runtime. */
/**
 * How much of a fill CLOSES an existing position, as opposed to opening or
 * adding to one.
 *
 * Whether a fill closed anything is a question about direction, never about
 * profit: a position left at exactly its average price realizes zero and has
 * still been closed. `executeFill` used to decide this by testing
 * `realizedPnlDelta !== 0`, which made that scratch indistinguishable on the
 * `Trade` row from a fill that opened a position — so it vanished from Trade
 * History, was never counted as a round trip, and left an agent's break-even
 * exit with no `ExecutionOutcome` at all.
 *
 * Zero when the fill is in the same direction as the position, or when there
 * is no position. Capped at the position's size, so a close-and-flip fill
 * reports only the leg that closed — see `Trade.closedQuantity`.
 *
 * Pure. `applyFill` and `executeFill` both read it, so the two can never
 * disagree about what a fill did.
 */
export function closingQuantity(existingQuantity: number, side: OrderSide, fillQty: number): number {
  const delta = side === 'BUY' ? fillQty : -fillQty;
  if (existingQuantity === 0 || Math.sign(existingQuantity) === Math.sign(delta)) return 0;
  return Math.min(Math.abs(existingQuantity), Math.abs(delta));
}

export function applyFill(
  existingQty: number,
  existingAvgPrice: number,
  side: OrderSide,
  fillQty: number,
  fillPrice: number,
): { newQuantity: number; newAvgPrice: number; realizedPnlDelta: number } {
  const delta = side === 'BUY' ? fillQty : -fillQty;
  const newQuantity = existingQty + delta;

  if (existingQty === 0 || Math.sign(existingQty) === Math.sign(delta)) {
    const newAvgPrice =
      existingQty === 0 ? fillPrice : (Math.abs(existingQty) * existingAvgPrice + Math.abs(delta) * fillPrice) / Math.abs(newQuantity);
    return { newQuantity, newAvgPrice, realizedPnlDelta: 0 };
  }

  const closingQty = closingQuantity(existingQty, side, fillQty);
  const realizedPnlDelta = closingQty * (fillPrice - existingAvgPrice) * Math.sign(existingQty);

  if (Math.abs(delta) < Math.abs(existingQty)) {
    return { newQuantity, newAvgPrice: existingAvgPrice, realizedPnlDelta }; // partial close, remainder keeps its cost basis
  }
  return { newQuantity, newAvgPrice: newQuantity === 0 ? existingAvgPrice : fillPrice, realizedPnlDelta }; // full close, or close-and-flip
}

/**
 * The paper-trading order engine. Extends the original market-order-only
 * `sim.service.ts` (archived at
 * archive/api-sim-service-market-order-only.service.ts.txt) into a real
 * order lifecycle: MARKET fills immediately as before; LIMIT/SL/SL_M rest
 * (status OPEN/TRIGGER_PENDING) until `MatchingEngineService`'s poller fills
 * them against the live Dhan bridge — see MarketPriceService for why that's
 * the price source, not Postgres's simulated Quote table.
 */
@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly marketPrice: MarketPriceService,
    private readonly discipline: DisciplineService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  /** Every user gets one lazily-created paper wallet, seeded on first order
   *  rather than at signup — accounts that never trade never get a row. */
  async ensureWallet(userId: string): Promise<PaperWallet> {
    const existing = await this.prisma.paperWallet.findUnique({ where: { userId } });
    if (existing) return existing;
    // Two first orders arriving together both get here; the second insert is
    // skipped and both read the one wallet.
    await this.prisma.paperWallet.createMany({
      data: [{ userId, startingBalance: STARTING_BALANCE, cashBalance: STARTING_BALANCE }],
      skipDuplicates: true,
    });
    return this.prisma.paperWallet.findUniqueOrThrow({ where: { userId } });
  }

  /**
   * Every rupee of brokerage/statutory charge this account has paid, since
   * its last reset.
   *
   * Charges leave `cashBalance` (see `executeFill`'s wallet update and
   * `HoldingsService.sell`) but are deliberately NOT folded into
   * `PaperWallet.realizedPnl`, which stays GROSS — the schema spells the
   * ledger identity out on `PaperWallet.cashBalance` itself:
   *
   *     cashBalance = startingBalance + realizedPnl - marginUsed - lifetime charges
   *
   * So any screen that reports P&L against the balance needs the subtracted
   * term by name. Read from the trades rather than inferred as the leftover
   * of that identity, so a ledger drift shows up as a disagreement instead
   * of being silently relabelled as a charge.
   *
   * Clamped to the wallet's `resetAt` for the same reason every other
   * lifetime figure is (see `PerformanceService.epochOf` and
   * `todaysWindowStart`): a reset restores the capital but keeps the trade
   * rows, so pre-reset charges belong to the account that was closed.
   */
  async lifetimeCharges(userId: string): Promise<number> {
    const wallet = await this.prisma.paperWallet.findUnique({
      where: { userId },
      select: { resetAt: true },
    });
    const agg = await this.prisma.trade.aggregate({
      where: { userId, ...(wallet?.resetAt ? { executedAt: { gte: wallet.resetAt } } : {}) },
      _sum: { charges: true },
    });
    return Math.round(Number(agg._sum.charges ?? 0) * 100) / 100;
  }

  /** Places an order, or gives back the one that was placed under the same key. */
  placeOrder(userId: string, input: PlaceOrderInput): Promise<PlacedOrder> {
    return orderOnce(
      this.prisma,
      userId,
      input.idempotencyKey,
      (o) =>
        o.instrument.symbol === input.symbol.toUpperCase() &&
        o.side === input.side &&
        o.type === input.type &&
        o.productType === (input.productType ?? 'MIS') &&
        // A waiting order can have been changed since it was sent.
        (o.type !== 'MARKET' || o.quantity === input.quantity),
      () => this.placeNew(userId, input),
      (o) => ({ ...o, alreadyPlaced: true }),
    );
  }

  private async placeNew(userId: string, input: PlaceOrderInput): Promise<PlacedOrder> {
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new BadRequestException('Quantity must be a positive integer');
    }
    if ((input.type === 'LIMIT' || input.type === 'SL') && (input.price == null || input.price <= 0)) {
      throw new BadRequestException(`${input.type} orders require a positive price`);
    }
    if ((input.type === 'SL' || input.type === 'SL_M') && (input.triggerPrice == null || input.triggerPrice <= 0)) {
      throw new BadRequestException(`${input.type} orders require a positive triggerPrice`);
    }

    const instrument = await this.marketPrice.resolveInstrument(input.symbol);
    if (input.quantity % instrument.lotSize !== 0) {
      throw new BadRequestException(`Quantity must be a multiple of lot size ${instrument.lotSize}`);
    }

    await this.ensureWallet(userId);
    const productType = input.productType ?? 'MIS';
    const validity = input.validity ?? 'DAY';

    // ---- Discipline limits (self-imposed session limits) -----------------
    // Placed here, after input/instrument validation and before either
    // transaction, because this is the single point both MARKET and resting
    // orders pass through. A malformed order is still rejected on its own
    // merits above rather than being frictioned.
    //
    // `intent` is derived from the position this server holds, never from
    // anything the caller sent — a client-supplied "this is a close" flag
    // would be the obvious way to skip the prompt. Reducing orders bypass the
    // checks entirely: the loss limit is breached exactly when the trader is
    // holding a loser, and standing between them and the exit would invert the
    // point of the feature.
    //
    // Throws 409 with a signed override token when a limit is breached and no
    // valid override accompanies the order; a limit never hard-blocks. The one
    // thing that does is the pause after a losing trade, which the person chose
    // beforehand: a 409 without a token, for opening orders only.
    const openPosition = await this.prisma.position.findUnique({
      where: { userId_instrumentId_productType: { userId, instrumentId: instrument.id, productType } },
      select: { quantity: true },
    });
    const intent = computeOrderIntent(openPosition?.quantity ?? 0, input.side, input.quantity);
    // Meant to close, but by now it would open something: said before a limit asks for a reason.
    if (input.reduceOnly && intent !== 'reduce') throw new ConflictException(REDUCE_ONLY_REFUSED);
    if (input.expectedPosition != null && input.expectedPosition !== (openPosition?.quantity ?? 0)) throw new ConflictException(POSITION_MOVED);
    const disciplinePlan = await this.discipline.evaluatePlacement(
      userId,
      intent,
      { token: input.overrideToken, reason: input.overrideReason },
      new Date(),
    );

    if (input.type === 'MARKET') {
      const price = await this.marketPrice.getPrice(instrument);
      const fillPrice = input.side === 'BUY' ? price.ask : price.bid;
      const filled = await onPaperAccount(this.prisma, userId, async (tx, free) => {
        // A reducing order costs no margin — it RELEASES the position's own.
        // Decided on the position as it is now that the account is locked, not
        // as it was before the price arrived.
        const held = await tx.position.findUnique({
          where: { userId_instrumentId_productType: { userId, instrumentId: instrument.id, productType } },
          select: { quantity: true },
        });
        if (input.expectedPosition != null && input.expectedPosition !== (held?.quantity ?? 0)) throw new ConflictException(POSITION_MOVED);
        const opens = computeOrderIntent(held?.quantity ?? 0, input.side, input.quantity) === 'open';
        const margin =
          !opens
            ? 0
            : computeMargin(instrument, input.side, productType, fillPrice, input.quantity, price.underlyingSpot);
        if (margin > free) return null;
        if (input.reduceOnly) await this.assertReduces(tx, userId, instrument.id, productType, input.side, input.quantity);
        const order = await tx.order.create({
          data: {
            userId,
            instrumentId: instrument.id,
            side: input.side,
            type: 'MARKET',
            validity,
            productType,
            status: 'PENDING',
            quantity: input.quantity,
            placedByAgent: input.placedByAgent ?? null,
            executionIntentId: input.executionIntentId ?? null,
            exitOfIntentId: input.exitOfIntentId ?? null,
            idempotencyKey: input.idempotencyKey ?? null,
          },
        });
        // Same transaction as the order: the trade counter can never drift
        // from the order book, and a replayed override token collides on
        // DisciplineOverride.tokenNonce and rolls this order back with it.
        await this.discipline.recordPlacement(tx, disciplinePlan);
        const done = await this.executeFill(tx, order, instrument, fillPrice, input.quantity, price.ltp, price.previousClose);
        if (opens && disciplinePlan.mayPause) await this.discipline.refuseDuringPause(tx, userId, order.id);
        return done;
      });
      if (!filled) return this.rejectNewOrder(userId, instrument, input, productType, validity, 'Insufficient margin');
      this.notifyOrderFilled(filled, instrument.symbol);
      return filled;
    }

    // LIMIT / SL / SL_M — rests until MatchingEngineService fills it.
    const referencePrice = input.type === 'LIMIT' ? input.price! : input.triggerPrice!;
    // A resting SHORT OPTION still needs the underlying to size its margin, and
    // the limit price is a premium. One extra quote read here is worth far more
    // than blocking ₹93 against a ₹2L risk; a failure degrades to the strike,
    // which computeMargin handles.
    const restingSpot =
      intent === 'open' && instrument.type === 'OPTION' && input.side === 'SELL'
        ? await this.marketPrice
            .getPrice(instrument)
            .then((p) => p.underlyingSpot)
            .catch(() => undefined)
        : undefined;
    // Same rule as the MARKET branch — a resting order that reduces an existing
    // position blocks nothing.
    const margin =
      intent === 'reduce'
        ? 0
        : computeMargin(instrument, input.side, productType, referencePrice, input.quantity, restingSpot);

    const placed = await onPaperAccount(this.prisma, userId, async (tx, free) => {
      if (input.reduceOnly) await this.assertReduces(tx, userId, instrument.id, productType, input.side, input.quantity);
      if (margin > free) return null;
      const order = await tx.order.create({
        data: {
          userId,
          instrumentId: instrument.id,
          side: input.side,
          type: input.type,
          validity,
          productType,
          status: input.type === 'LIMIT' ? 'OPEN' : 'TRIGGER_PENDING',
          quantity: input.quantity,
          price: input.price,
          triggerPrice: input.triggerPrice,
          marginBlocked: margin,
          expiresAt: validity === 'DAY' ? todayIstSessionEnd() : null,
          placedByAgent: input.placedByAgent ?? null,
          executionIntentId: input.executionIntentId ?? null,
          exitOfIntentId: input.exitOfIntentId ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });
      await tx.paperWallet.update({
        where: { userId },
        data: { marginUsed: { increment: margin }, cashBalance: { decrement: margin } },
      });
      // A resting order counts against the trade limit at placement, not at
      // fill — the decision the limit governs is the one being made now. The
      // matching engine deliberately does not re-check discipline when this
      // order later fills. An own stop or exit is no new trade: setting one must
      // never cost the person a trade of their day.
      if (intent === 'open') {
        await this.discipline.recordPlacement(tx, disciplinePlan);
        if (disciplinePlan.mayPause) await this.discipline.refuseDuringPause(tx, userId);
      }
      return order;
    });
    return placed ?? this.rejectNewOrder(userId, instrument, input, productType, validity, 'Insufficient margin');
  }

  private async rejectNewOrder(
    userId: string,
    instrument: Instrument,
    input: PlaceOrderInput,
    productType: ProductType,
    validity: OrderValidity,
    reason: string,
  ): Promise<Order> {
    const rejected = await this.prisma.order.create({
      data: {
        userId,
        instrumentId: instrument.id,
        side: input.side,
        type: input.type,
        validity,
        productType,
        status: 'REJECTED',
        quantity: input.quantity,
        price: input.price,
        triggerPrice: input.triggerPrice,
        rejectReason: reason,
        // A REJECTED order is attributed too. An agent whose orders are being
        // refused is precisely the case someone needs to see, and dropping the
        // attribution here would hide it.
        placedByAgent: input.placedByAgent ?? null,
        executionIntentId: input.executionIntentId ?? null,
        exitOfIntentId: input.exitOfIntentId ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
      },
    });
    if (!input.placedByAgent) {
      void this.notifications
        ?.create(userId, {
          category: 'trade',
          title: 'Order rejected',
          body: `${input.side} ${instrument.symbol} × ${input.quantity} was rejected: ${reason}.`,
          dedupeKey: `trade:order:${rejected.id}:rejected`,
          metadata: { orderId: rejected.id, symbol: instrument.symbol, side: input.side, quantity: input.quantity, status: 'REJECTED', link: '/orders' },
        })
        .catch(() => undefined);
    }
    return rejected;
  }

  /** Tell a person that a resting order ended because the account could not pay for it. */
  notifyOrderUnpaid(order: Order, symbol: string): void {
    if (order.placedByAgent || !this.notifications) return;
    void this.notifications
      .create(order.userId, {
        category: 'trade',
        title: 'Order cancelled',
        body: `${order.side} ${symbol} × ${order.quantity} was cancelled: there was not enough paper money at the price it would have filled at.`,
        dedupeKey: `trade:order:${order.id}:unpaid`,
        metadata: { orderId: order.id, symbol, side: order.side, quantity: order.quantity, status: 'CANCELLED', link: '/orders' },
      })
      .catch(() => undefined);
  }

  /** Emit a `'trade'` in-app notification when a human trader's paper order fills. */
  notifyOrderFilled(order: Order, symbol: string): void {
    void this.notifyLeftoverExits(order);
    if (order.placedByAgent || !this.notifications) return;
    const price = order.avgFillPrice != null ? ` at ₹${Number(order.avgFillPrice).toFixed(2)}` : '';
    void this.notifications
      .create(order.userId, {
        category: 'trade',
        title: 'Order filled',
        body: `${order.side} ${symbol} × ${order.filledQuantity} filled${price}.`,
        dedupeKey: `trade:order:${order.id}:filled`,
        metadata: { orderId: order.id, symbol, side: order.side, quantity: order.filledQuantity, status: order.status, link: '/orders' },
      })
      .catch(() => undefined);
  }

  /**
   * Can the account pay for this resting order at the price it would fill at?
   *
   * Its margin was blocked at the price the person typed, and the market decides
   * the fill: a sale "at 0.01 or better" blocks almost nothing and fills at the
   * market. So the position's real margin is worked out again, under the lock,
   * with the same numbers `executeFill` will write. A fill that needs no further
   * money always passes, and so does every fill that closes a position. Charges
   * are left out, as they are for a market order.
   */
  async canPayFill(tx: Tx, order: Order, instrument: Instrument, fillPrice: number, fillQty: number, free: number): Promise<boolean> {
    const { userId, instrumentId, productType } = order;
    const existing = await tx.position.findUnique({
      where: { userId_instrumentId_productType: { userId, instrumentId, productType } },
      select: { quantity: true, avgPrice: true, marginUsed: true },
    });
    const { newQuantity, newAvgPrice, realizedPnlDelta } = applyFill(
      existing?.quantity ?? 0,
      existing ? Number(existing.avgPrice) : 0,
      order.side,
      fillQty,
      fillPrice,
    );
    if (computeOrderIntent(existing?.quantity ?? 0, order.side, fillQty) === 'reduce') return true;
    const margin = computeMargin(instrument, newQuantity >= 0 ? 'BUY' : 'SELL', productType, Math.abs(newAvgPrice), Math.abs(newQuantity));
    const needs = margin - Number(existing?.marginUsed ?? 0) - Number(order.marginBlocked) - realizedPnlDelta;
    return needs <= Math.max(0, free);
  }

  /** Call after the transaction that closed the position. See `announceLeftoverExits`. */
  notifyLeftoverExits(position: PositionKey): Promise<void> {
    return announceLeftoverExits(this.prisma, this.notifications, position);
  }

  /**
   * Applies a fill (full order quantity, from a MARKET order or a resting
   * order the matching engine just triggered) atomically: records the
   * Trade, updates the Position (add/close/flip via `applyFill`), realizes
   * P&L into the wallet, and settles margin — the order's originally
   * blocked margin is released and the position's own margin (recomputed
   * from its new quantity/avgPrice) is (re)blocked.
   *
   * The caller holds the account (`onPaperAccount`) in this same transaction,
   * and read `order` after that.
   *
   * Only ever called from within an existing `$transaction` (`tx`), by
   * `placeOrder` for MARKET fills and by `MatchingEngineService` for
   * resting-order fills, so both paths share one correctness-critical path.
   */
  async executeFill(
    tx: Tx,
    order: Order,
    instrument: Instrument,
    fillPrice: number,
    fillQty: number,
    /** LTP at the moment of fill, when the caller has one (MARKET orders) —
     *  used only to report `slippage` (fillPrice vs. the price the user saw
     *  when placing the order). Resting LIMIT/SL/SL_M fills have no single
     *  "LTP at placement" to compare against, so this is omitted there and
     *  slippage is reported as 0 (the fill happened exactly at the
     *  triggered price by construction). */
    referenceLtp?: number,
    /**
     * Yesterday's close for this instrument, when the caller's quote carried
     * one (`LivePrice.previousClose`) — the mark to stamp as this position's
     * session open on the first fill of a new day.
     *
     * It belongs here rather than being read back at display time because a
     * fill can take a position to zero, and a closed position's share of
     * Today's P&L must be settled at the moment it closes: if it were
     * re-derived later, an instrument the feed had since stopped pricing
     * would quietly change a figure that was already final, and Portfolio
     * would disagree with the order book again — intermittently, which is
     * worse. Omitted on the square-off/settlement path, which has no quote;
     * the fill price is the fallback there, and it makes the position
     * contribute nothing to today rather than contributing a guess.
     */
    sessionOpenMark?: number | null,
  ): Promise<Order> {
    const gross = fillPrice * fillQty;
    const charges = Number((gross * CHARGES_RATE).toFixed(2));

    const trade = await tx.trade.create({
      data: { orderId: order.id, userId: order.userId, instrumentId: instrument.id, side: order.side, quantity: fillQty, fillPrice, charges },
    });

    const existing = await tx.position.findUnique({
      where: { userId_instrumentId_productType: { userId: order.userId, instrumentId: instrument.id, productType: order.productType } },
    });
    const dayKey = istDayKey(new Date());
    const anchorStale = !existing?.sessionAnchorAt || istDayKey(existing.sessionAnchorAt) !== dayKey;

    const { newQuantity, newAvgPrice, realizedPnlDelta } = applyFill(
      existing?.quantity ?? 0,
      existing ? Number(existing.avgPrice) : 0,
      order.side,
      fillQty,
      fillPrice,
    );

    // `realizedPnl` is written whenever the fill closed quantity, 0.00
    // included, so `realizedPnl IS NOT NULL` means exactly "this fill closed
    // something" for every reader of the column. See `closingQuantity`.
    const closedQuantity = closingQuantity(existing?.quantity ?? 0, order.side, fillQty);
    if (closedQuantity > 0) {
      await tx.trade.update({
        where: { id: trade.id },
        data: { realizedPnl: Number(realizedPnlDelta.toFixed(2)), closedQuantity },
      });
    }

    const newRealizedTotal = Number(existing?.realizedPnl ?? 0) + realizedPnlDelta;
    // No live underlying spot on this path (executeFill is also reached from
    // the matching engine, which holds only the contract's own price), so a
    // short-option position re-margins off its strike. Near the money that is
    // within a percent or two of spot, and it is the same basis the placement
    // check used if the chain was briefly unavailable.
    const newMargin =
      newQuantity === 0
        ? 0
        : computeMargin(
            instrument,
            newQuantity >= 0 ? 'BUY' : 'SELL',
            order.productType,
            Math.abs(newAvgPrice),
            Math.abs(newQuantity),
          );

    // CNC settlement cohort (see SettlementService / the Position/Holding
    // schema comments). Only ever set for CNC — MIS/NRML never carry a
    // settlement date, so they structurally can never reach Holding. A BUY
    // joins the existing pending cohort's date if one is still outstanding
    // (position-level, not per-lot — a documented simplification, see
    // schema.prisma); a fresh cohort (nothing pending) gets a new T+1 date.
    // closeReason clears the moment quantity is nonzero again (a fill
    // reopening a flattened/settled row) and is set to 'FLATTENED' — never
    // 'SETTLED', that belongs to SettlementService alone — whenever a fill
    // brings quantity to exactly zero.
    const isCncBuy = order.productType === 'CNC' && order.side === 'BUY';
    const existingSettlesAt = existing?.settlesAt ?? null;
    const settlementFields =
      newQuantity === 0
        ? { settlesAt: null, closeReason: 'FLATTENED' as const }
        : {
            settlesAt:
              isCncBuy && (!existingSettlesAt || existingSettlesAt <= new Date()) ? nextTradingDay() : existingSettlesAt,
            closeReason: null,
          };

    let position: Position;
    if (!existing) {
      position = await tx.position.create({
        data: {
          userId: order.userId,
          instrumentId: instrument.id,
          productType: order.productType,
          quantity: newQuantity,
          avgPrice: newAvgPrice,
          realizedPnl: newRealizedTotal,
          marginUsed: newMargin,
          // A position that did not exist a moment ago opened the session
          // flat, so `sessionOpenQty: 0` — and with no quantity to apply it
          // to, the mark here cannot affect Today's P&L either way.
          sessionOpenQty: 0,
          sessionOpenAvgPrice: newAvgPrice,
          sessionOpenMarketPrice: fillPrice,
          sessionAnchorAt: new Date(),
          ...settlementFields,
        },
      });
    } else {
      position = await tx.position.update({
        where: { id: existing.id },
        data: {
          quantity: newQuantity,
          avgPrice: newAvgPrice,
          realizedPnl: newRealizedTotal,
          marginUsed: newMargin,
          ...settlementFields,
          // First trade of a new IST day snapshots yesterday's carry-forward
          // baseline for PositionService's daily-P&L split; otherwise unchanged.
          //
          // The mark is yesterday's close when the caller had a quote that
          // carried one, and the fill price only when it did not. That order
          // matters: the fill price is not a session-open price, so measuring
          // against it credits today with none of the move from the close to
          // the fill. On a position carried in and closed by this very fill
          // that made Today's P&L read 0.00 while the order book showed the
          // whole P&L — the two screens disagreeing about one fill. The fill
          // price stays the fallback precisely because it is neutral: it
          // cancels this fill's realized P&L instead of dating P&L earned in
          // earlier sessions to today.
          ...(anchorStale
            ? {
                sessionOpenQty: existing.quantity,
                sessionOpenAvgPrice: existing.avgPrice,
                sessionOpenMarketPrice: sessionOpenMark ?? fillPrice,
                sessionAnchorAt: new Date(),
              }
            : {}),
        },
      });
    }

    // wallet.marginUsed must always equal (every open position's margin) +
    // (every resting order's blocked margin). A fill retires BOTH this
    // order's own block AND the position's pre-fill margin, replacing them
    // with the position's post-fill margin — so the delta has to subtract
    // both, not just the order's. Omitting the position term was a real bug:
    // MARKET orders never block their own margin (order.marginBlocked stays
    // 0), so closing a position via a MARKET order — or via a LIMIT/SL
    // placed at a very different reference price — left the position's old
    // margin permanently stranded in wallet.marginUsed after the position
    // itself had gone to zero.
    const previousPositionMargin = existing ? Number(existing.marginUsed) : 0;
    const marginDelta = newMargin - previousPositionMargin - Number(order.marginBlocked);
    await tx.paperWallet.update({
      where: { userId: order.userId },
      data: {
        marginUsed: { increment: marginDelta },
        cashBalance: { decrement: marginDelta + charges - realizedPnlDelta },
        realizedPnl: { increment: realizedPnlDelta },
      },
    });

    // Mirror the realized P&L this fill locked in onto today's discipline
    // session, in this same transaction — the loss-limit check is a single
    // point read against that counter rather than an aggregate over trades,
    // so it must never be able to drift from the fills that moved it. Also
    // where the one-time profit-target notice fires. A no-op when the trader
    // never opened a session today.
    await this.discipline.applyRealizedPnl(tx, order.userId, realizedPnlDelta);

    // Closed, or turned to the other side: what was resting to close it is over.
    if (existing && existing.quantity !== 0 && Math.sign(newQuantity) !== Math.sign(existing.quantity)) {
      await cancelLeftoverExits(tx, order, order.id);
    }

    return tx.order.update({
      where: { id: order.id },
      data: {
        status: 'FILLED',
        filledQuantity: fillQty,
        avgFillPrice: fillPrice,
        charges,
        slippage: referenceLtp != null ? Number((fillPrice - referenceLtp).toFixed(2)) : 0,
      },
    });
  }

  async modifyOrder(userId: string, orderId: string, patch: ModifyOrderInput): Promise<Order> {
    return onPaperAccount(this.prisma, userId, (tx, free) => this.modifyLocked(tx, free, userId, orderId, patch));
  }

  private async modifyLocked(tx: Tx, free: number, userId: string, orderId: string, patch: ModifyOrderInput): Promise<Order> {
    const order = await tx.order.findFirst({ where: { id: orderId, userId }, include: { instrument: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (!['OPEN', 'TRIGGER_PENDING', 'PENDING'].includes(order.status)) {
      throw new BadRequestException(`Cannot modify an order in status ${order.status}`);
    }
    if (patch.quantity != null && patch.quantity % order.instrument.lotSize !== 0) {
      throw new BadRequestException(`Quantity must be a multiple of lot size ${order.instrument.lotSize}`);
    }

    const newPrice = patch.price ?? (order.price ? Number(order.price) : undefined);
    const newTrigger = patch.triggerPrice ?? (order.triggerPrice ? Number(order.triggerPrice) : undefined);
    const referencePrice = order.type === 'LIMIT' ? newPrice! : (newTrigger ?? Number(order.price ?? 0));
    // As at placement: an order that only reduces the position blocks nothing.
    const held = await tx.position.findUnique({
      where: { userId_instrumentId_productType: { userId, instrumentId: order.instrumentId, productType: order.productType } },
      select: { quantity: true },
    });
    let newQuantity = patch.quantity ?? order.quantity;
    if (Number(order.marginBlocked) === 0) {
      // It only closes. Made larger than the position it would open the other side,
      // past the limits every new trade is asked about.
      const closable = Math.max(0, order.side === 'SELL' ? (held?.quantity ?? 0) : -(held?.quantity ?? 0));
      if (closable === 0 || (patch.quantity ?? 0) > closable) {
        throw new BadRequestException(`This order closes a position of ${closable} and cannot be larger. Place a new order instead.`);
      }
      newQuantity = Math.min(newQuantity, closable);
    }
    const opens = computeOrderIntent(held?.quantity ?? 0, order.side, newQuantity) === 'open';
    // Moved to the market, an old entry would be a new one.
    if (opens) await this.discipline.refuseDuringPause(tx, userId);
    const newMargin =
      !opens
        ? 0
        : computeMargin(order.instrument, order.side, order.productType, referencePrice, newQuantity);
    const marginDelta = newMargin - Number(order.marginBlocked);

    if (marginDelta !== 0) {
      if (marginDelta > free) throw new BadRequestException('Insufficient margin for this modification');
      await tx.paperWallet.update({ where: { userId }, data: { marginUsed: { increment: marginDelta }, cashBalance: { decrement: marginDelta } } });
    }
    return tx.order.update({
      where: { id: orderId },
      data: { quantity: newQuantity, price: newPrice, triggerPrice: newTrigger, marginBlocked: newMargin },
    });
  }

  async cancelOrder(userId: string, orderId: string): Promise<Order> {
    return onPaperAccount(this.prisma, userId, async (tx) => {
      const order = await tx.order.findFirst({ where: { id: orderId, userId } });
      if (!order) throw new NotFoundException('Order not found');
      if (!['OPEN', 'TRIGGER_PENDING', 'PENDING', 'PARTIALLY_FILLED'].includes(order.status)) {
        throw new BadRequestException(`Cannot cancel an order in status ${order.status}`);
      }
      if (Number(order.marginBlocked) > 0) {
        await tx.paperWallet.update({
          where: { userId },
          data: { marginUsed: { decrement: order.marginBlocked }, cashBalance: { increment: order.marginBlocked } },
        });
      }
      return tx.order.update({ where: { id: orderId }, data: { status: 'CANCELLED' } });
    });
  }

  /**
   * Locks the position row for the rest of the transaction and refuses (409)
   * unless `side`/`quantity` only reduces it. Postgres re-reads the row after
   * waiting on the lock, so a second closer sees the first one's result.
   */
  private async assertReduces(
    tx: Prisma.TransactionClient,
    userId: string,
    instrumentId: string,
    productType: ProductType,
    side: OrderSide,
    quantity: number,
  ): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ quantity: number }>>`
      SELECT "quantity" FROM "Position"
      WHERE "userId" = ${userId} AND "instrumentId" = ${instrumentId} AND "productType" = ${productType}::"ProductType"
      FOR UPDATE
    `;
    const held = Number(rows[0]?.quantity ?? 0);
    const reduces = side === 'SELL' ? held >= quantity : -held >= quantity;
    if (!reduces) throw new ConflictException(REDUCE_ONLY_REFUSED);
  }

  /**
   * Closes one position, or `quantity` of it, with a MARKET order in the
   * opposite direction. Reduce-only: if another closer got there first, this is refused (409)
   * rather than opening the opposite position.
   */
  async exitPosition(userId: string, instrumentId: string, productType: ProductType = 'MIS', quantity?: number, idempotencyKey?: string): Promise<PlacedOrder> {
    const exit = async () => {
      const position = await this.prisma.position.findUnique({
        where: { userId_instrumentId_productType: { userId, instrumentId, productType } },
        include: { instrument: true },
      });
      if (!position || position.quantity === 0) throw new NotFoundException('No open position to exit');
      return this.placeNew(userId, {
        symbol: position.instrument.symbol,
        side: position.quantity > 0 ? 'SELL' : 'BUY',
        type: 'MARKET',
        quantity: quantity ?? Math.abs(position.quantity),
        productType,
        reduceOnly: true,
        idempotencyKey,
      });
    };
    // "Close 4 of 10" sent twice would close 8: reduce-only does not stop that, the key does.
    return orderOnce(
      this.prisma,
      userId,
      idempotencyKey,
      (o) => o.instrumentId === instrumentId && o.type === 'MARKET' && o.productType === productType && (quantity === undefined || o.quantity === quantity),
      exit,
      (o) => ({ ...o, alreadyPlaced: true }),
    );
  }

  /** Exits every open position for the user, one MARKET order each. Never
   *  throws for an individual failure (e.g. one symbol's live price is
   *  momentarily unreachable) — collects per-position results instead, so
   *  one bad quote can't block flattening everything else. */
  async exitAll(userId: string): Promise<Array<{ instrumentId: string; symbol: string; order?: Order; error?: string }>> {
    const positions = await this.prisma.position.findMany({ where: { userId, quantity: { not: 0 } }, include: { instrument: true } });
    const results: Array<{ instrumentId: string; symbol: string; order?: Order; error?: string }> = [];
    for (const position of positions) {
      try {
        const order = await this.exitPosition(userId, position.instrumentId, position.productType);
        results.push({ instrumentId: position.instrumentId, symbol: position.instrument.symbol, order });
      } catch (err) {
        this.logger.error(`exitAll: failed to exit ${position.instrument.symbol}`, err as Error);
        results.push({ instrumentId: position.instrumentId, symbol: position.instrument.symbol, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return results;
  }

  /**
   * The order book, each row labelled MANUAL or AGENT. The label is derived from
   * the intent links already on the row (see order-attribution.ts) — an agent's
   * entry AND its exits are both marked, so a position the agent opened and then
   * squared off reads as two agent orders rather than one agent order and one
   * unexplained sell.
   */
  async orderBook(userId: string, statusFilter?: OrderStatus[]) {
    const orders = await this.prisma.order.findMany({
      where: { userId, ...(statusFilter ? { status: { in: statusFilter } } : {}) },
      include: {
        instrument: true,
        // The order's own fills, which are what turn a bare price into a
        // round trip: `Trade.realizedPnl` says whether this order opened a
        // position or closed one, and carries the P&L if it closed. Indexed
        // by `orderId`, and capped at 200 orders above. Summarised below and
        // never returned raw — the order book is a list of orders.
        trades: {
          select: { side: true, quantity: true, fillPrice: true, realizedPnl: true, closedQuantity: true },
          orderBy: { executedAt: 'asc' },
        },
        ...ATTRIBUTION_INCLUDE,
      },
      orderBy: { placedAt: 'desc' },
      take: 200,
    });
    const orderIds = orders.map((o) => o.id);
    const intentIds = orders.flatMap((o) => [o.executionIntentId, o.exitOfIntentId].filter((x): x is string => Boolean(x)));
    const [autoTrades, ceoDecisions] = await Promise.all([
      orderIds.length
        ? this.prisma.autonomousTrade.findMany({
            where: { OR: [{ entryOrderId: { in: orderIds } }, { exitOrderId: { in: orderIds } }] },
            select: {
              id: true,
              candidateId: true,
              entryOrderId: true,
              exitOrderId: true,
              exitReason: true,
              candidate: { select: { setupName: true, setupId: true, scanId: true } },
            },
          }).catch(() => [])
        : [],
      intentIds.length
        ? this.prisma.traderCeoDecision.findMany({
            where: { intentId: { in: intentIds } },
            select: { id: true, intentId: true },
          }).catch(() => [])
        : [],
    ]);
    const autoByOrderId = new Map<string, (typeof autoTrades)[number]>();
    for (const t of autoTrades) {
      if (t.entryOrderId) autoByOrderId.set(t.entryOrderId, t);
      if (t.exitOrderId) autoByOrderId.set(t.exitOrderId, t);
    }
    const decByIntentId = new Map<string, string>();
    for (const d of ceoDecisions) if (d.intentId) decByIntentId.set(d.intentId, d.id);

    return orders.map(({ executionIntent, exitOfIntent, trades, ...order }) => {
      const attr = attributionOf({ ...order, executionIntent, exitOfIntent });
      const auto = autoByOrderId.get(order.id);
      const isAutoExit = Boolean(auto && auto.exitOrderId === order.id);
      const intentKey = order.executionIntentId ?? order.exitOfIntentId ?? null;
      return {
        ...order,
        ...attr,
        ...(auto ? {
          role: isAutoExit ? ('EXIT' as const) : ('ENTRY' as const),
          exitReason: isAutoExit ? (auto.exitReason ?? null) : null,
          profileName: attr.profileName ?? `autonomous-${auto.candidate?.setupId ?? 'brain'}`,
        } : {}),
        correlationId: intentKey ?? auto?.candidateId ?? null,
        decisionId: (intentKey ? decByIntentId.get(intentKey) : null) ?? auto?.candidateId ?? intentKey,
        strategyName: auto?.candidate?.setupName ?? null,
        ...summarizeFills(
          trades.map((t) => ({
            side: t.side,
            quantity: t.quantity,
            fillPrice: Number(t.fillPrice),
            realizedPnl: t.realizedPnl == null ? null : Number(t.realizedPnl),
            closedQuantity: t.closedQuantity,
          })),
        ),
      };
    });
  }

  /** The trade book. A trade inherits its attribution from the order that
   *  produced it. */
  async tradeBook(userId: string) {
    const trades = await this.prisma.trade.findMany({
      where: { userId },
      include: {
        instrument: true,
        order: {
          select: { executionIntentId: true, exitOfIntentId: true, placedByAgent: true, closedBySystem: true, ...ATTRIBUTION_INCLUDE },
        },
      },
      orderBy: { executedAt: 'desc' },
      take: 200,
    });
    return trades.map(({ order, ...trade }) => ({
      ...trade,
      ...attributionOf({
        executionIntentId: order.executionIntentId,
        exitOfIntentId: order.exitOfIntentId,
        placedByAgent: order.placedByAgent,
        closedBySystem: order.closedBySystem,
        executionIntent: order.executionIntent,
        exitOfIntent: order.exitOfIntent,
      }),
    }));
  }

  /**
   * Closes an expired option position at its cash-settlement value.
   *
   * An expired contract has no market: `MarketPriceService.getOptionPrice`
   * throws once the exchange drops the chain, so `exitPosition` can never
   * succeed and the position — and the margin it blocks — would be stranded
   * forever. Exchanges cash-settle index options at intrinsic value against the
   * underlying's expiry-day close, and this does the same through the one fill
   * path (`executeFill`), so P&L, margin release and the wallet all move exactly
   * as they do for any other close.
   *
   * `settlementPrice` is supplied by the caller (`SquareOffService`) from real
   * data. It is never invented here.
   */
  async settleExpiredPosition(
    userId: string,
    instrumentId: string,
    productType: ProductType,
    settlementPrice: number,
  ): Promise<Order> {
    if (!(settlementPrice >= 0) || !Number.isFinite(settlementPrice)) {
      throw new BadRequestException('Settlement price must be a non-negative number');
    }
    const settled = await onPaperAccount(this.prisma, userId, async (tx) => {
      const position = await tx.position.findUnique({
        where: { userId_instrumentId_productType: { userId, instrumentId, productType } },
        include: { instrument: true },
      });
      if (!position || position.quantity === 0) throw new NotFoundException('No open position to settle');
      const qty = Math.abs(position.quantity);
      const order = await tx.order.create({
        data: {
          userId,
          instrumentId,
          side: position.quantity > 0 ? 'SELL' : 'BUY',
          type: 'MARKET',
          validity: 'IOC',
          productType,
          status: 'PENDING',
          quantity: qty,
        },
      });
      // No session-open mark, and none obtainable: the chain this contract
      // priced is gone (that is why it is being settled), so its close at
      // yesterday's session cannot be read back from anywhere. `executeFill`
      // falls back to the settlement price, which makes an expired position
      // carried in from an earlier day contribute 0 to Today's P&L while its
      // settlement order shows the realized P&L in full. Deliberate: the
      // alternative is to date the whole position's lifetime P&L to today.
      return this.executeFill(tx, order, position.instrument, settlementPrice, qty);
    });
    void this.notifyLeftoverExits(settled);
    return settled;
  }
}
