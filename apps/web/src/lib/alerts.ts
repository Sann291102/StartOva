import { api } from './api';
import { fmt } from './format';
import type { NotificationItem } from './notifications';

/** Price alerts the person sets, and the words of the page Alerts. */

export type AlertKind = 'ABOVE' | 'BELOW' | 'MOVE' | 'LINE_ABOVE' | 'LINE_BELOW';
export interface PriceAlert {
  id: string;
  symbol: string;
  name: string;
  kind: AlertKind;
  value: number;
  /** Where a line of the person stands now. Null for every other kind. */
  lineNow: number | null;
  state: 'ACTIVE' | 'PAUSED' | 'SENT';
  byEmail: boolean;
  sentAt: string | null;
  sentValue: string | null;
  createdAt: string;
}
export interface AlertInput { symbol: string; kind: AlertKind; value: number; byEmail: boolean; line?: { from: string; step: number; minutes?: number } }

export const fetchAlerts = (): Promise<{ alerts: PriceAlert[]; used: number; limit: number }> => api('/alerts');
export const createAlert = (body: AlertInput): Promise<PriceAlert> => api('/alerts', { method: 'POST', body: JSON.stringify(body) });
export const changeAlert = (id: string, body: Partial<Omit<AlertInput, 'symbol' | 'line'>> & { paused?: boolean }): Promise<PriceAlert> => api(`/alerts/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteAlert = (id: string): Promise<void> => api(`/alerts/${id}`, { method: 'DELETE' });

export const KINDS: ReadonlyArray<{ value: AlertKind; label: string }> = [
  { value: 'ABOVE', label: 'Price goes above' }, { value: 'BELOW', label: 'Price goes below' }, { value: 'MOVE', label: 'Moves more than % in a day' },
];
/** An alert on a line is made on the chart; here its side can be changed, never its price. */
export const LINE_KINDS: ReadonlyArray<{ value: AlertKind; label: string }> = [{ value: 'LINE_ABOVE', label: 'Price goes above my line' }, { value: 'LINE_BELOW', label: 'Price goes below my line' }];
export const isLine = (kind: AlertKind) => LINE_KINDS.some((k) => k.value === kind);
export const ruleText = (a: Pick<PriceAlert, 'kind' | 'value'> & { lineNow?: number | null }) => (isLine(a.kind) ? `Price goes ${a.kind === 'LINE_ABOVE' ? 'above' : 'below'} my line${a.lineNow != null ? `, now ${fmt(a.lineNow)}` : ''}` : a.kind === 'MOVE' ? `Moves ${a.value}% or more in a day` : `Price goes ${a.kind === 'ABOVE' ? 'above' : 'below'} ${fmt(a.value)}`);

/** A typed value with at most two decimals, or null. */
export function readValue(typed: string): number | null {
  const text = typed.replace(/[,\s₹%]/g, '');
  const n = Number(text);
  return /^\d+(\.\d{1,2})?$/.test(text) && n >= 0.01 && n <= 10_000_000 ? n : null;
}

export const setAlertHref = (symbol: string) => `/notifications?${new URLSearchParams({ view: 'alerts', symbol })}`;

type Category = NotificationItem['category'];
export const CATEGORIES: ReadonlyArray<{ value: Category; label: string }> = [
  { value: 'trade', label: 'Trading' }, { value: 'portfolio', label: 'Portfolio' }, { value: 'sentinel', label: 'Intelligence' }, { value: 'research', label: 'Research' },
  { value: 'learning', label: 'Learning' }, { value: 'broker', label: 'Broker' }, { value: 'billing', label: 'Billing' }, { value: 'announcement', label: 'Product' },
];
const meta = (n: Pick<NotificationItem, 'metadata'>) => (n.metadata && typeof n.metadata === 'object' && !Array.isArray(n.metadata) ? (n.metadata as Record<string, unknown>) : {});
/** An alert the person set themselves. It is asked for, so no muted category hides it. */
export const isOwnAlert = (n: Pick<NotificationItem, 'metadata'>) => meta(n).kind === 'price_alert';
export const tagOf = (n: Pick<NotificationItem, 'category' | 'metadata'>) => (isOwnAlert(n) ? 'My alert' : (CATEGORIES.find((c) => c.value === n.category)?.label ?? 'Message'));
/** Where a message leads: a page of StartOva, never another address. */
export function linkOf(n: Pick<NotificationItem, 'metadata'>): string | null {
  const link = meta(n).link;
  return typeof link === 'string' && /^\/(?![/\\])/.test(link) ? link : null;
}

const day = (at: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(at));
const show = (at: string, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString('en-GB', { ...options, timeZone: 'Asia/Kolkata' });
/** "14:12" today, "22 Dec" before. */
export const shortTime = (at: string, now: Date = new Date()) => (day(at) === day(now) ? show(at, { hour: '2-digit', minute: '2-digit' }) : show(at, { day: 'numeric', month: 'short' }));

/** Messages under the day they came, newest first. */
export function byDay<T extends { createdAt: string }>(rows: readonly T[], now: Date = new Date()): Array<{ title: string; rows: T[] }> {
  const today = day(now);
  const yesterday = day(new Date(now.getTime() - 86_400_000));
  const out: Array<{ title: string; rows: T[] }> = [];
  for (const row of rows) {
    const key = day(row.createdAt);
    const title = key === today ? 'Today' : key === yesterday ? 'Yesterday' : 'Earlier';
    const last = out[out.length - 1];
    if (last?.title === title) last.rows.push(row);
    else out.push({ title, rows: [row] });
  }
  return out;
}
