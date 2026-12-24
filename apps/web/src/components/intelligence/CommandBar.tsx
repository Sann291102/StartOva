'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { LiveQuote } from '@/lib/marketData';
import { quoteFreshness, sessionPhase } from '@/lib/intelligence/model';
import { LiveStatus } from './LiveStatus';
import { STAGE, Tag } from './stage/light';
import { fmtAge, fmtDateIst, fmtTimeIst } from './ui';

/**
 * Title · clock · session phase · feed health · paper mode: the stage's top row.
 *
 * Feed health reads the NIFTY quote's own provenance and timestamp. If the
 * quote route fails, the bar says the feed is unavailable; it never shows a
 * lag it did not measure.
 */
export function CommandBar({ reference, quotesFailed, children }: { reference: LiveQuote | undefined; quotesFailed: boolean; children?: ReactNode }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    // Reduced motion freezes the clock (design motion plan).
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const phase = now ? sessionPhase(now) : null;
  const feedClosed = reference?.marketStatus === 'closed';
  const freshness = now ? quoteFreshness(reference, now.getTime()) : 'missing';
  const age = fmtAge(reference?.updatedAt, now?.getTime());

  return (
    <header data-testid="intel-command-bar" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pt-2">
      <h1 className="text-[17px] font-semibold tracking-tight">StartOva Intelligence</h1>
      {children}
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <span className={`text-[12px] tabular-nums ${STAGE.muted}`} data-testid="intel-clock">
          {now ? `${fmtTimeIst(now)} IST · ${fmtDateIst(now)}` : '—'}
        </span>
        {phase && (
          <Tag testId="intel-session-phase">
            {feedClosed && phase.id !== 'weekend' ? 'Market closed' : phase.label}
            {phase.window && !feedClosed ? ` ${phase.window}` : ''}
          </Tag>
        )}
        <span data-testid="intel-feed-health">
          {quotesFailed ? (
            <Tag tone="bad">Feed unavailable</Tag>
          ) : freshness === 'live' ? (
            <Tag tone="good">Dhan feed · {age} old</Tag>
          ) : freshness === 'stale' ? (
            <Tag tone="warn">Feed stale · last tick {age} ago</Tag>
          ) : freshness === 'simulated' ? (
            <Tag tone="warn">Simulated prices · not live</Tag>
          ) : freshness === 'closed' ? (
            <Tag>Feed idle</Tag>
          ) : (
            <Tag>Waiting for feed</Tag>
          )}
        </span>
        <LiveStatus />
        <Tag testId="intel-paper-mode">Paper only · no live broker orders</Tag>
      </div>
    </header>
  );
}
