import type { ChartPriceLine } from '@/lib/charts/types';
import { fmt, inr } from '@/lib/format';
import { parseOptionSymbol, type OrderDto, type PositionDto, type TradeDto } from '@/lib/oms';
import { MARGIN_RATES } from '@/lib/orders/ticket';
import { clockSeconds, isWaiting, sideOf, whoOf } from './words';

/**
 * What one open position shows: the person's own stop and exit, its lines on the
 * chart, what happened to it and what an action does to the margin. Pure. Every
 * price here is one that was paid or one the person typed; none is worked out.
 */

export const signed = (n: number, digits: 0 | 2 = 0) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${inr(n, digits)}`;
export const resultAt = (p: Pick<PositionDto, 'avgPrice' | 'quantity'>, price: number) => (price - p.avgPrice) * p.quantity;

const sameBook = (p: PositionDto, o: Pick<OrderDto, 'instrumentId' | 'productType'>) => o.instrumentId === p.instrumentId && o.productType === p.productType;
/** It waits, it is the person's, and it only closes this position: such an order holds back no money. */
const closes = (p: PositionDto, o: OrderDto) => sameBook(p, o) && isWaiting(o) && o.source === 'MANUAL' && o.side === (p.quantity > 0 ? 'SELL' : 'BUY') && Number(o.marginBlocked ?? 0) === 0;

export type ExitKind = 'stop' | 'exit';
export interface OwnExits {
  stop: OrderDto | null;
  exit: OrderDto | null;
  /** More orders that close it, placed elsewhere. They are left alone and named. */
  more: number;
}
/** The newest waiting stop and the newest waiting limit order that close this position. */
export function ownExits(p: PositionDto, orders: readonly OrderDto[] | undefined): OwnExits {
  const all = (orders ?? []).filter((o) => closes(p, o)).sort((a, b) => b.placedAt.localeCompare(a.placedAt));
  const stop = all.find((o) => o.type === 'SL_M') ?? null;
  const exit = all.find((o) => o.type === 'LIMIT') ?? null;
  return { stop, exit, more: all.length - (stop ? 1 : 0) - (exit ? 1 : 0) };
}
const waitsFor = (o: OrderDto) => Number(o.type === 'LIMIT' ? o.price : o.triggerPrice);
export const levelOf = (o: OrderDto | null) => (o ? waitsFor(o) : null);

/** A typed level. Empty takes it away; a level on the wrong side of the price would close the position at once. */
export function readLevel(kind: ExitKind, typed: string, p: PositionDto): { level: number | null; wrong: string | null } {
  const text = typed.replace(/[,\s₹]/g, '');
  if (text === '') return { level: null, wrong: null };
  const level = Number(text);
  if (!/^\d+(\.\d{1,2})?$/.test(text) || !(level > 0)) return { level: null, wrong: 'Type a price, or leave it empty.' };
  // Without a live price nothing says on which side of it the level lies.
  if (p.priceStatus === 'stale') return { level: null, wrong: 'There is no live price now, so this cannot be checked. Try again in a moment.' };
  const below = (kind === 'stop') === p.quantity > 0;
  if (below ? level >= p.currentPrice : level <= p.currentPrice) return { level: null, wrong: `It must be ${below ? 'below' : 'above'} the price, ${fmt(p.currentPrice)}. Otherwise it closes at once.` };
  return { level, wrong: null };
}
export function levelNote(p: PositionDto, level: number): string {
  const result = resultAt(p, level);
  return `You typed this. It would ${result < 0 ? 'lose' : 'make'} ${inr(result)}.`;
}

export type ExitChange = { do: 'place'; kind: ExitKind; level: number } | { do: 'change'; kind: ExitKind; id: string; level: number } | { do: 'cancel'; kind: ExitKind; id: string };
/** What has to be sent so that the waiting orders are what was typed, for all that is held. */
export function exitChanges(p: PositionDto, now: OwnExits, want: Record<ExitKind, number | null>): ExitChange[] {
  const held = Math.abs(p.quantity);
  return (['stop', 'exit'] as const).flatMap((kind): ExitChange[] => {
    const [order, level] = [now[kind], want[kind]];
    if (!order) return level === null ? [] : [{ do: 'place', kind, level }];
    if (level === null) return [{ do: 'cancel', kind, id: order.id }];
    return waitsFor(order) === level && order.quantity === held ? [] : [{ do: 'change', kind, id: order.id, level }];
  });
}

/** The person's own lines of what the chart shows. */
export function linesOf(open: readonly PositionDto[], orders: readonly OrderDto[] | undefined, symbol: string | null): ChartPriceLine[] {
  if (!symbol) return [];
  const drawn = new Set<string>();
  const lines: ChartPriceLine[] = [];
  for (const p of open.filter((x) => x.symbol === symbol)) {
    const held = Math.abs(p.quantity);
    lines.push({ price: p.avgPrice, title: `${p.agent ? 'Entry' : 'Your entry'}, ${held} ${sideOf(p.quantity).toLowerCase()}, ${p.priceStatus === 'stale' ? 'no live price' : signed(p.unrealizedPnl)}`, colorToken: '--accent' });
    const own = ownExits(p, orders);
    for (const kind of ['stop', 'exit'] as const) {
      const order = own[kind];
      if (!order || !(waitsFor(order) > 0)) continue;
      drawn.add(order.id);
      // It closes what it was placed for, and never more than is held.
      const result = (resultAt(p, waitsFor(order)) * Math.min(order.quantity, held)) / held;
      lines.push({ price: waitsFor(order), title: `Your own ${kind}, ${signed(result)}`, colorToken: kind === 'stop' ? '--down-text' : '--up-text', dashed: true });
    }
  }
  for (const o of orders ?? []) {
    if (drawn.has(o.id) || !isWaiting(o) || o.instrument?.symbol !== symbol || o.source !== 'MANUAL' || !(waitsFor(o) > 0)) continue;
    lines.push({ price: waitsFor(o), title: `Waiting to ${o.side === 'BUY' ? 'buy' : 'sell'} ${o.quantity - o.filledQuantity}`, colorToken: '--muted', dashed: true });
  }
  return lines;
}

export interface Story {
  events: Array<{ id: string; at: string; text: string }>;
  /** When the first fill of this position came, and whose it was. Null when it is older than the list. */
  opened: { at: string; who: string } | null;
  /** Charges of the fills that made this position. Null when some of them are not in the list. */
  charges: number | null;
}
/** The fills that made the position as it is, oldest first, read back from now to the moment nothing was held. */
export function storyOf(p: PositionDto, orders: readonly OrderDto[] | undefined, trades: readonly TradeDto[] | undefined): Story {
  const own = new Set((orders ?? []).filter((o) => sameBook(p, o)).map((o) => o.id));
  const fills = (trades ?? []).filter((t) => own.has(t.orderId)).sort((a, b) => b.executedAt.localeCompare(a.executedAt));
  let held = p.quantity;
  const begun = () => held === 0 || Math.sign(held) !== Math.sign(p.quantity);
  const mine: TradeDto[] = [];
  for (const t of fills) {
    if (begun()) break;
    mine.push(t);
    held -= (t.side === 'BUY' ? 1 : -1) * t.quantity;
  }
  mine.reverse();
  const first = begun() ? mine[0] : undefined;
  return {
    opened: first ? { at: first.executedAt, who: whoOf(first).who } : null,
    charges: first ? mine.reduce((a, t) => a + Number(t.charges), 0) : null,
    events: mine.slice(-5).map((t) => ({ id: t.id, at: clockSeconds(t.executedAt), text: `${whoOf(t).who} ${t.side === 'BUY' ? 'bought' : 'sold'} ${t.quantity} at ${fmt(Number(t.fillPrice))}` })),
  };
}

/** About how much money the position holds back after an action. The server decides; for a change of product it is asked. */
export function marginAfter(p: PositionDto, action: 'close' | 'add' | 'reverse', quantity: number): number {
  const held = Math.abs(p.quantity);
  if (action === 'close') return (p.marginUsed * Math.max(0, held - quantity)) / held;
  const option = parseOptionSymbol(p.symbol);
  const shortAfter = action === 'add' ? p.quantity < 0 : p.quantity > 0;
  const count = action === 'add' ? quantity : held;
  // One unit now: a sold option by what lies under it, a bought one by its price, anything else as this position was taken.
  const one = option ? (shortAfter ? option.strike * MARGIN_RATES.shortOption : p.currentPrice) : p.avgPrice > 0 ? (p.marginUsed / held) * (p.currentPrice / p.avgPrice) : 0;
  return one * count + (action === 'add' ? p.marginUsed : 0);
}

/** What "close part" starts with: half, in whole lots. Null when there is only one lot. */
export function partOf(p: Pick<PositionDto, 'quantity' | 'lotSize'>): number | null {
  const lots = Math.floor(Math.abs(p.quantity) / p.lotSize);
  return lots < 2 ? null : Math.floor(lots / 2) * p.lotSize;
}
/** What is wrong with a typed number of units, or null. */
export function wrongCount(typed: string, lot: number, most?: number): string | null {
  const n = Number(typed);
  if (!/^\d+$/.test(typed.trim()) || n < 1) return 'Type a whole number.';
  if (most !== undefined && n > most) return `You hold ${most}.`;
  if (n % lot !== 0) return `It must be a multiple of ${lot}.`;
  return null;
}
