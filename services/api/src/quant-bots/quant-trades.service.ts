import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { Prisma, QuantBotTrade } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { HoldingsService } from '../sim/holdings.service';
import { MarketPriceService, parseOptionSymbol } from '../sim/market-price.service';
import { OrderService } from '../sim/order.service';
import { bookOf, worthOf, type Book, type Fill } from './quant-bots';

export interface PlanLeg { symbol: string; side: 'BUY' | 'SELL'; quantity: number }
type Trade = QuantBotTrade & { bot: { userId: string; kind: string } };
const productOf = (symbol: string) => (parseOptionSymbol(symbol) ? ('NRML' as const) : ('CNC' as const));
/** What a person may read: the account's own words. Anything else is a fault of ours, and goes to the log only. */
class NotFilled extends Error {}
const reason = (err: unknown) => (err instanceof HttpException || err instanceof NotFilled ? err.message.slice(0, 200) : 'The order could not be placed because of a technical fault.');

/**
 * Carries a bot's trade through the paper account, and reads its book back from the orders.
 *
 * Every order has a key made of the trade and its place in it. Asked for again after a crash,
 * the account gives back the first order, so nothing is bought twice. A trade of several legs
 * that does not come together is taken apart again at once.
 */
@Injectable()
export class QuantTradesService {
  private readonly logger = new Logger(QuantTradesService.name);
  constructor(private readonly prisma: PrismaService, private readonly orders: OrderService, private readonly prices: MarketPriceService, private readonly holdings: HoldingsService) {}

  private async place(t: Trade, leg: PlanLeg, key: string, close = false): Promise<void> {
    const order = await this.orders.placeOrder(t.bot.userId, { symbol: leg.symbol, side: leg.side, type: 'MARKET', quantity: leg.quantity, productType: productOf(leg.symbol), placedByAgent: `quant-bot:${t.bot.kind}`, idempotencyKey: `quant:${t.id}:${key}`, ...(close && { reduceOnly: true }) });
    if (order.status !== 'FILLED') throw new NotFilled(order.rejectReason ?? 'The order was not filled.');
  }

  /** What the account holds. Bought shares are a position first and a holding from the next trading day on. */
  private async there(userId: string, symbol: string): Promise<{ position: number; holding: number; instrumentId: string | null }> {
    const [p, h] = await Promise.all([
      this.prisma.position.findFirst({ where: { userId, productType: productOf(symbol), instrument: { symbol } }, select: { quantity: true, instrumentId: true } }),
      productOf(symbol) === 'CNC' ? this.prisma.holding.findFirst({ where: { userId, instrument: { symbol } }, select: { quantity: true, instrumentId: true } }) : null,
    ]);
    return { position: p?.quantity ?? 0, holding: h?.quantity ?? 0, instrumentId: h?.instrumentId ?? p?.instrumentId ?? null };
  }

  /** Gives `quantity` of what is open back: first from the position, the rest from the holding. The key names what was left, so a second try sells only the rest. */
  private async giveBack(t: Trade, symbol: string, open: number, quantity: number): Promise<void> {
    const { position, holding, instrumentId } = await this.there(t.bot.userId, symbol), side = open > 0 ? ('SELL' as const) : ('BUY' as const);
    const first = Math.min(quantity, Math.max(0, open > 0 ? position : -position)), rest = Math.min(quantity - first, holding);
    if (first > 0) await this.place(t, { symbol, side, quantity: first }, `out-${symbol}-${open}`, true);
    if (rest > 0 && instrumentId) await this.holdings.sell(t.bot.userId, instrumentId, rest, `quant:${t.id}:out-${symbol}-${open}-held`);
  }

  private async fills(t: Trade): Promise<Fill[]> {
    const rows = await this.prisma.trade.findMany({ where: { userId: t.bot.userId, order: { idempotencyKey: { startsWith: `quant:${t.id}:` } } }, include: { instrument: { select: { symbol: true } } }, orderBy: { executedAt: 'asc' } });
    return rows.map((r) => ({ symbol: r.instrument.symbol, side: r.side, quantity: r.quantity, price: Number(r.fillPrice), charges: Number(r.charges) }));
  }

