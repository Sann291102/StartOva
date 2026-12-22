'use client';

import { useLiveState, type LiveState } from '@/lib/intelligence/live';
import { Notice, Tag, type TagTone } from './stage/light';
import { fmtTimeIst } from './ui';

const LABEL: Record<LiveState['status'], string> = {
  off: 'Live updates off',
  connecting: 'Connecting live updates',
  live: 'Live updates',
  reconnecting: 'Reconnecting',
  polling: 'Refreshing on a timer',
};

const TONE: Record<LiveState['status'], TagTone> = { off: 'plain', connecting: 'plain', live: 'good', reconnecting: 'warn', polling: 'warn' };

/**
 * How the screen is being kept current, said plainly: pushed by the live
 * stream, or refreshed on a timer while the stream is down. Never claims the
 * market data itself is live: that is the feed's own state, shown beside it.
 */
export function LiveStatus() {
  const live = useLiveState();
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#53615b]" data-testid="intel-live" data-status={live.status} data-feed={live.feed ?? ''}>
      <Tag tone={TONE[live.status]} testId="intel-live-status" title={live.note ?? undefined}>
        {LABEL[live.status]}
      </Tag>
      {live.status !== 'live' && live.note && <span data-testid="intel-live-note">{live.note}. The screen keeps refreshing on its own.</span>}
      {live.lastEventAt && live.status === 'live' && <span className="hidden min-[1500px]:inline" data-testid="intel-live-last">Last update {fmtTimeIst(new Date(live.lastEventAt))} IST</span>}
    </span>
  );
}

/**
 * The API could not read the live-feed bridge: say what the stage shows
 * instead (the last good snapshot, or nothing). Feed state comes from the
 * stream's `market` notice; without the stream the stage's own "unavailable"
 * state still applies.
 */
export function FeedReadBanner() {
  const live = useLiveState();
  if (live.feed !== 'stale' && live.feed !== 'unavailable') return null;
  return (
    <Notice testId="intel-feed-read-banner" feed={live.feed}>
      {live.feed === 'stale'
        ? `The market feed did not answer just now. Ranks, breadth and sectors show the snapshot read at ${fmtTimeIst(live.feedAsOf)} IST until it does.`
        : 'The market feed is not answering. Ranks, breadth and sectors are unavailable until it does; nothing is filled in meanwhile.'}
    </Notice>
  );
}
