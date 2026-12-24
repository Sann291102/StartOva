'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ApiError, api } from '@/lib/api';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { intelligenceKeys } from '../api';
import { liveInterval } from '../live';
import { mergeStage, type StageCandlesResponse, type StageResponse } from './response';
import type { StageStock } from './model';

/** New candles arrive every five minutes; a finished pass also triggers a re-read through the live stream. */
const STAGE_POLL_MS = 60_000;
/** Scrolling moves through ranks quickly; candles are read for where it comes to rest. */
const CARDS_SETTLE_MS = 180;

/**
 * The market stage's data: paths, volume shapes and setup states from the
 * guarded API route, with live prices from the shared feed connection on top.
 * Candles are read only for the stocks on large cards.
 */
export function useStage(enabled: boolean, cards: readonly string[]) {
  const feed = useDhanLiveFeed();
  const stage = useQuery({
    queryKey: intelligenceKeys.stage,
    queryFn: () => api('/workstation/stage') as Promise<StageResponse>,
    refetchInterval: liveInterval(STAGE_POLL_MS),
    enabled,
    retry: (n, err) => n < 1 && !(err instanceof ApiError && err.status < 500),
  });

  const wanted = cards.join(',');
  const [settled, setSettled] = useState(wanted);
  useEffect(() => {
    const t = setTimeout(() => setSettled(wanted), CARDS_SETTLE_MS);
    return () => clearTimeout(t);
  }, [wanted]);
  const candles = useQuery({
    queryKey: intelligenceKeys.stageCandles(settled),
    queryFn: () => api(`/workstation/stage/candles?symbols=${encodeURIComponent(settled)}`) as Promise<StageCandlesResponse>,
    enabled: enabled && settled !== '' && stage.data?.status === 'ok',
    refetchInterval: liveInterval(STAGE_POLL_MS),
    placeholderData: keepPreviousData,
    retry: 1,
  });

  const stocks = useMemo(() => mergeStage(stage.data, candles.data, feed.stocks), [stage.data, candles.data, feed.stocks]);

  const seen = useRef(new Map<string, number>());
  const ticked = useMemo(() => {
    const out = stocks.filter((s: StageStock) => seen.current.has(s.symbol) && seen.current.get(s.symbol) !== s.ltp).map((s) => s.symbol);
    seen.current = new Map(stocks.map((s) => [s.symbol, s.ltp]));
    return out;
  }, [stocks]);

  return { response: stage.data ?? null, error: stage.error, loading: stage.isPending && enabled, stocks, ticked, feedStatus: feed.status };
}
