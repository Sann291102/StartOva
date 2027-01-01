'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchDhanCandles } from '@/lib/dhanLiveFeed';
import { usePaths } from '@/lib/learning-v2/api';
import type { LessonStatus } from '@/lib/learning-v2/types';
import { fetchTradeHistory } from '@/lib/oms';
import { qk } from '@/lib/query/keys';
import { usePortfolioSummary, usePositions } from '@/lib/query/usePortfolio';
import { useWatchlists } from '@/lib/query/useWatchlists';
import { useSessionStore } from '@/lib/store/sessionStore';

/** The four indices of Home, in the order of the board. */
export const HOME_INDICES = [
  { symbol: 'NIFTY', name: 'NIFTY 50' },
  { symbol: 'BANKNIFTY', name: 'Bank Nifty' },
  { symbol: 'SENSEX', name: 'Sensex' },
  { symbol: 'FINNIFTY', name: 'Fin Nifty' },
] as const;
/** The same span as the daily chart below, so the server asks its source once for both. */
export const DAILY_SPAN = 120;

export function useDailyCandles(symbol: string) {
  return useQuery({
    queryKey: qk.markets.dailyCandles(symbol),
    queryFn: () => fetchDhanCandles(symbol, '1d', DAILY_SPAN),
    staleTime: 10 * 60_000,
    retry: 1,
    // After a refusal the card asks again and fills by itself. Otherwise now and then: a page stays open past the close.
    refetchInterval: (query) => (query.state.status === 'error' ? 15_000 : 10 * 60_000),
  });
}

export const useSignedInNow = () => useSessionStore((s) => s.status === 'authenticated');

/** Read, or a quiz begun. */
export const begun = (s: LessonStatus | undefined) => !!s && (s.read || s.attempts > 0);

export const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/**
 * True for a person who has done nothing yet: no closed trade ever, no position,
 * an empty list and no lesson begun. Null until every answer is there, so the page
 * never shows a beginner's welcome and then takes it away.
 */
export function useFirstDay(): boolean | null {
  const signedIn = useSignedInNow();
  const history = useQuery({ queryKey: qk.tradeHistory.list({ pageSize: 1 }), queryFn: () => fetchTradeHistory({ pageSize: 1 }), enabled: signedIn });
  const positions = usePositions(signedIn);
  const lists = useWatchlists();
  const paths = usePaths();
  const summary = usePortfolioSummary(signedIn);
  const all = [history, positions, lists, paths, summary];
  // One part that cannot answer makes it an ordinary Home: that one always works.
  if (all.some((q) => q.isError && !q.data)) return false;
  if (!history.data || !positions.data || !lists.data || !paths.data || !summary.data) return null;
  const began = paths.data.tracks.some((t) => t.lessons.some((l) => begun(l.status)));
  return history.data.total === 0 && positions.data.length === 0 && summary.data.lifetimeCharges === 0 && !began && lists.data.lists.every((l) => l.items.length === 0);
}
