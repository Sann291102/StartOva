import { parseOptionSymbol } from '@/lib/oms';

/** The chart of what was traded; an option opens as that contract. */
export function chartHref(symbol: string): string {
  const o = parseOptionSymbol(symbol);
  return `/trade?${new URLSearchParams(o ? { symbol: o.underlying, strike: String(o.strike), type: o.optionType, expiry: o.expiryIso } : { symbol })}`;
}
