import type { FreshnessState } from '@startova/ui';
import type { DhanLiveQuote } from '../dhanLiveFeed';
import { usePrices } from '../hooks/usePrices';
import { displayLabels } from './displayLabel';
import { latestUpdate } from './homeSummary';

export interface Freshness { state: FreshnessState; at: Date | null; delayMinutes?: number }

/** How new the prices of the feed are, for a FreshnessStamp. The time is the feed's. */
export function useFreshness(): Freshness {
  const { quotes, stocks, status, display } = usePrices();
  if (status === 'loading' || status === 'unreachable') return { state: 'none', at: null };
  const at = latestUpdate([...(quotes ?? []), ...(stocks ?? [])]);
  if (displayLabels(display).delayed) return { state: 'delayed', at, delayMinutes: display?.delayMinutes };
  return { state: status, at };
}

/** The same for one price: one carried over from an earlier session is not live, though the market is. */
export function freshnessOf(feed: Freshness, quote: Pick<DhanLiveQuote, 'ltp' | 'priceSource' | 'updatedAt'> | undefined): Freshness {
  if (feed.state === 'none' || quote?.ltp == null) return { state: 'none', at: null };
  const at = quote.updatedAt ? new Date(quote.updatedAt) : null;
  if (feed.state === 'delayed') return { ...feed, at };
  const carried = quote.priceSource === 'previous-close' || quote.priceSource === 'last-session-bar';
  return !carried || feed.state === 'closed' ? { state: feed.state, at } : { state: 'late', at };
}
