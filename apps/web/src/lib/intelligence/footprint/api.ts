'use client';

import { useMemo, useRef } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { mergeCandles, type FootprintCandleBar, type FootprintSeriesBar } from './rows';

/** Reads the guarded footprint routes. No number here is made up: a failed read leaves the last one standing and says so. */

export type FootprintMinutes = 1 | 5 | 15 | 60;
export interface FootprintChart { key: string; minutes: FootprintMinutes }

export type FootprintSegment = 'NSE' | 'BSE' | 'NSE_FNO' | 'BSE_FNO';
export type FootprintInstrumentKind = 'EQUITY' | 'INDEX_FUT' | 'STOCK_FUT' | 'OPTIDX' | 'OPTSTK';
export type FootprintCoverageState = 'RECORDING' | 'SUBSCRIBED_NO_TICKS' | 'UNSUBSCRIBED_BUDGET' | 'UNAVAILABLE_PROVIDER' | 'MARKET_CLOSED' | 'HIST_ONLY' | 'NOT_COLLECTED';
/** The candle times of the app's charts. */
export type ChartTime = '1m' | '5m' | '15m' | '1H' | '1D' | '1W';

/** Mirrors `FootprintScreenStatus` in services/api/src/footprint/footprint.service.ts. */
export interface FootprintStatus {
  source: string;
  testData: boolean;
  now: number;
  marketOpen: boolean;
  feed: { state: 'connected' | 'connecting' | 'disconnected' | 'auth' | 'unreachable'; since: number | null; reason: string | null };
  storage: { ok: boolean; reason: string | null };
  instruments: {
    key: string;
    exchange: FootprintSegment;
    symbol: string;
    name: string;
    tickSize: number;
    lastTradeAt: number | null;
    instrumentType?: FootprintInstrumentKind;
    underlying?: string;
    expiry?: string;
    strike?: number;
    optionType?: 'CE' | 'PE';
    coverageState?: FootprintCoverageState;
    coverageReason?: string;
  }[];
}

export interface FootprintCoverageResponse {
  source: string;
  now: number;
  marketOpen: boolean;
  budget: {
    limit: number;
    headroom: number;
    usable: number;
    reservedExternal: number;
    subscribedCount: number;
    excludedCount: number;
  };
  totals: {
    discovered: number;
    subscribed: number;
    excluded: number;
    unavailable: number;
    byState: Record<string, number>;
    byType: Record<string, number>;
  };
  matched: number;
  items: {
    key: string;
    exchange: string;
    symbol: string;
    name: string;
    instrumentType: string;
    underlying: string | null;
    expiry: string | null;
    strike: number | null;
    optionType: string | null;
    priorityTier: number | null;
    coverageState: FootprintCoverageState;
    coverageReason: string;
    lastTradeAt: number | null;
    lastPacketAt: number | null;
  }[];
}

/** One instrument and how it stands with its footprint. Mirrors `FootprintStand` of @startova/market-data. */
export interface FootprintStand {
  key: string;
  exchange: FootprintSegment;
  symbol: string;
  name: string;
  tickSize: number;
  instrumentType: FootprintInstrumentKind;
  underlying: string | null;
  expiry: string | null;
  strike: number | null;
  optionType: 'CE' | 'PE' | null;
  collected: boolean;
  /** It is not collected, and opening it would start it. */
  canStart: boolean;
  coverageState: FootprintCoverageState;
  coverageReason: string;
  volume: { exchange: number | null; recorded: number; missed: number };
  lastTradeAt: number | null;
}
/** Mirrors `FootprintOpening` in services/api/src/footprint/footprint.service.ts. */
export interface FootprintOpening extends FootprintStand {
  minutes: FootprintMinutes;
  shorterThanChart: boolean;
  insteadOfIndex: boolean;
  future: { key: string; name: string } | null;
  started: boolean;
  saved: { minutes: number; from: number; to: number } | null;
}
/** What a chart shows: a key, a share or an index, or an option by its expiry, strike and side. */
export interface FootprintAsk { key?: string; symbol?: string; expiry?: string; strike?: number; side?: 'CE' | 'PE' }

