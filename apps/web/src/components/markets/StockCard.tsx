'use client';

import { Change, Dialog, FreshnessStamp, KeyValue, UiLink, buttonClasses } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmt } from '@/lib/format';
import { known, valueCr } from '@/lib/markets/stocks';
import { stockTone, type Moment } from '@/lib/markets/tone';
import { freshnessOf, useFreshness } from '@/lib/markets/useFreshness';
import { AddToWatchlist } from './AddToWatchlist';
import { researchHref, tradeHref } from './StockName';

/** One stock of a map, opened by a press, a tap or Enter. */
export function StockCard({ symbol, quote, sector, moment, onClose }: { symbol: string | null; quote?: DhanLiveQuote; sector?: string; /** Of the map it was opened from, so both have one colour. */ moment: Moment; onClose: () => void }) {
  const fresh = freshnessOf(useFreshness(), quote);
  const value = quote ? valueCr(quote) : null;
  return (
    <Dialog open={symbol !== null} title={symbol ?? ''} onClose={onClose}
      actions={symbol && <><UiLink href={tradeHref(symbol)} className={buttonClasses()}>Open in Trade</UiLink><UiLink href={researchHref(symbol)} className={buttonClasses({ variant: 'outline' })}>Research</UiLink><AddToWatchlist symbol={symbol} name={quote?.displayName} className={buttonClasses({ variant: 'outline' })} /></>}>
      <p className="text-[13px] text-muted">{[quote?.displayName, sector].filter(Boolean).join(', ')}</p>
      <div className="flex items-baseline gap-3 text-[20px] font-bold tabular-nums">{known(quote?.ltp) ? <>{fmt(quote.ltp)} <Change value={quote.changePct} quiet={stockTone(quote, moment).why !== 'live'} className="text-[14px]" /></> : 'No price'}<FreshnessStamp {...fresh} className="ml-auto font-normal" /></div>
      <KeyValue items={[
        { label: 'Day range', value: known(quote?.low) && known(quote?.high) ? `${fmt(quote.low)} to ${fmt(quote.high)}` : 'Not known' },
        { label: 'Traded value', value: value === null ? 'Not known' : `₹${fmt(value)} crore` },
      ]} />
    </Dialog>
  );
}
