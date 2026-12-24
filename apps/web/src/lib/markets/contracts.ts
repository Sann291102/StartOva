/**
 * An option contract on a watchlist is "24000 CE 2026-12-30". Lists copied from a
 * browser know only the day as it was shown ("30 Dec"), so they open the stock.
 */
export interface Contract { strike: string; type: 'CE' | 'PE'; expiry: string }

export const contractText = (c: { strike: number; optionType: 'CE' | 'PE'; expiry: string }) => `${c.strike} ${c.optionType} ${c.expiry.replace(/[^A-Za-z0-9 .-]/g, '').trim().slice(0, 20)}`;

export function readContract(text: string): Contract | null {
  const [, strike, type, expiry] = /^(\d+(?:\.\d+)?) (CE|PE) (.+)$/.exec(text) ?? [];
  return strike ? { strike, type: type as 'CE' | 'PE', expiry: expiry! } : null;
}
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function contractName(symbol: string, text: string): string {
  const c = readContract(text);
  if (!c) return `${symbol} ${text}`;
  const day = ISO.test(c.expiry) ? new Date(`${c.expiry}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : c.expiry;
  return `${symbol} ${Number(c.strike).toLocaleString('en-IN')} ${c.type === 'CE' ? 'Call' : 'Put'}, ${day}`;
}

export function contractHref(symbol: string, text: string): string {
  const c = readContract(text);
  const query = new URLSearchParams({ symbol });
  if (c && ISO.test(c.expiry)) for (const [k, v] of [['strike', c.strike], ['type', c.type], ['expiry', c.expiry]]) query.set(k!, v!);
  return `/trade?${query}`;
}
