import type { LiveQuoteRead } from '../sim/market-price.service';

/** When a price alert is met, and what it says. Pure. It says what happened and never what to do about it. */

export const ALERT_KINDS = ['ABOVE', 'BELOW', 'MOVE'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

type Quote = Pick<LiveQuoteRead, 'ltp' | 'previousClose'>;
const two = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** The move of today in percent, or null without a close the feed can vouch for. */
const moveOf = (q: Quote) => (q.previousClose && q.previousClose > 0 ? (q.ltp / q.previousClose - 1) * 100 : null);

/** At the value counts as reached, so a price that jumps over it is reached too. */
export function isMet(kind: AlertKind, value: number, q: Quote): boolean {
  if (!(q.ltp > 0)) return false;
  if (kind === 'ABOVE') return q.ltp >= value;
  if (kind === 'BELOW') return q.ltp <= value;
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
  kind === 'MOVE' ? `${symbol} moved ${plain(value)}% or more today` : `${symbol} reached ${plain(value)} from ${kind === 'ABOVE' ? 'below' : 'above'}`;

export const alertText = (kind: AlertKind, now: string, setAt: Date) =>
  `${kind === 'MOVE' ? 'Its move of the day was' : 'The price was'} ${now}. Your alert, set ${setAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}.`;