  /** The book, with what somebody else closed: the account itself on expiry day, or the person by hand. */
  async book(t: Trade): Promise<Book & { lost: boolean }> {
    const fills = await this.fills(t), mine = bookOf(fills);
    let lost = false;
    for (const [symbol, quantity] of mine.open) {
      const { position, holding } = await this.there(t.bot.userId, symbol), held = position + holding;
      if (Math.sign(held) === Math.sign(quantity) && Math.abs(held) >= Math.abs(quantity)) continue;
      const other = await this.prisma.trade.findFirst({ where: { userId: t.bot.userId, instrument: { symbol }, side: quantity > 0 ? 'SELL' : 'BUY', executedAt: { gte: t.openedAt }, order: { OR: [{ idempotencyKey: null }, { NOT: { idempotencyKey: { startsWith: `quant:${t.id}:` } } }] } }, orderBy: { executedAt: 'desc' } });
      if (!other) lost = true;
      const part = other ? Math.abs(quantity) / other.quantity : 0;
      fills.push({ symbol, side: quantity > 0 ? 'SELL' : 'BUY', quantity: Math.abs(quantity), price: other ? Number(other.fillPrice) : 0, charges: other ? Number(other.charges) * Math.min(1, part) : 0 });
    }
    return { ...bookOf(fills), lost };
  }

  async open(botId: string, plan: PlanLeg[], maxLoss: number | null, tx: Prisma.TransactionClient): Promise<string> {
    return (await tx.quantBotTrade.create({ data: { botId, plan: plan as unknown as Prisma.InputJsonValue, maxLoss } })).id;
  }

  private load(id: string): Promise<Trade | null> {
    return this.prisma.quantBotTrade.findUnique({ where: { id }, include: { bot: { select: { userId: true, kind: true } } } });
  }

  /** Places what is planned. One leg refused: the others are taken back, and the trade ends. */
  async carryOut(id: string): Promise<{ ok: boolean; why: string | null }> {
    const t = await this.load(id);
    if (!t || t.state !== 'opening') return { ok: t?.state === 'open', why: null };
    const legs = t.plan as unknown as PlanLeg[];
    try {
      for (const [i, leg] of legs.entries()) await this.place(t, leg, `in${i}`);
      await this.prisma.quantBotTrade.update({ where: { id }, data: { state: 'open' } });
      return { ok: true, why: null };
    } catch (err) {
      const why = reason(err);
      this.logger.warn(`quant bot ${t.bot.kind}: not opened: ${(err as Error).message.replace(/\s+/g, ' ').slice(-400)}`);
      await this.prisma.quantBotTrade.update({ where: { id }, data: { state: 'closing', note: `Not opened: ${why}` } });
      await this.finish(id);
      return { ok: false, why };
    }
  }

  /** Brings a fund holding to `want` units. */
  async resize(id: string, want: number, day: string): Promise<void> {
    const t = await this.load(id);
    if (!t || t.state !== 'open') return;
    const [[symbol, have] = ['', 0]] = [...(await this.book(t)).open];
    if (!symbol || want === have) return;
    if (want > have) await this.place(t, { symbol, side: 'BUY', quantity: want - have }, `size-${day}`);
    else await this.giveBack(t, symbol, have, have - want);
  }

  async close(id: string, note: string): Promise<void> {
    await this.prisma.quantBotTrade.updateMany({ where: { id, state: 'open' }, data: { state: 'closing', note } });
    await this.finish(id);
  }

  /** Closes what is left, the sold options first, and writes the result once nothing is held. Goes on next time when a price is missing. */
  async finish(id: string): Promise<void> {
    const t = await this.load(id);
    if (!t || t.state === 'closed') return;
    if (t.state === 'closing') {
      for (const [symbol, q] of [...(await this.book(t)).open].sort(([, a], [, b]) => a - b)) {
        try { await this.giveBack(t, symbol, q, Math.abs(q)); }
        catch (err) { this.logger.warn(`quant bot ${t.bot.kind}: ${symbol} is not closed yet: ${(err as Error).message.replace(/\s+/g, ' ').slice(-400)}`); return; }
      }
    }
    const book = await this.book(t);
    if (book.open.size > 0) return;
    await this.prisma.quantBotTrade.updateMany({ where: { id, state: { not: 'closed' } }, data: { state: 'closed', closedAt: new Date(), result: book.lost ? null : Math.round(book.cash * 100) / 100 } });
  }

  /** What a running trade would bring now. Null without a price for every part. */
  async worth(t: Trade): Promise<{ worth: number | null; open: Array<{ symbol: string; quantity: number }> }> {
    const book = await this.book(t), now = new Map<string, number>();
    for (const symbol of book.open.keys()) {
      const p = await this.prices.resolveInstrument(symbol).then((i) => this.prices.getPrice(i)).catch(() => null);
      if (p) now.set(symbol, p.ltp);
    }
    return { worth: book.lost ? null : worthOf(book, now), open: [...book.open].map(([symbol, quantity]) => ({ symbol, quantity })) };
  }
}
