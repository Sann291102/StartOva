'use client';

import { useEffect, useState } from 'react';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { useSessionStore } from '@/lib/store/sessionStore';
import { fmtAsOfIst, latestUpdate } from '@/lib/markets/homeSummary';
import { displayLabels } from '@/lib/markets/displayLabel';

/** "Good morning/afternoon/evening" by IST clock — NSE's own timezone, matching
 *  every other timestamp in the app (see lib/news.ts `newsTime`). Computed
 *  client-side only: a server-rendered greeting would reflect the server's
 *  own clock/timezone and could disagree with the visitor's, so this starts
 *  `null` and fills in after mount (same hydration-safety pattern as
 *  `useSignedIn` in PortfolioClient.tsx). */
function useIstGreeting(): string | null {
  const [greeting, setGreeting] = useState<string | null>(null);
  useEffect(() => {
    const hour = Number(
      new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()),
    );
    setGreeting(hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening');
  }, []);
  return greeting;
}

/** First name-ish token from an email's local part, title-cased —
 *  "vivek.sharma@x.com" -> "Vivek". Falls back to "Trader" when signed out,
 *  same spirit as `initials()` in lib/format.ts. */
function firstNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  const token = local.split(/[._-]/)[0] || local;
  return token ? token[0].toUpperCase() + token.slice(1) : 'Trader';
}

/**
 * DashboardHero: Home's page header. A time-of-day greeting, one sentence on
 * the market's state, and when the newest price on the page was observed.
 *
 * It sits on the canvas, not in a banner card (Home redesign, owner decision
 * 8: one workspace, few boxes). The NIFTY 50 reading it used to carry is the
 * first entry of the index strip directly below, so nothing is lost.
 *
 * The time is the newest `updatedAt` the feed sent for the headline indices;
 * with the feed unreachable there is no time to show and none is made up.
 */
export function DashboardHero() {
  const greeting = useIstGreeting();
  const sessionUser = useSessionStore((s) => s.user);
  const name = sessionUser ? firstNameFromEmail(sessionUser.email) : 'Trader';

  const { quotes, status, display } = useDhanLiveFeed();
  const reachable = status === 'live' || status === 'closed';
  const asOf = reachable ? latestUpdate(quotes) : null;
  // Where prices come from and how current they are (Task 9B).
  const labels = displayLabels(display);

  const state =
    status === 'live'
      ? 'Market open.'
      : status === 'closed'
        ? 'Market closed.'
        : status === 'unreachable'
          ? labels.warmingUp
            ? 'Delayed prices are starting.'
            : 'Live market data is unavailable right now.'
          : 'Loading the market…';

  return (
    <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <h1 className="text-xl font-semibold text-text">
        {greeting ?? 'Welcome'}, {name}
      </h1>
      <p className="text-sm text-muted" data-testid="home-market-state">
        {state}
        {asOf && (
          <>
            {' '}
            {status === 'live' ? 'Prices as of ' : 'Last prices from '}
            <span className="font-mono tabular-nums">{fmtAsOfIst(asOf)}</span>.
          </>
        )}
        {labels.sentence && (reachable || labels.warmingUp) && (
          <span data-testid="home-display-source"> {labels.sentence}</span>
        )}
      </p>
    </header>
  );
}
