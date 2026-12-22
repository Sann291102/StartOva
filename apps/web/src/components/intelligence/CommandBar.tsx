'use client';

import { useEffect, useState } from 'react';
import type { LiveQuote } from '@/lib/marketData';
import { quoteFreshness, sessionPhase } from '@/lib/intelligence/model';
import { Badge, INTEL, fmtAge, fmtDateIst, fmtTimeIst } from './ui';

/**
 * Clock · session phase · feed health · paper mode.
 *
 * Feed health reads the NIFTY quote's own provenance and timestamp. If the
 * quote route fails, the bar says the feed is unavailable; it never shows a
 * lag it did not measure.
 */
export function CommandBar({ reference, quotesFailed }: { reference: LiveQuote | undefined; quotesFailed: boolean }) {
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

  return (
    <header
      data-testid="intel-command-bar"
      className={`${INTEL.panel} flex flex-wrap items-center gap-3 px-4 py-3`}
    >
      <div className="mr-2 flex items-center gap-3">
        <div className="grid h-9 w-9 place-items-center rounded-xl border border-[#9A86FF]/40 bg-[#9A86FF]/10 text-[#C9BEFF]" aria-hidden>
          <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.7}>
            <path d="M12 2 4 6v6c0 5 3.4 8.7 8 10 4.6-1.3 8-5 8-10V6l-8-4Z" />
            <circle cx="12" cy="11" r="3" />
          </svg>
        </div>
        <div>
          <h1 className={`text-[15px] ${INTEL.heading}`}>StartOva Intelligence</h1>
          <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Indian market intelligence workstation</p>
        </div>
      </div>

      <div className={`rounded-lg border border-white/10 px-2.5 py-1 text-[12px] ${INTEL.mono}`} data-testid="intel-clock">
        {now ? `${fmtTimeIst(now)} IST · ${fmtDateIst(now)}` : '—'}
      </div>

      {phase && (
        <Badge tone={phase.id === 'closed' || phase.id === 'weekend' || feedClosed ? 'muted' : 'amber'} testId="intel-session-phase">
          {feedClosed && phase.id !== 'weekend' ? 'Market closed' : phase.label}
          {phase.window && !feedClosed ? ` ${phase.window}` : ''}
        </Badge>
      )}

      <span data-testid="intel-feed-health">
        {quotesFailed ? (
          <Badge tone="bear">Feed unavailable</Badge>
        ) : freshness === 'live' ? (
          <Badge tone="cyan">Dhan feed · {fmtAge(reference?.updatedAt, now?.getTime())} old</Badge>
        ) : freshness === 'stale' ? (
          <Badge tone="amber">Feed stale · last tick {fmtAge(reference?.updatedAt, now?.getTime())} ago</Badge>
        ) : freshness === 'simulated' ? (
          <Badge tone="amber">Simulated prices · not live</Badge>
        ) : freshness === 'closed' ? (
          <Badge tone="muted">Feed idle · market closed</Badge>
        ) : (
          <Badge tone="muted">Waiting for feed</Badge>
        )}
      </span>

      <div className="ml-auto flex items-center gap-2">
        <Badge tone="violet">Preview</Badge>
        <Badge tone="cyan" testId="intel-paper-mode">Paper trading only · no live broker orders</Badge>
      </div>
    </header>
  );
}
