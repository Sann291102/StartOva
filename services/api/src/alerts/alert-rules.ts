import type { LiveQuoteRead } from '../sim/market-price.service';
import { candlesSince } from './line-time';

/** When a price alert is met, and what it says. Pure. It says what happened and never what to do about it. */

export const ALERT_KINDS = ['ABOVE', 'BELOW', 'MOVE', 'LINE_ABOVE', 'LINE_BELOW'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
/** A line the person drew: `value` is its price at the candle `lineFrom`, `lineStep` what it moves with every candle. */
export interface AlertRule { kind: AlertKind; value: number; lineFrom: Date | null; lineStep: number | null; lineMinutes: number | null }

export const isLine = (kind: AlertKind) => kind === 'LINE_ABOVE' || kind === 'LINE_BELOW';
/** The value to compare with now: a line goes on to the right, everything else stays where it is. */
export const levelNow = (r: AlertRule, now: Date = new Date()): number =>
  isLine(r.kind) && r.lineFrom && r.lineStep !== null ? Math.round((r.value + r.lineStep * candlesSince(r.lineFrom, now, r.lineMinutes)) * 100) / 100 : r.value;

type Quote = Pick<LiveQuoteRead, 'ltp' | 'previousClose'>;
const two = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** The move of today in percent, or null without a close the feed can vouch for. */
const moveOf = (q: Quote) => (q.previousClose && q.previousClose > 0 ? (q.ltp / q.previousClose - 1) * 100 : null);

/** At the value counts as reached, so a price that jumps over it is reached too. */
export function isMet(kind: AlertKind, value: number, q: Quote): boolean {
  if (!(q.ltp > 0) || !(value > 0)) return false;
  if (kind === 'ABOVE' || kind === 'LINE_ABOVE') return q.ltp >= value;
  if (kind === 'BELOW' || kind === 'LINE_BELOW') return q.ltp <= value;
  const move = moveOf(q);
  return move !== null && Math.abs(move) >= value;
}

/** The figure an alert is about, as text. Null when it is not known. */
export function valueOf(kind: AlertKind, q: Quote): string | null {
  if (kind !== 'MOVE') return two(q.ltp);
  const move = moveOf(q);
  return move === null ? null : `${move > 0 ? '+' : move < 0 ? '−' : ''}${two(Math.abs(move))}%`;
}

export const alertTitle = (symbol: string, kind: AlertKind, value: number) =>
  isLine(kind) ? `${symbol} reached your line from ${kind === 'LINE_ABOVE' ? 'below' : 'above'}` :
  kind === 'MOVE' ? `${symbol} moved ${plain(value)}% or more today` : `${symbol} reached ${plain(value)} from ${kind === 'ABOVE' ? 'below' : 'above'}`;

export const alertText = (kind: AlertKind, now: string, setAt: Date, line?: number) =>
  `${kind === 'MOVE' ? 'Its move of the day was' : 'The price was'} ${now}${isLine(kind) && line !== undefined ? `, your line stood at ${two(line)}` : ''}. Your alert, set ${setAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}.`;
