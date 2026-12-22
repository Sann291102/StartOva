'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Section, Sparkline, cn } from '@startova/ui';
import { DEFAULT_WATCHLIST } from '@/lib/reference/instruments';
import { fetchResearchPreferences } from '@/lib/research/storage';
import { useSignedIn } from '@/lib/query/usePortfolio';

/** Rows shown beside the chart: enough to fill its height without scrolling.
 *  DEFAULT_WATCHLIST carries seven starter names. */
const DASHBOARD_ROWS = 7;
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { fmtPrice, pctOrDash } from '@/lib/format';
import { directionClass, directionOf } from '@/lib/markets/quoteDisplay';

/**
 * WatchlistWidget: the watchlist as a flowing list beside Home's chart
 * (symbol + name + LTP + change). Edited on Research, via the watchlist
 * button on each symbol; "Manage" goes there.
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

  const saved = !!prefs.data && prefs.data.watchlist.length > 0;

  return (
    <Section
      title="Watchlist"
      divider={false}
      meta={saved ? 'Your saved list' : 'Starter list'}
      actions={
        // The list is edited on Research: every symbol there has a watchlist
        // button (components/research/WatchlistButton.tsx) that saves to the
        // same preferences this reads.
        <Link href="/research" className="text-xs font-semibold text-accent hover:underline">
          Manage
        </Link>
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
              <Link href={w.href} className="-mx-2 flex items-center gap-3 rounded px-2 py-1.5 transition-colors duration-micro hover:bg-hover">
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
      <p className="mt-2 text-[11px] text-faint">
        {saved ? 'Add or remove symbols' : 'Save your own symbols'} from{' '}
        <Link href="/research" className="text-accent hover:underline">
          Research
        </Link>{' '}
        with the watchlist button.
      </p>
    </Section>
  );
}
