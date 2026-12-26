'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ApiError, api } from '@/lib/api';
import { usePrices } from '@/lib/hooks/usePrices';
import { intelligenceKeys } from '@/lib/intelligence/api';
import { liveInterval } from '@/lib/intelligence/live';
import type { StageBlocksResponse, StockBlocks } from '@/lib/intelligence/stage/blocks';
import { dayOf } from '@/lib/intelligence/stage/day';
import type { StageBar, StageStock } from '@/lib/intelligence/stage/model';
import { mergeStage, type StageCandlesResponse, type StageResponse } from '@/lib/intelligence/stage/response';

/** Candles close every five minutes; a finished pass also asks for a new read through the live stream. */
const READ_MS = 60_000;
/** Prices move several times a second. The picture follows them in steps a person can read. */
const STEP_MS = 2_000;

/** The newest value, at most once every `ms`; the first one at once. */
function useCalm<T>(value: T, ms: number): T {
  const [shown, setShown] = useState(value);
  const at = useRef(0);
  useEffect(() => {
    const left = at.current + ms - Date.now();
    const show = () => { at.current = Date.now(); setShown(value); };
    if (left <= 0) { show(); return; }
    const t = setTimeout(show, left);
    return () => clearTimeout(t);
  }, [value, ms]);
  return shown;
}

/** Every ranked stock with its day so far, from the guarded route, with live prices of the same session on top. */
export function useStageDay(on: boolean) {
  const feed = usePrices();
  const quotes = useCalm(feed.stocks, STEP_MS);
  const q = useQuery({
    queryKey: intelligenceKeys.stage,
    queryFn: () => api('/workstation/stage') as Promise<StageResponse>,
    refetchInterval: liveInterval(READ_MS),
    enabled: on,
    retry: (n, err) => n < 1 && !(err instanceof ApiError && err.status < 500),
  });
  const res = q.data ?? null;
  const ok = res?.status === 'ok' ? res : null;
  const stocks: StageStock[] = useMemo(() => mergeStage(res ?? undefined, undefined, quotes), [res, quotes]);
  const day = useMemo(() => dayOf(stocks, !!ok?.marketOpen && !!ok.sessionLive), [stocks, ok?.marketOpen, ok?.sessionLive]);
  return { q, res, ok, day };
}
export type StageRead = ReturnType<typeof useStageDay>;

export interface BlocksRead { state: 'loading' | 'error' | 'ok'; of: ReadonlyMap<string, StockBlocks> }
const NO_BLOCKS: ReadonlyMap<string, StockBlocks> = new Map();
/** The order block of every stock, read once for the whole picture, so that a window opens at once. */
export function useStageBlocks(on: boolean): BlocksRead {
  const q = useQuery({
    queryKey: intelligenceKeys.stageBlocks,
    queryFn: () => api('/workstation/stage/blocks') as Promise<StageBlocksResponse>,
    enabled: on,
    refetchInterval: liveInterval(READ_MS),
    retry: 1,
  });
  return useMemo(() => {
    const of = q.data?.status === 'ok' ? new Map(q.data.stocks.map((s) => [s.symbol, s])) : NO_BLOCKS;
    return { state: q.data ? 'ok' : q.isError ? 'error' : 'loading', of };
  }, [q.data, q.isError]);
}

const EMPTY = new Map<string, StageBar[]>();
/** The day's candles of a few stocks. The stage shows six at a time, the page of one stock one. */
export const useStageBars = (symbols: readonly string[], on: boolean): Map<string, StageBar[]> => useStageBarsRead(symbols, on).bars;

/** The same, and whether the first answer is still to come. */
export function useStageBarsRead(symbols: readonly string[], on: boolean): { bars: Map<string, StageBar[]>; waiting: boolean } {
  const wanted = useCalm([...symbols].sort().join(), 180);
  const q = useQuery({
    queryKey: intelligenceKeys.stageCandles(wanted),
    queryFn: () => api(`/workstation/stage/candles?symbols=${encodeURIComponent(wanted)}`) as Promise<StageCandlesResponse>,
    enabled: on && wanted !== '',
    refetchInterval: liveInterval(READ_MS),
    placeholderData: keepPreviousData,
    retry: 1,
  });
  const bars = useMemo(() => {
    if (q.data?.status !== 'ok') return EMPTY;
    return new Map(q.data.stocks.map((s) => {
      const open = Date.parse(`${s.session}T09:15:00+05:30`);
      return [s.symbol, s.bars.map(([slot, o, h, l, c, v]) => ({ t: open + slot! * 300_000, o: o!, h: h!, l: l!, c: c!, v: v! }))];
    }));
  }, [q.data]);
  return { bars, waiting: on && symbols.length > 0 && (q.isPending || q.isPlaceholderData) };
}
