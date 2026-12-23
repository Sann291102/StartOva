'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Section, cn } from '@startova/ui';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { directionClass, directionOf } from '@/lib/markets/quoteDisplay';
import { rankMovers } from '@/lib/markets/homeSummary';
import { fmtPrice, pctOrDash } from '@/lib/format';

const TABS = [
  { key: 'gainers', label: 'Gainers' },
  { key: 'losers', label: 'Losers' },
  { key: 'active', label: 'Most traded' },
] as const;

type Tab = (typeof TABS)[number]['key'];

const EMPTY: Record<Tab, string> = {
  gainers: 'No stock in the tracked universe is up today.',
  losers: 'No stock in the tracked universe is down today.',
  active: 'No traded volume reported yet today.',
};

/**
 * MarketMovers: today's biggest gainers, losers and most-traded stocks, as a
 * flowing list (Home redesign: lists flow, no card).
 *
 * Real movers change every session, so the list ranks the live F&O stock
 * universe by its actual move or traded volume. A stock whose move (or
 * volume) is unknown is left out, never ranked as flat. Without live data
 * there is nothing to rank, and the section says so instead of listing
 * invented movers (audit P0, 2026-12-22).
 */
export function MarketMovers() {
  const [tab, setTab] = useState<Tab>('gainers');
  const { stocks, status } = useDhanLiveFeed();
  const live = (status === 'live' || status === 'closed') && !!stocks && stocks.length > 0;
  const rows = live ? rankMovers(stocks, tab) : [];

  return (
    <Section
      title="Market movers"
      divider={false}
      meta={live ? 'F&O stocks, today' : undefined}
      actions={
        <div role="tablist" aria-label="Movers filter" className="flex gap-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                'rounded-md px-2 py-0.5 text-xs font-semibold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                tab === t.key ? 'bg-accent-bg text-accent' : 'text-muted hover:bg-hover hover:text-text',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      }
    >
      {!live ? (
        <p className="py-3 text-xs text-faint">
          {status === 'loading' ? 'Loading…' : 'Gainers and losers appear when live prices are available.'}
        </p>
      ) : rows.length === 0 ? (
        <p className="py-3 text-xs text-faint">{EMPTY[tab]}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.symbol}>
              <Link
                href={`/trade?symbol=${r.symbol}`}
                className="-mx-2 grid grid-cols-[minmax(0,1fr)_auto_4.5rem] items-baseline gap-3 rounded px-2 py-1.5 transition-colors duration-micro hover:bg-hover"
              >
                <span className="min-w-0 truncate text-sm">
                  <span className="font-semibold text-text">{r.symbol}</span>
                  <span className="ml-2 text-xs text-faint">{r.displayName}</span>
                </span>
                <span className="font-mono text-sm tabular-nums text-text">{fmtPrice(r.ltp)}</span>
                <span className={cn('text-right font-mono text-xs tabular-nums', directionClass(directionOf(r.changePct)))}>
                  {pctOrDash(r.changePct)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
