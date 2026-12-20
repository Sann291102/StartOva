'use client';

import type { DhanLiveQuote, DhanLiveSnapshot } from '@/lib/dhanLiveFeed';
import { subscribeDhanFeed } from '@/lib/hooks/useDhanLiveFeed';

export type QuoteSubscriber = (quote: DhanLiveQuote, marketOpen: boolean) => void;

/**
 * Ref-counted pub/sub fan-out over StartOva's existing singleton
 * `EventSource('/feed/stream')` in `useDhanLiveFeed.ts`.
 *
 * Mounting 3 Vela charts on `/sentinel` or a multi-chart grid opens ONE
 * `/feed/stream` SSE connection total — never blowing past the browser's
 * 6-connections-per-origin limit.
 */

const bySymbol = new Map<string, Set<QuoteSubscriber>>();
let unsubFeed: (() => void) | null = null;

function findQuote(snapshot: DhanLiveSnapshot, symbol: string): DhanLiveQuote | undefined {
  return (
    snapshot.indices.find((q) => q.symbol === symbol) ??
    snapshot.stocks.find((q) => q.symbol === symbol) ??
    snapshot.etfs.find((q) => q.symbol === symbol) ??
    snapshot.commodities.find((q) => q.symbol === symbol) ??
    snapshot.sectors?.find((q) => q.symbol === symbol)
  );
}

function handleSnapshot(snapshot: DhanLiveSnapshot | null): void {
  if (!snapshot) return;
  Array.from(bySymbol.entries()).forEach(([symbol, listeners]) => {
    if (listeners.size === 0) return;
    const q = findQuote(snapshot, symbol);
    if (!q) return;
    Array.from(listeners).forEach((cb) => {
      try {
        cb(q, snapshot.marketOpen);
      } catch {
        // Isolate subscriber errors so sibling charts keep receiving live ticks.
      }
    });
  });
}

export function subscribeQuote(symbol: string, cb: QuoteSubscriber): () => void {
  const key = symbol.trim().toUpperCase();
  let listeners = bySymbol.get(key);
  if (!listeners) {
    listeners = new Set();
    bySymbol.set(key, listeners);
  }
  listeners.add(cb);

  if (!unsubFeed) {
    unsubFeed = subscribeDhanFeed((s) => handleSnapshot(s.snapshot));
  }

  return () => {
    const set = bySymbol.get(key);
    if (!set) return;
    set.delete(cb);
    if (set.size === 0) bySymbol.delete(key);
    if (bySymbol.size === 0 && unsubFeed) {
      unsubFeed();
      unsubFeed = null;
    }
  };
}
