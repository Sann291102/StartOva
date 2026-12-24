'use client';

import Link from 'next/link';
import { Change, Tag, cn, type TagTone } from '@startova/ui';
import { HEADLINE_INDICES, TICKER_EXTRA_INDICES } from '@/lib/reference/instruments';
import { useDhanLiveFeed, type DhanFeedStatus } from '@/lib/hooks/useDhanLiveFeed';
import { toDisplayRow, unavailableRow, type QuoteDisplayRow } from '@/lib/markets/quoteDisplay';
import { displayLabels, type DisplayLabels } from '@/lib/markets/displayLabel';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';

/** One index: name, price, move. A price nobody has is "No price", never a dash or an old number. */
export function PriceItem({ row }: { row: Pick<QuoteDisplayRow, 'name' | 'ltp' | 'price' | 'changePct'> }) {
  return (
    <span className="whitespace-nowrap">
      <span className="text-muted">{row.name}</span>{' '}
      <b className="tabular-nums text-text">{row.ltp == null ? 'No price' : row.price}</b>
      {row.ltp != null && row.changePct != null && <> <Change value={row.changePct} /></>}
    </span>
  );
}

/**
 * What the line says about the market and the prices. "Live" is said only when
 * they are: late prices have an amber mark with the delay, and a feed that is
 * starting or silent says so.
 */
export function marketState(status: DhanFeedStatus, labels: Pick<DisplayLabels, 'delayed' | 'warmingUp' | 'badge'>): Array<{ text: string; tone: TagTone }> {
  const late = labels.badge ? [{ text: labels.badge, tone: 'amber' as const }] : [];
  if (status === 'loading') return [{ text: 'Loading prices', tone: 'plain' }];
  if (status === 'unreachable') return labels.warmingUp && late.length ? late : [{ text: 'Prices unavailable', tone: 'amber' }];
  if (status === 'closed') return [{ text: 'Market closed', tone: 'plain' }, ...late];
  return labels.delayed ? [{ text: 'Market open', tone: 'plain' }, ...late] : [{ text: 'Market live', tone: 'accent' }];
}

/**
 * The price line under the head. Everything in it comes from the feed; without a
 * feed the names stand still beside "No price". A phone has room for it only when
 * something is wrong or late, which must never go unsaid.
 */
export function Ticker() {
  const { quotes, sectors, status, display } = useDhanLiveFeed();
  const venue = useWorkspaceStore((s) => s.marketVenue);
  const labels = displayLabels(display);
  const live = (status === 'live' || status === 'closed') && quotes;
  // Nifty Bank is a headline index and a sector: shown once.
  const rows = live
    ? [...quotes, ...(sectors ?? []).filter((s) => !quotes.some((q) => q.symbol === s.symbol))].map(toDisplayRow)
    : [...HEADLINE_INDICES, ...TICKER_EXTRA_INDICES].map(unavailableRow);
  const plain = status === 'loading' || (Boolean(live) && !labels.delayed);
  const items = status === 'loading' ? [] : rows;
  const track = (copy: 'a' | 'b') => (
    <div aria-hidden={copy === 'b' || undefined} className={cn('flex min-w-full shrink-0 gap-[22px] pr-[22px]', live && 'tw-ticker group-focus-within:[animation-play-state:paused] group-hover:[animation-play-state:paused]')}>
      {items.map((row) => <PriceItem key={row.symbol} row={row} />)}
    </div>
  );

  return (
    <div role="region" aria-label="Market index prices" className={cn('flex h-8 shrink-0 items-center gap-[22px] border-b border-border px-4 text-[12px]', plain && 'max-[760px]:hidden')}>
      <span className="flex shrink-0 items-center gap-3.5" title={labels.title ?? undefined} data-testid="ticker-display-source">
        {marketState(status, labels).map((t) => <Tag key={t.text} tone={t.tone}>{t.text}</Tag>)}
        {labels.source && <Link href="/prices" className="whitespace-nowrap text-muted hover:underline">Data {labels.source}.</Link>}
        {venue === 'CRYPTO' && <span className="whitespace-nowrap text-muted">Crypto trades day and night.</span>}
      </span>
      <div className="group relative -mr-4 flex h-full flex-1 items-center overflow-hidden">
        {track('a')}
        {live && track('b')}
      </div>
    </div>
  );
}
