'use client';

import { contractText } from '@/lib/markets/contracts';
import { useChangeWatchlists, useWatchlists } from './useWatchlists';

type Leg = { underlying: string; strike: number; optionType: 'CE' | 'PE'; expiry: string };

/** Option contracts on the person's lists, for the option chain. A new one goes to the first list. */
export function useFollowedContracts() {
  const lists = useWatchlists().data?.lists ?? [];
  const change = useChangeWatchlists();
  const find = (leg: Leg) => {
    const contract = contractText(leg);
    for (const list of lists) {
      const item = list.items.find((i) => i.symbol === leg.underlying && i.contract === contract);
      if (item) return { list, item };
    }
    return null;
  };
  return {
    count: lists.reduce((n, l) => n + l.items.filter((i) => i.contract).length, 0),
    has: (leg: Leg) => find(leg) !== null,
    toggle: (leg: Leg) => {
      const there = find(leg);
      if (there) change.mutate({ do: 'remove', id: there.list.id, itemIds: [there.item.id] });
      else if (lists[0]) change.mutate({ do: 'add', id: lists[0].id, items: [{ symbol: leg.underlying, contract: contractText(leg) }] });
    },
    problem: change.isError ? change.error.message : null,
  };
}
