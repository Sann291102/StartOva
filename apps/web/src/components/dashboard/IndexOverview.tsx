'use client';

import Link from 'next/link';
import { AnimatedNumber, InfoStrip, StripItem, cn } from '@startova/ui';
import { HEADLINE_INDICES } from '@/lib/reference/instruments';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { toDisplayRow, directionClass, unavailableRow, type QuoteDisplayRow } from '@/lib/markets/quoteDisplay';
import { fmtPrice } from '@/lib/format';
import { logChartClick } from '@/lib/analytics';

/**
 * IndexOverview: the headline indices as one strip across the page, divided
 * by hairlines (Home redesign: strips, not a card per number).
 *
 * Sourced from the Dhan live-feed bridge (real broker ticks) when reachable:
 * every index the bridge publishes, in its order. When it is not, each
 * headline index keeps its name and shows "—" (Home shows one notice saying
 * why); it never falls back to invented prices (audit P0, 2026-12-22).
 *
 * The old cards carried a sparkline the snapshot had no history for, so it
 * always drew nothing. The strip drops that empty space rather than drawing
 * a shape; NIFTY 50's real line is the chart further down the page.
 */
export function IndexOverview() {
  const { quotes, status } = useDhanLiveFeed();
  const live = (status === 'live' || status === 'closed') && quotes;

  const rows: QuoteDisplayRow[] = live ? quotes.map(toDisplayRow) : HEADLINE_INDICES.map(unavailableRow);

  return (
    <InfoStrip label="Index overview">
      {rows.map((q) => (
        <StripItem key={q.symbol}>
          <Link
            href={`/trade?symbol=${q.symbol}`}
            onClick={() => logChartClick(q.symbol, 'dashboard_index_card')}
            className="group block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <div className="truncate text-xs text-muted group-hover:text-accent">{q.name}</div>
            {/* AnimatedNumber tweens between two numbers, so it has nothing to
                show for an unknown price: the "—" is plain text rather than
                counted up from 0.00. */}
            {q.ltp === null ? (
              <div className="mt-0.5 text-lg font-semibold text-muted" title="No price observed yet">
                {q.price}
              </div>
            ) : (
              <AnimatedNumber value={q.ltp} format={fmtPrice} className="mt-0.5 block px-0 text-lg font-semibold text-text" />
            )}
            <div className={cn('font-mono text-xs tabular-nums', directionClass(q.direction))}>
              {q.changeText} ({q.changePctText})
            </div>
            {q.atPreviousClose && (
              // Names the price's vintage, so a frozen price never reads as a live one.
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-faint">At previous close</div>
            )}
          </Link>
        </StripItem>
      ))}
    </InfoStrip>
  );
}
