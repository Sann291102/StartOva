import type { FreshnessState } from '@startova/ui';
import { useDhanLiveFeed } from '../hooks/useDhanLiveFeed';
import { displayLabels } from './displayLabel';
import { latestUpdate } from './homeSummary';

/** How new the prices on the page are, for a FreshnessStamp. The time is the feed's. */
export function useFreshness(): { state: FreshnessState; at: Date | null; delayMinutes?: number } {
  const { quotes, stocks, status, display } = useDhanLiveFeed();
  if (status === 'loading' || status === 'unreachable') return { state: 'none', at: null };
  const at = latestUpdate([...(quotes ?? []), ...(stocks ?? [])]);
  if (displayLabels(display).delayed) return { state: 'delayed', at, delayMinutes: display?.delayMinutes };
  return { state: status, at };
}
