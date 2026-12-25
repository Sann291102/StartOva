import { SymbolPeek } from '@startova/ui';
import { AddToWatchlist } from './AddToWatchlist';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { freshnessOf, type Freshness } from '@/lib/markets/useFreshness';

export const tradeHref = (symbol: string) => `/trade?symbol=${encodeURIComponent(symbol)}`;
export const researchHref = (symbol: string) => `/research?symbol=${encodeURIComponent(symbol)}`;

/** A stock's name with its preview. Everything in it is already on the page. */
export function StockName({ symbol, quote, sector, fresh, research = true }: { symbol: string; quote?: DhanLiveQuote; sector?: string | null; fresh: Freshness; research?: boolean }) {
  const own = freshnessOf(fresh, quote);
  const links = [...(quote?.cash ? [] : [{ href: tradeHref(symbol), label: 'Trade' }]), ...(research ? [{ href: researchHref(symbol), label: 'Research' }] : [])];
  return (
    <SymbolPeek
      stock={{ symbol, name: quote?.displayName, sector, price: quote?.ltp ?? null, changePct: quote?.changePct ?? null, dayLow: quote?.low, dayHigh: quote?.high, freshness: own.state, at: own.at }}
      links={links}
      action={research && !quote?.cash && <AddToWatchlist symbol={symbol} name={quote?.displayName} />}
    />
  );
}
