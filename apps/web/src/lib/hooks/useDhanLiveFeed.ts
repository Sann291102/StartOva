'use client';

import { useEffect, useState } from 'react';
import { fetchDhanQuotes, type DhanDisplayStamp, type DhanLiveQuote, type DhanLiveSnapshot } from '../dhanLiveFeed';
import { hasAnyPricedQuote } from '../markets/quoteDisplay';
import { resolvePublicBase } from '../public-base';

export type DhanFeedStatus = 'loading' | 'live' | 'closed' | 'unreachable';

const DHAN_LIVE_URL = resolvePublicBase(process.env.NEXT_PUBLIC_DHAN_LIVE_URL || '/feed', '/feed');
const POLL_MS = 5000;
/**
 * How long a transient interruption is tolerated before the pill is allowed to
 * fall back to "Status unknown". The bridge streams continuously while the
 * market is open and EventSource auto-reconnects on its own, so a dropped
 * connection almost always recovers within a second — far inside this window.
 * Only a genuine, sustained outage outlasts the grace period.
 */
const GRACE_MS = 20000;
/** How long to wait before a closed stream is opened again: longer each time, up to the second number. */
const REOPEN_MS = [2000, 30000] as const;
const EMPTY_SNAPSHOT: DhanLiveSnapshot = { marketOpen: false, indices: [], stocks: [], etfs: [], commodities: [], sectors: [] };

type State = {
  snapshot: DhanLiveSnapshot | null;
  status: DhanFeedStatus;
  /**
   * The newest display stamp seen, kept apart from `snapshot` because a
   * delayed bridge that is still warming up sends a stamp with no prices,
   * and that snapshot is (correctly) not adopted.
   */
  display?: DhanDisplayStamp | null;
};
type Listener = (state: State) => void;

/**
 * Module-level singleton connection to the Dhan live-feed bridge.
 *
 * Every dashboard widget (Ticker, IndexOverview, TopBar, MarketMovers,
 * TrendingStocks, CommodityMarkets, ChartPanel — 7+ call sites) uses
 * `useDhanLiveFeed`. Each one opening its own EventSource blew past the
 * browser's ~6-connections-per-origin limit for a single host (SSE
 * connections are long-lived, so they never freed a slot), which starved
 * every other request to localhost:4600 — including plain fetches. One
 * shared connection, fanned out to all hook instances, fixes that.
 */
let listeners = new Set<Listener>();
let state: State = { snapshot: null, status: 'loading' };
let source: EventSource | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let graceTimer: ReturnType<typeof setTimeout> | null = null;
let reopenTimer: ReturnType<typeof setTimeout> | null = null;
let reopenMs: number = REOPEN_MS[0];
let started = false;

function setState(next: State) {
  state = next;
  listeners.forEach((l) => l(state));
}

function clearGrace() {
  if (graceTimer) {
    clearTimeout(graceTimer);
    graceTimer = null;
  }
}

/**
 * A transient failure — an SSE reconnect, a failed poll, or a momentarily
 * empty payload. Don't flip the pill straight to "Status unknown": hold the
 * last known status and only fall back to 'unreachable' if nothing recovers
 * within GRACE_MS. This is what stops the market-status pill flickering
 * live -> unknown -> live every few seconds on an otherwise-healthy feed.
 */
function scheduleUnreachable() {
  if (graceTimer || state.status === 'unreachable') return;
  graceTimer = setTimeout(() => {
    graceTimer = null;
    setState({ ...state, status: 'unreachable' });
  }, GRACE_MS);
}

function apply(data: DhanLiveSnapshot) {
  const display = data.display ?? null;
  if (JSON.stringify(display) !== JSON.stringify(state.display ?? null)) {
    setState({ ...state, display });
  }
  const empty =
    data.indices.length === 0 &&
    data.stocks.length === 0 &&
    data.etfs.length === 0 &&
    data.commodities.length === 0;
  // Rows without a single price are an outage, not a market — see
  // hasAnyPricedQuote. The bridge lists its whole universe with `ltp: null`
  // until something is priced, so "non-empty" alone no longer means healthy.
  if (empty || !hasAnyPricedQuote(data)) {
    scheduleUnreachable();
    return;
  }
  clearGrace();
  setState({ snapshot: data, status: data.marketOpen ? 'live' : 'closed', display });
}

/**
 * The no-EventSource fallback.
 *
 * Skips the request outright while the tab is hidden but keeps the timer
 * running, so a backgrounded tab costs nothing and a returning one is current
 * within one tick rather than having to be woken. The SSE path above needs no
 * equivalent: it is push-based, so an unwatched tab already costs one idle
 * socket and no requests.
 */
async function poll() {
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (!hidden) {
    try {
      apply(await fetchDhanQuotes());
    } catch {
      scheduleUnreachable();
    }
  }
  pollTimer = setTimeout(poll, POLL_MS);
}

