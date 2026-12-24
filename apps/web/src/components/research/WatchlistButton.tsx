import { buttonClasses } from '@startova/ui';
import { AddToWatchlist } from '../markets/AddToWatchlist';

/** The person's first list, the same that Home, Trade and Markets show. */
export function WatchlistButton({ symbol, name }: { symbol: string; name: string; exchange?: string }) {
  return <AddToWatchlist symbol={symbol} name={name} className={buttonClasses({ variant: 'outline' })} />;
}