/** The state of the source as the candles bring it, without the long list of instruments. */
export type FootprintState = Omit<FootprintStatus, 'instruments'>;
interface BarsAnswer { status: FootprintState; charts: { key: string; timeframe: FootprintMinutes; bars: FootprintSeriesBar[] }[] }

export const chartId = (c: FootprintChart) => `${c.key}:${c.minutes}`;

/** Whether this account sees the view at all. The routes check again on every request. */
export function useFootprintAccess(enabled: boolean) {
  return useQuery({ queryKey: ['intelligence', 'footprint', 'access'], queryFn: () => api('/footprint/access') as Promise<{ available: true } | { available: false; reason: 'subscription' | 'display' | 'off' }>, enabled, staleTime: 60_000, retry: 1 });
}

/** Whether this server has the view at all, for somebody who has no pass yet. Unknown counts as no. */
export function useFootprintOffered(enabled = true) {
  return useQuery({ enabled, queryKey: ['intelligence', 'footprint', 'offered'], queryFn: () => api('/footprint/offered') as Promise<{ offered: boolean }>, staleTime: 5 * 60_000, retry: 1 });
}

export function useFootprintStatus(enabled = true) {
  return useQuery({ queryKey: ['intelligence', 'footprint', 'status'], queryFn: () => api('/footprint/status') as Promise<FootprintStatus>, enabled, staleTime: 60_000, retry: 1 });
}

export function useFootprintCoverage(params: { type?: string; underlying?: string; state?: string; q?: string; limit?: number; offset?: number }, enabled = true) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') qs.set(k, String(v));
  }
  const suffix = qs.size ? `?${qs.toString()}` : '';
  return useQuery({
    queryKey: ['intelligence', 'footprint', 'coverage', suffix],
    queryFn: () => api(`/footprint/coverage${suffix}`) as Promise<FootprintCoverageResponse>,
    enabled,
    staleTime: 15_000,
    retry: 1,
  });
}

const INSTRUMENT = ['intelligence', 'footprint', 'instrument'];

/** An opened instrument as the list of collected ones has it. */
export const inList = (o: FootprintOpening): FootprintStatus['instruments'][number] => ({
  key: o.key, exchange: o.exchange, symbol: o.symbol, name: o.name, tickSize: o.tickSize, lastTradeAt: o.lastTradeAt, instrumentType: o.instrumentType,
  underlying: o.underlying ?? undefined, expiry: o.expiry ?? undefined, strike: o.strike ?? undefined, optionType: o.optionType ?? undefined,
});

/** Takes an instrument into Footprints. The server finds it, and asks for it when it is not collected. */
export function useOpenFootprint() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: FootprintAsk & { time: ChartTime }) => api('/footprint/open', { method: 'POST', body: JSON.stringify(body) }) as Promise<FootprintOpening>,
    onSuccess: (o, { time }) => {
      client.setQueryData([...INSTRUMENT, o.key, time], o);
      // Into the list at once: a chart of something that is not on it would be left out until the next reading.
      if (o.collected) client.setQueryData<FootprintStatus>(['intelligence', 'footprint', 'status'], (list) => (list && !list.instruments.some((i) => i.key === o.key) ? { ...list, instruments: [...list.instruments, inList(o)] } : list));
    },
  });
}

