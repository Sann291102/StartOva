'use client';

import { Panel, SelectInput, UiLink } from '@startova/ui';
import { useState } from 'react';
import { QuoteLines } from '@/components/markets/QuoteLines';
import { tradeHref } from '@/components/markets/StockName';
import { fmt } from '@/lib/format';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { contractHref, contractName } from '@/lib/markets/contracts';
import { known } from '@/lib/markets/stocks';
import { useWatchlists } from '@/lib/query/useWatchlists';
import type { DockPanelContentProps } from './types';

/** The person's lists beside the chart: the same as on Home and in Markets. A name opens its chart. */
export function WatchlistPanel({ className, actions, collapsed }: DockPanelContentProps) {
  const { data, isError } = useWatchlists();
  const { quotes, stocks, etfs, commodities } = useDhanLiveFeed();
  const [id, setId] = useState('');
  const list = data?.lists.find((l) => l.id === id) ?? data?.lists[0];
  const price = new Map([...(quotes ?? []), ...(stocks ?? []), ...(etfs ?? []), ...(commodities ?? [])].map((q) => [q.symbol, q]));
  return (
    <Panel title="Watchlist" className={className} actions={actions} collapsed={collapsed}>
      {data && data.lists.length > 1 && <SelectInput aria-label="Which list" value={list?.id} onChange={(e) => setId(e.target.value)}>{data.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</SelectInput>}
      {isError && <p className="text-[13px] text-muted">Your list cannot be loaded right now.</p>}
      {list && list.items.length === 0 && <p className="py-2 text-[13px] text-muted">Empty. Add a stock and it appears here.</p>}
      {list && (
        <QuoteLines key={list.id} label={list.name} rows={list.items.map((i) => {
          const q = i.contract ? undefined : price.get(i.symbol);
          return { key: i.id, name: i.contract ? contractName(i.symbol, i.contract) : i.symbol, under: i.contract ? 'Option' : i.name, price: known(q?.ltp) ? fmt(q.ltp) : i.contract ? 'On its chart' : 'No price', changePct: q?.changePct ?? null, href: i.contract ? contractHref(i.symbol, i.contract) : tradeHref(i.symbol) };
        })} />
      )}
      <UiLink href="/markets/watchlists" className="mt-2 inline-block text-[12px] text-accent hover:underline">Manage lists</UiLink>
    </Panel>
  );
}
