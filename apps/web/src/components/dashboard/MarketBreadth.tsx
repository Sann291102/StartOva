'use client';

import { Section } from '@startova/ui';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { breadthOf } from '@/lib/markets/homeSummary';
import { NO_VALUE } from '@/lib/format';

/**
 * MarketBreadth: how many stocks rose, fell or did not move today.
 *
 * Counted from the F&O stock universe the Dhan bridge streams (about 210
 * stocks), so the caption names that universe instead of implying the whole
 * market. A stock with no known move is left out of the count, and the
 * caption says how many were counted. With the feed unreachable the counts
 * are "—" and the bar is an empty track: no split is drawn that the data
 * does not support (audit P0, 2026-12-22).
 */
export function MarketBreadth() {
  const { stocks, status } = useDhanLiveFeed();
  const live = status === 'live' || status === 'closed';
  const b = live ? breadthOf(stocks) : null;

  const pct = (n: number) => (b ? (n / b.counted) * 100 : 0);

  return (
    <Section
      title="How many stocks rose"
      divider={false}
      meta={b ? `${b.counted} F&O stocks with a price` : status === 'loading' ? 'Loading…' : 'F&O stocks'}
      data-testid="home-breadth"
    >
      <div className="mb-2 flex items-baseline justify-between text-sm">
        <span className="text-up">
          <span aria-hidden="true">▲ </span>
          <span className="font-mono tabular-nums">{b ? b.up : NO_VALUE}</span> up
        </span>
        <span className="text-muted">
          <span className="font-mono tabular-nums">{b ? b.unchanged : NO_VALUE}</span> unchanged
        </span>
        <span className="text-down">
          <span aria-hidden="true">▼ </span>
          <span className="font-mono tabular-nums">{b ? b.down : NO_VALUE}</span> down
        </span>
      </div>
      {/* Three segments with a 2px canvas gap between them; the counts above
          carry the numbers, so the bar itself is decorative to a screen reader. */}
      <div aria-hidden="true" className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-border/60">
        {b && (
          <>
            {b.up > 0 && <div className="h-full rounded-l-full bg-up" style={{ width: `${pct(b.up)}%` }} />}
            {b.unchanged > 0 && <div className="h-full bg-faint/60" style={{ width: `${pct(b.unchanged)}%` }} />}
            {b.down > 0 && <div className="h-full rounded-r-full bg-down" style={{ width: `${pct(b.down)}%` }} />}
          </>
        )}
      </div>
    </Section>
  );
}
