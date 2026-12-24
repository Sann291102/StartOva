'use client';

import { Change, FreshnessStamp, LineIcon, Tag, UiLink, buttonClasses } from '@startova/ui';
import { AddToWatchlist } from '@/components/markets/AddToWatchlist';
import { setAlertHref } from '@/lib/alerts';
import { tradeHref } from '@/components/markets/StockName';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmt } from '@/lib/format';
import { known } from '@/lib/markets/stocks';
import { freshnessOf, useFreshness } from '@/lib/markets/useFreshness';

/** Name, price and what can be done, above every group. On a phone the two buttons stand at the bottom. */
export function Head({ symbol, name, tags, quote }: { symbol: string; name?: string; tags: readonly string[]; quote?: DhanLiveQuote }) {
  const fresh = freshnessOf(useFreshness(), quote);
  const actions = (
    <>
      <AddToWatchlist symbol={symbol} name={name} className={buttonClasses({ variant: 'outline', className: 'max-[760px]:min-h-[44px] max-[760px]:flex-1' })} />
      <UiLink href={setAlertHref(symbol)} className={buttonClasses({ variant: 'outline', className: 'max-[760px]:hidden' })}>Set alert</UiLink>
      <UiLink href={tradeHref(symbol)} className={buttonClasses({ className: 'max-[760px]:min-h-[44px] max-[760px]:flex-1' })}>Trade on paper</UiLink>
    </>
  );
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 pb-1 pt-3">
        <UiLink href="/research" className="-ml-2 hidden h-11 w-9 place-items-center max-[760px]:grid"><LineIcon name="left" size={20} /><span className="sr-only">Back to the search</span></UiLink>
        <h1 className="text-[22px] font-bold leading-8">{symbol}</h1>
        {name && name !== symbol && <span className="text-[14px] text-accent">{name}</span>}
        {tags.map((t) => <Tag key={t} className="max-[760px]:hidden">{t}</Tag>)}
        <span className="ml-auto flex flex-wrap items-center gap-3.5 max-[760px]:ml-0 max-[760px]:basis-full">
          <b className="text-[22px] tabular-nums">{known(quote?.ltp) ? fmt(quote.ltp) : 'No live price'}</b>
          {known(quote?.ltp) && <><Change value={quote.changePct} className="text-[14px]" /><FreshnessStamp {...fresh} /></>}
          <span className="flex gap-3.5 max-[760px]:hidden">{actions}</span>
        </span>
      </header>
      <div className="fixed inset-x-0 bottom-[calc(57px+env(safe-area-inset-bottom))] z-10 hidden gap-2 border-t border-border2 bg-card px-4 py-2 max-[760px]:flex">{actions}</div>
    </>
  );
}