/**
 * The browser tries a LOST stream again by itself. One that is answered with an
 * error it closes for good, and the website answers so while the bridge starts:
 * every page open at that moment stayed without a price until it was reloaded.
 * So a closed stream is opened again here, at a slightly different moment in
 * every browser, so that they do not all come back at once.
 */
function openStream() {
  const stream = new EventSource(`${DHAN_LIVE_URL}/stream`);
  source = stream;
  stream.onmessage = (event) => {
    reopenMs = REOPEN_MS[0];
    apply(JSON.parse(event.data) as DhanLiveSnapshot);
  };
  stream.onerror = () => {
    scheduleUnreachable();
    if (stream.readyState !== EventSource.CLOSED || source !== stream) return;
    source = null;
    reopenTimer = setTimeout(openStream, reopenMs * (0.75 + Math.random() / 2));
    reopenMs = Math.min(reopenMs * 2, REOPEN_MS[1]);
  };
}

function ensureStarted() {
  if (started) return;
  started = true;

  if (typeof EventSource !== 'undefined') {
    try {
      openStream();
      return;
    } catch {
      // fall through to polling
    }
  }
  void poll();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  ensureStarted();
  listener(state);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      source?.close();
      source = null;
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
      if (reopenTimer) clearTimeout(reopenTimer);
      reopenTimer = null;
      reopenMs = REOPEN_MS[0];
      clearGrace();
      started = false;
      state = { snapshot: null, status: 'loading' };
    }
  };
}

/**
 * Raw subscription to the shared Dhan live-feed singleton for non-hook
 * consumers (e.g. `lib/charts/vela/feedHub.ts`). Shares the exact same single
 * EventSource connection so mounting multiple Vela charts never opens extra
 * SSE sockets.
 */
export function subscribeDhanFeed(
  listener: (state: { snapshot: DhanLiveSnapshot | null; status: DhanFeedStatus }) => void,
): () => void {
  return subscribe(listener);
}

/**
 * Subscribes to the shared Dhan live-feed connection (see singleton above).
 * Reports 'live' only when the exchange session is open and ticks are real;
 * 'closed' when the bridge is reachable and returning genuine last-session
 * data but the market itself is shut; 'unreachable' when the bridge can't be
 * reached at all, so the UI can fall back to the mock preview.
 *
 * `quotes` is kept as the indices array (its original shape) so existing
 * callers (Ticker, IndexOverview, TopBar, ChartPanel) don't need to change;
 * `stocks`/`etfs`/`commodities` are the newer groups (Market Movers,
 * Trending Stocks, Markets page, Commodities widget) — the bridge resolves
 * the full NSE F&O stock universe and every NSE ETF from Dhan's scrip
 * master at boot, not a hand-picked handful.
 */
export function useDhanLiveFeed(): {
  quotes: DhanLiveQuote[] | null;
  stocks: DhanLiveQuote[] | null;
  etfs: DhanLiveQuote[] | null;
  commodities: DhanLiveQuote[] | null;
  /**
   * The sectoral indices, or null.
   *
   * Null means BOTH "no snapshot yet" and "this bridge build does not publish
   * sectors" — see `DhanLiveSnapshot.sectors`. A caller must render null as
   * unavailable, never as an empty grid, because an older bridge serving
   * perfectly good quotes is not the same thing as a market with no sectors.
   */
  sectors: DhanLiveQuote[] | null;
  status: DhanFeedStatus;
  /** Live or delayed, and the source; null before the first stamp or from an older bridge. */
  display: DhanDisplayStamp | null;
  /** Phase of the exchange day ('PRE_OPEN' and others) and the bridge's clock; null from an older bridge. */
  phase: string | null;
  servedAt: string | null;
} {
  // Deliberately NOT seeded from the module-level `state` singleton. That
  // singleton is empty during SSR but usually already holds a snapshot on the
  // client (another widget started the feed first), so seeding from it made the
  // first client render disagree with the server HTML — a React hydration
  // mismatch. `subscribe` pushes the current state synchronously on mount, so
  // the real snapshot still lands immediately, just after hydration.
  const [local, setLocal] = useState<State>({ snapshot: null, status: 'loading' });

  useEffect(() => subscribe(setLocal), []);

  const s = local.snapshot ?? EMPTY_SNAPSHOT;
  return {
    quotes: local.snapshot ? s.indices : null,
    stocks: local.snapshot ? s.stocks : null,
    etfs: local.snapshot ? s.etfs : null,
    commodities: local.snapshot ? s.commodities : null,
    // `?? null` rather than `?? []`: an older bridge omits the key entirely,
    // and an empty array would claim the feed answered "no sectors".
    sectors: local.snapshot ? (s.sectors ?? null) : null,
    status: local.status,
    display: local.display ?? null,
    phase: s.phase ?? null,
    servedAt: s.servedAt ?? null,
  };
}
