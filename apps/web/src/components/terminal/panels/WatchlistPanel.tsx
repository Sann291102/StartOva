'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Panel, cn } from '@startova/ui';
import { DEFAULT_WATCHLIST } from '@/lib/reference/instruments';
import { fmtPrice, pctOrDash } from '@/lib/format';
import { fetchResearchPreferences } from '@/lib/research/storage';
import { useSignedIn } from '@/lib/query/usePortfolio';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { directionClass, directionOf } from '@/lib/markets/quoteDisplay';
import type { DockPanelContentProps } from './types';

/**
 * Watchlist slot — the canonical left-rail watchlist as a terminal panel.
 *
 * The list is the signed-in user's saved watchlist, or the starter names in
 * DEFAULT_WATCHLIST. Prices and moves come only from the live feed, merged by
 * symbol, exactly as on Home's Watchlist card; without a live price a row shows
 * its name and "—". It used to show a fixed list of invented prices (audit P0,
 * 2026-12-22).
 */
export function WatchlistPanel({ className, actions, collapsed }: DockPanelContentProps) {
  const signedIn = useSignedIn();
  const prefs = useQuery({
    queryKey: ['research', 'prefs'],
    queryFn: fetchResearchPreferences,
    enabled: signedIn,
    staleTime: 60_000,
    retry: 1,
  });
  const { quotes, stocks, status } = useDhanLiveFeed();
  const live = status === 'live' || status === 'closed';
  const liveBySymbol = live ? new Map([...(quotes ?? []), ...(stocks ?? [])].map((q) => [q.symbol, q])) : null;

  const saved = !!prefs.data && prefs.data.watchlist.length > 0;
  const entries = saved
    ? prefs.data!.watchlist.map((entry) => ({
        symbol: entry.symbol,
        name: entry.name,
        href: `/research?symbol=${encodeURIComponent(entry.symbol)}`,
      }))
    : DEFAULT_WATCHLIST.map((entry) => ({ ...entry, href: '/markets' }));

  return (
    <Panel title="Watchlist" className={className} actions={actions} collapsed={collapsed}>
      <ul className="-mx-1 divide-y divide-border">
        {entries.map((w) => {
          const liveMatch = liveBySymbol?.get(w.symbol);
          const ltp = liveMatch?.ltp ?? null;
          const changePct = liveMatch ? liveMatch.changePct : null;
          return (
            <li key={w.symbol}>
              <Link href={w.href} className="flex items-center gap-2 px-1 py-1.5 transition-colors hover:bg-hover">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-text">{w.symbol}</div>
                  <div className="truncate text-[10px] text-faint">{w.name}</div>
                </div>
                {saved && <div className="w-11 text-center text-[9px] text-faint">Research</div>}
                <div className="w-16 text-right">
                  <div className="font-mono text-[12px] tabular-nums text-text">{fmtPrice(ltp)}</div>
                  <div className={cn('font-mono text-[10px] tabular-nums', directionClass(directionOf(changePct)))}>
                    {ltp == null && saved ? 'saved' : pctOrDash(changePct)}
                  </div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
