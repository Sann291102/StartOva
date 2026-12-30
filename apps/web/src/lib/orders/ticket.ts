import type { OrderDto, OrderSide, OrderType, PositionDto, ProductType } from '@/lib/oms';
import { fmt, inr } from '@/lib/format';
import { ApiError } from '@/lib/api';

/**
 * What the order ticket works out and says. Pure. The server decides every order;
 * these figures only let a person see beforehand what it will look at.
 */

/** The rates of `services/api/src/sim/order.service.ts`. A test holds the two together. */
export const MARGIN_RATES = { shortOption: 0.13, future: 0.15, intraday: 0.2 } as const;

export interface Draft {
  side: OrderSide;
  type: OrderType;
  product: ProductType;
  quantity: number;
  /** The live price, or the limit price of a limit order. Null when there is none. */
  price: number | null;
  /** Set for an option contract. */
  strike?: number | null;
  /** Price of the stock or index under an option, when it is known. */
  under?: number | null;
  isFuture?: boolean;
}

/** Quantity held of this contract in this product, long above zero. */
export const heldOf = (positions: readonly PositionDto[] | null | undefined, symbol: string, product: ProductType) =>
  positions?.find((p) => p.symbol === symbol && p.productType === product && p.positionStatus === 'OPEN')?.quantity ?? 0;

/** An order against what is held, and not larger than it, gives money free instead of taking it. */
export const closesOnly = (held: number, d: Pick<Draft, 'side' | 'quantity'>) =>
  held !== 0 && Math.sign(held) !== (d.side === 'BUY' ? 1 : -1) && d.quantity <= Math.abs(held);

/** Money the order will hold back, or null when it cannot be known. */
export function marginOf(d: Draft, held = 0): number | null {
  if (d.quantity <= 0) return null;
  if (closesOnly(held, d)) return 0;
  if (d.strike != null && d.side === 'SELL') return (d.under && d.under > 0 ? d.under : d.strike) * d.quantity * MARGIN_RATES.shortOption;
  if (d.price == null || !(d.price > 0)) return null;
  const value = d.price * d.quantity;
  if (d.strike != null || d.product === 'CNC') return value;
  return value * (d.isFuture ? MARGIN_RATES.future : MARGIN_RATES.intraday);
}

export type Answer =
  | { kind: 'filled'; text: string }
  | { kind: 'waiting'; text: string; order: OrderDto }
  | { kind: 'refused'; text: string; lessHelps: boolean }
  | { kind: 'unknown'; text: string };

const DONE = { BUY: 'Bought', SELL: 'Sold' } as const;

/** The server's answer in one sentence. */
export function answerOf(order: OrderDto, name: string, margin: number | null, available: number | null): Answer {
  const before = order.alreadyPlaced ? ' It had arrived the first time, so no second order was placed.' : '';
  if (order.status === 'FILLED') return { kind: 'filled', text: `${DONE[order.side]} ${order.filledQuantity} ${name} at ${fmt(Number(order.avgFillPrice))} on paper.${before}` };
  if (order.status === 'REJECTED') {
    const short = /insufficient margin/i.test(order.rejectReason ?? '');
    return {
      kind: 'refused',
      lessHelps: short,
      text: short ? `Not placed. This order needs ${margin ? `about ${inr(margin)}` : 'more money than you have'}${available != null ? ` and ${inr(available)} is available` : ''}.` : `Not placed. ${sentence(order.rejectReason ?? 'The order was refused.')}`,
    };
  }
  if (order.status === 'CANCELLED' || order.status === 'EXPIRED') return { kind: 'refused', lessHelps: false, text: 'The order is closed and did nothing.' };
  const price = order.price ? ` at ${fmt(Number(order.price))}` : '';
  return { kind: 'waiting', order, text: `Limit order to ${order.side === 'BUY' ? 'buy' : 'sell'} ${order.quantity}${price} is open until the next close of the market, 15:30.${before}` };
}

/** An error of the request in one sentence. Without an answer nobody knows whether the order arrived, and that is said. */
export function failureOf(err: unknown): Answer {
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) return { kind: 'refused', lessHelps: false, text: `Not placed. ${sentence(err.message)}` };
  return { kind: 'unknown', text: 'No answer arrived, so it is not known whether the order was placed. Look in Orders before you send it again.' };
}

function sentence(text: string): string {
  const t = text.trim().replace(/\s+—\s+/g, ', ');
  return /[.!?]$/.test(t) ? t : `${t}.`;
}
