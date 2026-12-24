'use client';

import { useCallback, useEffect, useState } from 'react';
import { knownInstrumentMeta, loadInstrumentMeta, type InstrumentMetaState } from '@/lib/orders/instrument-meta';

const LOADING: InstrumentMetaState = { status: 'loading', meta: null };

/**
 * Exchange-defined contract metadata (lot size, tick size) for a symbol,
 * from the live Dhan scrip master via the bridge's `/instrument` route.
 *
 * Lot size is market-dependent and must never be hardcoded: NIFTY options
 * trade in 65s, SENSEX in 20s, BAJAJ-AUTO in 75s, ADANIPOWER in 3550s, and
 * cash equity in 1s. The order ticket validates quantity against whichever
 * applies to what's actually being traded.
 *
 * `loading` always ends: see the time limit in `instrument-meta.ts`.
 */
export function useInstrumentMeta(symbol: string | undefined): InstrumentMetaState & { retry: () => void } {
  // Always start at `loading`, never from the kept answers. They are empty
  // during SSR but often already warm on the client (a previous page filled
  // them), so seeding initial state from them made the first client render
  // disagree with the server HTML: React's hydration error. The effect below
  // reads them on mount, so a warm value still appears immediately.
  const [state, setState] = useState<InstrumentMetaState>(LOADING);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!symbol) {
      setState(LOADING);
      return;
    }
    let cancelled = false;
    setState(knownInstrumentMeta(symbol));
    loadInstrumentMeta(symbol).then((result) => {
      if (!cancelled) setState(result);
    });
    return () => {
      cancelled = true;
    };
  }, [symbol, attempt]);

  return { ...state, retry };
}
