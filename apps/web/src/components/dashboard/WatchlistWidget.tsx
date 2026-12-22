'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Card, Sparkline, cn } from '@startova/ui';
import { DEFAULT_WATCHLIST } from '@/lib/reference/instruments';
import { fetchResearchPreferences } from '@/lib/research/storage';
import { useSignedIn } from '@/lib/query/usePortfolio';

/** Reference shows 5 rows; DEFAULT_WATCHLIST carries 2 more (kept for other
 *  consumers, e.g. the terminal panel) — sliced here to match density and to
 *  keep this card's height in line with the Market Overview chart beside it
 *  (see MarketWorkspace.tsx's balanced two-column row). */
const DASHBOARD_ROWS = 5;
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { fmtPrice, pctOrDash } from '@/lib/format';
import { directionClass, directionOf } from '@/lib/markets/quoteDisplay';
import { PlusIcon } from '@/components/shell/icons';

/**
 * WatchlistWidget — the sidebar watchlist from the canonical terminal, as a
 * dashboard card: symbol + name + sparkline + LTP + change. Independent widget.
 * (The full sidebar-docked watchlist returns as a terminal panel in Step 6.)
 *
 * A signed-in user's saved list comes from their research preferences;
 * otherwise the starter names in DEFAULT_WATCHLIST. Prices and moves come only
 * from the live feed, merged by symbol; without it a row shows its name and
 * "—", never an invented price (audit P0, 2026-12-22).
 */
export function WatchlistWidget() {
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
  const entries =
    prefs.data && prefs.data.watchlist.length > 0
      ? prefs.data.watchlist.slice(0, DASHBOARD_ROWS).map((entry) => ({
          symbol: entry.symbol,
          name: entry.name,
          // `?? null`, never `?? 0`. This row already renders "—" for a
          // falsy price, so the zero was invisible here — but it was a real
          // price of nothing being carried in a field the rest of the app
          // reads, and it is exactly the defaulting reflex that put 0.00 on
          // the index cards. Absent is null.
          ltp: liveBySymbol?.get(entry.symbol)?.ltp ?? null,
          changePct: liveBySymbol?.get(entry.symbol)?.changePct ?? null,
          spark: [] as number[],
          href: `/research?symbol=${encodeURIComponent(entry.symbol)}`,
          saved: true,
        }))
      : DEFAULT_WATCHLIST.slice(0, DASHBOARD_ROWS).map((entry) => ({
          symbol: entry.symbol,
          name: entry.name,
          ltp: null as number | null,
          changePct: null as number | null,
          spark: [] as number[],
          href: '/markets',
          saved: false,
        }));

  return (
    <Card
      title="Watchlist"
      subtitle="· My Watchlist"
      actions={
        <button
          type="button"
          disabled
          title="Custom watchlists aren't wired to a backend yet — this list is fixed for now."
          aria-disabled="true"
          className="cursor-not-allowed text-xs font-semibold text-faint"
        >
          Manage
        </button>
      }
    >
      <ul className="divide-y divide-border">
        {entries.map((w) => {
          const liveMatch = liveBySymbol?.get(w.symbol);
          // A live row is the whole answer, its nulls included: a price the
          // feed does not know stays "—", never a value from somewhere else.
          const ltp = liveMatch ? liveMatch.ltp : w.ltp;
          const changePct = liveMatch ? liveMatch.changePct : w.changePct;
          const direction = directionOf(changePct);
          return (
            <li key={w.symbol}>
              <Link href={w.href} className="flex items-center gap-3 rounded py-1.5 transition-colors duration-micro hover:bg-hover">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-text">{w.symbol}</div>
                  <div className="truncate text-[11px] text-faint">{w.name}</div>
                </div>
                {w.spark.length > 0 ? (
                  <Sparkline data={w.spark} width={56} height={20} aria-label={`${w.symbol} trend`} />
                ) : w.saved ? (
                  <div className="w-14 text-center text-[10px] text-faint">Research</div>
                ) : null}
                <div className="w-20 text-right">
                  <div className="font-mono text-sm tabular-nums text-text">{fmtPrice(ltp)}</div>
                  <div className={cn('font-mono text-[11px] tabular-nums', directionClass(direction))}>
                    {ltp == null && w.saved ? 'saved' : pctOrDash(changePct)}
                  </div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        disabled
        title="Adding symbols needs a watchlist-CRUD endpoint that doesn't exist yet — integration point, not wired."
        aria-disabled="true"
        className="mt-2 flex w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-lg border border-dashed border-border2 py-2 text-xs font-semibold text-faint"
      >
        <PlusIcon className="h-3.5 w-3.5" />
        Add Symbol
      </button>
    </Card>
  );
}