const RESTING: readonly FootprintCoverageState[] = ['RECORDING', 'NOT_COLLECTED', 'UNSUBSCRIBED_BUDGET', 'UNAVAILABLE_PROVIDER'];
/** How one instrument stands. It is asked for again quickly only while its recording is about to begin. */
export function useFootprintInstrument(asked: { key: string; time: ChartTime } | null) {
  return useQuery({
    queryKey: [...INSTRUMENT, asked?.key, asked?.time],
    queryFn: () => api(`/footprint/instrument?key=${encodeURIComponent(asked!.key)}&time=${asked!.time}`) as Promise<FootprintOpening>,
    enabled: asked !== null,
    staleTime: 3_000,
    refetchInterval: (q) => (q.state.data && !RESTING.includes(q.state.data.coverageState) ? 5_000 : 30_000),
    retry: 1,
  });
}

export function useFootprintSearch({ kind, ...params }: { kind: 'SHARE' | 'FUTURE' | 'OPTION'; q?: string; underlying?: string; expiry?: string; strike?: string; side?: string }, enabled = true) {
  const qs = new URLSearchParams({ kind });
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  return useQuery({
    queryKey: ['intelligence', 'footprint', 'search', qs.toString()],
    queryFn: () => api(`/footprint/search?${qs.toString()}`) as Promise<{ matched: number; items: FootprintStand[]; underlyings: string[]; expiries: string[]; strikes: number[] }>,
    enabled,
    // The list of one kind stays while its next answer comes; that of another kind does not.
    placeholderData: (before, last) => (last?.queryKey[3]?.toString().startsWith(`kind=${kind}`) ? before : undefined),
    staleTime: 15_000,
    retry: 1,
  });
}

const LIVE_MS = 2_000;
const CLOSED_MS = 30_000;

/**
 * All charts of the screen in one request every two seconds. After the first load
 * only the newest candles are asked for: the last one is still growing, and the one
 * before it may have got its final trades late.
 */
export function useFootprintBars(charts: readonly FootprintChart[]) {
  const held = useRef(new Map<string, Map<number, FootprintSeriesBar>>());
  const ids = Array.from(new Set(charts.map(chartId))).sort();
  return useQuery({
    queryKey: ['intelligence', 'footprint', 'bars', ids.join(',')],
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
    retry: 1,
    refetchInterval: (q) => (q.state.data && !q.state.data.status.marketOpen ? CLOSED_MS : LIVE_MS),
    queryFn: async () => {
      const ask = ids.map((id) => {
        const times = Array.from(held.current.get(id)?.keys() ?? []);
        const from = times[times.length - 2];
        return from === undefined ? id : `${id}:${from}`;
      });
      const answer = (await api(`/footprint/bars?charts=${encodeURIComponent(ask.join(','))}`)) as BarsAnswer;
      const series: Record<string, FootprintSeriesBar[]> = {};
      for (const c of answer.charts) {
        const id = `${c.key}:${c.timeframe}`;
        const all = new Map(held.current.get(id));
        for (const b of c.bars) all.set(b.time, b);
        held.current.set(id, all);
        series[id] = Array.from(all.values());
      }
      return { status: answer.status, series };
    },
  });
}

/** Normal candles, for the time before the recording. */
export function useFootprintCandles(chart: FootprintChart, enabled = true) {
  return useQuery({
    queryKey: ['intelligence', 'footprint', 'candles', chartId(chart)],
    queryFn: async () => ((await api(`/footprint/candles?key=${encodeURIComponent(chart.key)}&tf=${chart.minutes}`)) as { candles: FootprintCandleBar[] }).candles,
    enabled,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });
}

/**
 * One chart's candles, old and recorded, in time order. A stock that is not recorded brings
 * its own normal candles (`plain`, null while they are read): the recorder knows none of it.
 */
export function useFootprintSeries(chart: FootprintChart, recorded: FootprintSeriesBar[] | undefined, plain?: readonly FootprintCandleBar[] | null) {
  const candles = useFootprintCandles(chart, plain === undefined);
  const bars = useMemo(() => mergeCandles(plain === undefined ? candles.data ?? [] : [...(plain ?? [])], recorded ?? []), [plain, candles.data, recorded]);
  return { bars, waiting: plain === undefined ? candles.isPending || recorded === undefined : plain === null };
}
