'use client';

import { useChangeWatchlists, useWatchlists } from '@/lib/query/useWatchlists';

/** Puts a stock on the person's first list, or takes it off. */
export function AddToWatchlist({ symbol, name, className = 'text-accent hover:underline focus-visible:rounded-tag focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-55' }: { symbol: string; name?: string; className?: string }) {
  const { data } = useWatchlists();
  const change = useChangeWatchlists();
  const list = data?.lists[0];
  const there = list?.items.find((i) => i.symbol === symbol && !i.contract);
  if (!list) return null;
  return (
    <>
      <button type="button" className={className} disabled={change.isPending} onClick={() => change.mutate(there ? { do: 'remove', id: list.id, itemIds: [there.id] } : { do: 'add', id: list.id, items: [{ symbol, name }] })}>
        {there ? 'Remove from watchlist' : 'Add to watchlist'}
      </button>
      {change.isError && <span role="alert" className="text-[12px] text-down-text">{change.error.message}</span>}
    </>
  );
}
