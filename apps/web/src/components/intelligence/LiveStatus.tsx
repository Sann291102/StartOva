'use client';

import { useLiveState, type LiveState } from '@/lib/intelligence/live';
import { Badge, fmtTimeIst } from './ui';

const LABEL: Record<LiveState['status'], string> = {
  off: 'Live updates off',
  connecting: 'Connecting live updates',
  live: 'Live updates',
  reconnecting: 'Reconnecting',
  polling: 'Refreshing on a timer',
};

const TONE: Record<LiveState['status'], 'bull' | 'amber' | 'muted' | 'cyan'> = {
  off: 'muted',
  connecting: 'cyan',
  live: 'bull',
  reconnecting: 'amber',
  polling: 'amber',
};

/**
 * How the screen is being kept current, said plainly: pushed by the live
 * stream, or refreshed on a timer while the stream is down. Never claims the
 * market data itself is live: that is the feed's own state, shown beside it.
 */
export function LiveStatus() {
  const live = useLiveState();
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-slate-400" data-testid="intel-live" data-status={live.status} data-feed={live.feed ?? ''}>
      <span title={live.note ?? undefined}>
        <Badge tone={TONE[live.status]} testId="intel-live-status">
          {LABEL[live.status]}
        </Badge>
      </span>
      {live.status !== 'live' && live.note && <span data-testid="intel-live-note">{live.note}. The screen keeps refreshing on its own.</span>}
      {live.lastEventAt && live.status === 'live' && (
        <span data-testid="intel-live-last">Last update {fmtTimeIst(new Date(live.lastEventAt))} IST</span>
      )}
    </div>
  );
}

/**
 * The API could not read the live-feed bridge: say what the boards show
 * instead (the last good snapshot, or nothing). Feed state comes from the
 * stream's `market` notice; without the stream the boards' own "unavailable"
 * state still applies.
 */
export function FeedReadBanner() {
  const live = useLiveState();
  if (live.feed !== 'stale' && live.feed !== 'unavailable') return null;
  return (
    <div
      role="status"
      data-testid="intel-feed-read-banner"
      data-feed={live.feed}
      className="rounded-xl border border-amber-400/30 bg-amber-400/[0.07] px-4 py-2.5 text-[12.5px] text-amber-100"
    >
      {live.feed === 'stale'
        ? `The market feed did not answer just now. Breadth, sectors and both boards show the snapshot read at ${fmtTimeIst(live.feedAsOf)} IST until it does.`
        : 'The market feed is not answering. Breadth, sectors and both boards are unavailable until it does; nothing is filled in meanwhile.'}
    </div>
  );
}
