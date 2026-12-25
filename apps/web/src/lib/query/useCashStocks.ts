'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchCashQuotes, type DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { qk } from './keys';

const NONE: DhanLiveQuote[] = [];

/**
 * Every NSE share outside F&O. About 2,400, so they are asked for only by a
 * page that draws them, every ten seconds while the exchange is open and not
 * at all while the tab is hidden. The F&O stocks keep coming on the stream.
 */
export function useCashStocks(enabled: boolean) {
  const { data, isPending, isError } = useQuery({
    queryKey: qk.markets.cash(),
    queryFn: fetchCashQuotes,
    enabled,
    staleTime: 5_000,
    refetchInterval: (q) => (q.state.data?.marketOpen === false ? 60_000 : 10_000),
    retry: 1,
  });
  return { cash: enabled && !isError ? (data?.stocks ?? NONE) : NONE, loading: enabled && isPending, failed: enabled && isError };
}
