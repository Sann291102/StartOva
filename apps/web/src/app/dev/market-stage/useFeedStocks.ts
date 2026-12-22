'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { pathOf, pctFrom, profileOf, sessionBars, type StageBar, type StageStock } from '@/lib/intelligence/stage/model';

/** Old names the bridge keeps beside the current ones; the same company would appear twice. Mirrors market-intel.ts. */
const LEGACY_ALIASES = new Set(['ZOMATO', 'TATAMOTORS']);

export interface HistoryState {
  status: 'loading' | 'ready' | 'unavailable';
  read: number;
  missing: number;
  reason: string | null;
}

/**
 * Real stocks for the bench. Quotes come from the shared feed connection.
 * Candles are read from the bridge one stock at a time, two in flight: fine
 * for one person on a bench, and exactly what the product must not do (phase 2
 * serves them from the scan instead). A login fault stops the read at once.
 */
export function useFeedStocks(enabled: boolean): { stocks: StageStock[]; ticked: string[]; session: string | null; status: string; excluded: number; history: HistoryState } {
  const feed = useDhanLiveFeed();
  const [bars, setBars] = useState<Map<string, StageBar[]>>(new Map());
  const [history, setHistory] = useState<HistoryState>({ status: 'loading', read: 0, missing: 0, reason: null });
  const seen = useRef(new Map<string, number>());

  const rows = useMemo(() => (enabled ? (feed.stocks ?? []).filter((q) => !LEGACY_ALIASES.has(q.symbol)) : []), [enabled, feed.stocks]);
  const session = useMemo(() => rows.reduce<string | null>((m, q) => (q.session && (!m || q.session > m) ? q.session : m), null), [rows]);
  const symbols = rows.map((q) => q.symbol).join(',');

  useEffect(() => {
    if (!enabled || !session || !symbols) return;
    let stop = false;
    const list = symbols.split(',');
    const out = new Map<string, StageBar[]>();
    let next = 0;
    let missing = 0;
    const work = async () => {
      while (!stop && next < list.length) {
        const symbol = list[next++];
        try {
          const res = await fetch(`/feed/candles?symbol=${encodeURIComponent(symbol)}&interval=5m&days=8`);
          const body = (await res.json()) as { candles?: Array<Record<string, unknown>>; fault?: string; needsOperator?: boolean };
          if (stop) return;
          if (body.fault === 'auth' || body.needsOperator) {
            stop = true;
            setHistory({ status: 'unavailable', read: out.size, missing: list.length - out.size, reason: 'the Dhan login has expired' });
            return;
          }
          const parsed = (body.candles ?? [])
            .map((c) => ({ t: Number(new Date(c.timestamp as number)), o: Number(c.open), h: Number(c.high), l: Number(c.low), c: Number(c.close), v: Number(c.volume ?? 0) }))
            .filter((b) => Object.values(b).every(Number.isFinite));
          const today = sessionBars(parsed, session, Date.now());
          if (today.length) out.set(symbol, today);
          else missing++;
        } catch {
          missing++;
        }
        if (!stop) setHistory({ status: 'loading', read: out.size, missing, reason: null });
      }
    };
    void Promise.all([work(), work()]).then(() => {
      if (stop) return;
      setBars(out);
      setHistory({ status: out.size ? 'ready' : 'unavailable', read: out.size, missing, reason: out.size ? null : 'the feed returned no candles' });
    });
    return () => {
      stop = true;
    };
  }, [enabled, session, symbols]);

  const series = useMemo(() => {
    const prev = new Map(rows.map((q) => [q.symbol, q.previousClose]));
    return new Map(Array.from(bars).map(([symbol, b]) => [symbol, { bars: b, path: pathOf(b, prev.get(symbol) ?? NaN), profile: profileOf(b) }]));
    // Rebuilt only when candles arrive: the previous close does not move inside a session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars]);

  const built = useMemo(() => {
    const ticked: string[] = [];
    let excluded = 0;
    const stocks = rows.flatMap((q): StageStock[] => {
      // Nothing is filled in: a stock without a price, a previous close or this session's quote is counted out.
      if (!q.ltp || !q.previousClose || q.session !== session) {
        excluded++;
        return [];
      }
      const old = seen.current.get(q.symbol);
      if (old !== undefined && old !== q.ltp) ticked.push(q.symbol);
      seen.current.set(q.symbol, q.ltp);
      const s = series.get(q.symbol);
      return [{
        symbol: q.symbol, name: q.displayName ?? q.symbol, ltp: q.ltp, previousClose: q.previousClose,
        open: q.open || null, high: q.high || null, low: q.low || null, pct: pctFrom(q.previousClose, q.ltp),
        path: s?.path ?? null, bars: s?.bars ?? null, profile: s?.profile ?? null, state: null, checks: null,
      }];
    });
    return { stocks, ticked, excluded };
  }, [rows, session, series]);

  return { ...built, session, status: feed.status, history };
}
