import { AGENT_EXIT_REASON_LABELS, type OrderAttribution, type OrderDto, type OrderStatus, type PositionDto, type ProductType } from '@/lib/oms';

/** The words of the paper account, the same on Trade, Portfolio and a phone. Pure. */

export const PRODUCT: Record<ProductType, string> = { MIS: 'Intraday', CNC: 'Delivery', NRML: 'Normal' };
export const STATUS: Record<OrderStatus, string> = { PENDING: 'Waiting', OPEN: 'Waiting', TRIGGER_PENDING: 'Waiting for its price', PARTIALLY_FILLED: 'Partly filled', FILLED: 'Filled', CANCELLED: 'Cancelled', REJECTED: 'Rejected', EXPIRED: 'Expired' };
export const TYPE: Record<OrderDto['type'], string> = { MARKET: 'Market', LIMIT: 'Limit', SL: 'Stop, limit', SL_M: 'Stop' };
/** Orders that can still fill. */
export const WAITING: readonly OrderStatus[] = ['PENDING', 'OPEN', 'TRIGGER_PENDING', 'PARTIALLY_FILLED'];
export const isWaiting = (o: Pick<OrderDto, 'status'>) => WAITING.includes(o.status);

export const sideOf = (quantity: number) => (quantity > 0 ? 'Long' : 'Short');
export const nameOf = (o: { instrument?: { displayName: string }; instrumentId: string }) => o.instrument?.displayName ?? o.instrumentId;

export type Who = 'You' | 'Agent' | 'Square-off' | 'Expiry';
/** Who did it, and in one line what is known about that. An agent's mark comes before StartOva's own, as on the server. */
export function whoOf(o: OrderAttribution): { who: Who; note: string | null } {
  if (o.source === 'AGENT') {
    const did = o.role === 'EXIT' ? `closed it${o.exitReason ? `: ${AGENT_EXIT_REASON_LABELS[o.exitReason] ?? o.exitReason}` : ''}` : o.role === 'ENTRY' ? 'opened it' : null;
    return { who: 'Agent', note: [o.agentName ?? o.agent ?? o.placedByAgent, did].filter(Boolean).join(', ') || null };
  }
  if (o.closedBySystem === 'EXPIRY') return { who: 'Expiry', note: 'The contract ended and was settled' };
  if (o.closedBySystem) return { who: 'Square-off', note: 'Closed by StartOva at the end of the trading day' };
  return { who: 'You', note: null };
}
/** Who opened a position: the agent that manages it, or the person. */
export function openerOf(p: Pick<PositionDto, 'agent' | 'quantity'>): { who: Who; note: string | null } {
  const a = p.agent;
  if (!a) return { who: 'You', note: null };
  const held = Math.abs(p.quantity);
  return { who: 'Agent', note: `${a.name}, ${a.status.toLowerCase()}${a.quantity < held ? `, ${a.quantity} of ${held}` : ''}` };
}

/** What an order shows as its price: what it filled at, or what it waits for. */
export function priceOf(o: OrderDto): number | null {
  const n = Number(o.avgFillPrice ?? (o.type === 'SL_M' || o.type === 'SL' ? o.triggerPrice : o.price));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const parts = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString('en-GB', { ...options, timeZone: 'Asia/Kolkata' });
export const clock = (iso: string) => parts(iso, { hour: '2-digit', minute: '2-digit' });
export const clockSeconds = (iso: string) => parts(iso, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const dayKey = (at: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(at));
/** "24 Dec, 14:12"; only the time for today; with the year when it is another one. */
export function moment(iso: string, now: Date = new Date()): string {
  const [day, today] = [dayKey(iso), dayKey(now)];
  if (day === today) return clock(iso);
  return `${shortDay(day, day.slice(0, 4) !== today.slice(0, 4))}, ${clock(iso)}`;
}
/** "24 Dec" of a day key. */
export function shortDay(key: string, year = false): string {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}
