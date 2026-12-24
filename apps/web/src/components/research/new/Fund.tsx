'use client';

import { KeyValue, Section } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmt } from '@/lib/format';
import { known, valueCr } from '@/lib/markets/stocks';
import { CompanyNews } from './CompanyNews';
import { Head } from './Head';
import { Missing } from './Part';
import { PriceChart } from './PriceChart';
import { period, useYear } from './PriceTab';
import { OptionsTab } from './OptionsTab';

/** Board "Research-Fund": an index or an ETF. It is no company, so nothing about a company is asked for. */
export function Fund({ symbol, name, index, quote }: { symbol: string; name: string; index: boolean; quote?: DhanLiveQuote }) {
  const year = useYear(symbol);
  const month = year.data ? period(year.data, 30) : null;
  const value = quote && !index ? valueCr(quote) : null;
  const candles = year.data ?? [];
  const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24">
      <Head symbol={symbol} name={name} tags={[index ? 'Index' : 'ETF']} quote={quote} />
      <p className="mb-4 mt-2 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">This is {index ? 'an index' : 'a fund'}, not a company, so there are no ratios, results or shareholders to show.</p>
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 max-[1000px]:grid-cols-1">
        <PriceChart symbol={symbol} />
        <div>
          <Section title="Facts" divider={false}>
            <KeyValue items={[
              { label: 'Day range', value: known(quote?.low) && known(quote?.high) ? `${fmt(quote.low)} to ${fmt(quote.high)}` : <Missing>Not known</Missing> },
              { label: 'Range of the history', value: candles.length ? `${fmt(Math.min(...candles.map((c) => c.low)))} to ${fmt(Math.max(...candles.map((c) => c.high)))}` : <Missing>Not known</Missing> },
              ...(candles.length ? [{ label: 'History', value: `${candles.length} trading days` }] : []),
              { label: '30 days', value: month ? signed(month.change) : <Missing>Not known</Missing> },
              ...(index ? [] : [{ label: 'Traded value', value: value === null ? <Missing>Not known</Missing> : `₹${fmt(value)} Cr` }]),
            ]} />
          </Section>
          <Section title="What it holds" className="mt-5"><p className="text-[13px] text-muted">StartOva has no source for {index ? 'the members of an index' : 'fund holdings'} yet.</p></Section>
          <div className="mt-5"><CompanyNews symbol={symbol} lines={4} /></div>
        </div>
      </div>
      {index && <Section title="Options" className="mt-5"><OptionsTab symbol={symbol} /></Section>}
    </div>
  );
}
