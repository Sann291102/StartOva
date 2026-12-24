'use client';

import { Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { FreshnessStamp, LineIcon, UiLink, cn } from '@startova/ui';
import { useFreshness } from '@/lib/markets/useFreshness';

export const MARKET_VIEWS = [
  { href: '/markets', label: 'List', phoneTitle: 'Markets' },
  { href: '/markets/map', label: 'Map', phoneTitle: 'Market map' },
  { href: '/markets/performance', label: 'Performance', phoneTitle: 'Performance' },
  { href: '/markets/scans', label: 'Scans', phoneTitle: 'Scans' },
  { href: '/markets/flow', label: 'Institutional flow', phoneTitle: 'Institutional flow' },
  { href: '/markets/watchlists', label: 'Watchlists', phoneTitle: 'Watchlists' },
] as const;

/** Only for prices of the feed: crypto, currencies and commodities keep other hours. */
function Stamp() {
  const elsewhere = /^(crypto|forex|commodities)$/i.test(useSearchParams().get('cat') ?? '');
  const fresh = useFreshness();
  return elsewhere ? null : <FreshnessStamp {...fresh} className="ml-auto" />;
}

/** The head of every Markets view: its parts as addresses, and how new the prices are. */
export function MarketsHead() {
  const path = usePathname();
  const here = MARKET_VIEWS.find((v) => v.href === path) ?? MARKET_VIEWS[0];
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2.5 pb-3 pt-3.5">
      {here.href !== '/markets' && (
        <UiLink href="/markets" className="-ml-2 hidden h-11 w-9 place-items-center text-text max-[760px]:grid">
          <LineIcon name="left" size={20} />
          <span className="sr-only">Back to Markets</span>
        </UiLink>
      )}
      <h1 className="text-[20px] font-bold leading-7 text-text">
        <span className="max-[760px]:hidden">Markets</span>
        <span className="hidden max-[760px]:inline">{here.phoneTitle}</span>
      </h1>
      <nav aria-label="Markets" className="inline-flex max-w-full overflow-x-auto rounded-control border border-border2 max-[760px]:hidden">
        {MARKET_VIEWS.map((v) => (
          <UiLink key={v.href} href={v.href} current={v === here} className={cn('whitespace-nowrap border-r border-border2 px-3 py-1.5 text-[13px] last:border-r-0 focus-visible:!-outline-offset-2', v === here ? 'bg-accent-bg font-semibold text-accent' : 'text-text hover:bg-hover')}>
            {v.label}
          </UiLink>
        ))}
      </nav>
      <Suspense><Stamp /></Suspense>
    </header>
  );
}
