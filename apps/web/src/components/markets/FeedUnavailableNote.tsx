'use client';

import { cn } from '@startova/ui';
import type { DhanFeedStatus } from '@/lib/hooks/useDhanLiveFeed';

/**
 * FeedUnavailableNote: one line telling the visitor live prices are not
 * available, shown only when the feed is unreachable.
 *
 * Cards keep their instrument names and show "—" in place of every value; this
 * note says why, so a dash does not read as a broken page. Nothing is estimated
 * or filled in (audit P0, 2026-12-22).
 */
export function FeedUnavailableNote({ status, className }: { status: DhanFeedStatus; className?: string }) {
  if (status !== 'unreachable') return null;
  return (
    <p
      role="status"
      data-testid="feed-unavailable"
      className={cn('rounded-md border border-border bg-bg/60 px-3 py-1.5 text-[11px] text-muted', className)}
    >
      Live prices are unavailable right now. Names are shown without values; nothing is estimated.
    </p>
  );
}
