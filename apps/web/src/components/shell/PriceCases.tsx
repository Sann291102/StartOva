'use client';

import { Tag } from '@startova/ui';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { displayLabels } from '@/lib/markets/displayLabel';
import { toDisplayRow } from '@/lib/markets/quoteDisplay';
import { PriceItem, marketState } from './Ticker';

const NAMES = ['NIFTY 50', 'NIFTY Bank', 'NIFTY Metal'];
const EMPTY = NAMES.map((name) => ({ name, ltp: null, price: '', changePct: null }));

/**
 * The five things the price line can say. The one that holds now shows the prices
 * of this moment; the others show only their words, so no price is made up.
 */
export function PriceCases() {
  const { quotes, status, display } = useDhanLiveFeed();
  const labels = displayLabels(display);
  const minutes = display?.mode === 'delayed' && display.delayMinutes > 0 ? Math.round(display.delayMinutes) : 15;
  const via = display?.via ?? null;
  const late = { delayed: true, warmingUp: false, badge: `Delayed ${minutes} min` };
  const live = { delayed: false, warmingUp: false, badge: null };
  const starting = { delayed: true, warmingUp: true, badge: 'Delayed prices starting' };
  const now = status === 'loading' ? null : status === 'closed' ? 'closed' : status === 'live' ? (labels.delayed ? 'late' : 'live') : labels.warmingUp ? 'starting' : 'none';
  const cases = [
    { id: 'live', title: 'Live', text: 'The market is open and prices arrive as they happen.', tags: marketState('live', live) },
    { id: 'late', title: `Late by ${minutes} minutes`, text: 'The word "live" is gone, and the delay is in amber. Orders use the same late price.', tags: marketState('live', late) },
    { id: 'starting', title: 'Late prices are starting', text: `For the first ${minutes} minutes there is nothing to show yet, so nothing is shown.`, tags: marketState('unreachable', starting), rows: EMPTY },
    { id: 'closed', title: 'Closed', text: 'The last prices of the day.', tags: marketState('closed', labels.delayed ? late : live) },
    { id: 'none', title: 'No prices', text: 'The feed is not answering. No old number is shown as if it were new.', tags: marketState('unreachable', live), rows: EMPTY },
  ];
  return (
    <ul className="flex max-w-[1080px] flex-col gap-5 pb-6">
      {cases.map(({ id, title, text, tags, rows }) => {
        const shown = rows ?? (id === now && quotes ? quotes.slice(0, 4).map(toDisplayRow) : null);
        return (
          <li key={id} aria-current={id === now ? 'true' : undefined}>
            <h2 className="flex items-center gap-2.5 text-[14px] font-semibold text-text">{title}{id === now && <Tag tone="accent">Now</Tag>}</h2>
            <p className="pb-2.5 text-[13px] text-muted">{text}</p>
            <div className="flex min-h-[40px] flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-lg border border-border2 bg-card px-3.5 py-2 text-[13px]">
              {tags.map((t) => <Tag key={t.text} tone={t.tone}>{t.text}</Tag>)}
              {via && id !== 'none' && <span className="text-[12px] text-muted">Data via {via}.</span>}
              {shown ? shown.map((row) => <PriceItem key={row.name} row={row} />) : <span className="text-[12px] text-muted">With the prices of that moment.</span>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
