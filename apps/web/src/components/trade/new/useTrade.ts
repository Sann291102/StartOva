'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchDhanExpiryList, type DhanLiveQuote, type DhanOptionChain } from '@/lib/dhanLiveFeed';
import { useCandles } from '@/lib/hooks/useCandles';
import { usePrices } from '@/lib/hooks/usePrices';
import { instrumentBySymbol } from '@/lib/instruments/catalog';
import { subscribeChain } from '@/lib/live/optionChainStore';
import { freshnessOf, useFreshness, type Freshness } from '@/lib/markets/useFreshness';
import { eachOnce, known } from '@/lib/markets/stocks';
import { formatExpiryLabel } from '@/lib/options/expiry';
import { qk } from '@/lib/query/keys';
import { HEADLINE_INDICES } from '@/lib/reference/instruments';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { openTime, useWorkspaceStore } from '@/lib/store/workspaceStore';
import { getDayStats } from '@/lib/trade/dayStats';
import { chainRows, type ChainRow } from '@/lib/trade/chain';

export interface Instrument {
  symbol: string;
  name: string;
  venue: string | null;
  quote: DhanLiveQuote | undefined;
  price: number | null;
  changePct: number | null;
  fresh: Freshness;
  day: { open: number | null; high: number | null; low: number | null; before: number | null; volume: number | null };
  year: { high: number; low: number } | null;
}

/** The instrument of the page, from the shared feed. A figure without a source stays null. */
export function useInstrument(symbol: string): Instrument {
  const { quotes, stocks, etfs, commodities } = usePrices();
  const feed = useFreshness();
  const quote = [...(quotes ?? []), ...eachOnce(stocks), ...(etfs ?? []), ...(commodities ?? [])].find((q) => q.symbol === symbol) ?? stocks?.find((q) => q.symbol === symbol);
  const { candles } = useCandles(symbol, '1d', 365);
  return useMemo(() => {
    const ref = instrumentBySymbol(symbol);
    const price = known(quote?.ltp) ? quote.ltp : null;
    const bars = candles ?? [];
    const days = getDayStats(bars);
    // Before the feed has a figure of today, the last daily candle has it.
    const pick = (a: number | null | undefined, b: number | undefined) => (known(a) && a > 0 ? a : price === null ? null : (b ?? null));
    return {
      symbol,
      name: HEADLINE_INDICES.find((i) => i.symbol === symbol)?.name ?? ref?.displayName ?? quote?.displayName ?? symbol,
      venue: ref?.venue ?? null,
      quote,
      price,
      changePct: price === null ? null : (quote?.changePct ?? null),
      fresh: freshnessOf(feed, quote),
      day: { open: pick(quote?.open, days?.today.open), high: pick(quote?.high, days?.today.high), low: pick(quote?.low, days?.today.low), before: pick(quote?.previousClose, days?.prev.close), volume: known(quote?.volume) && quote.volume > 0 ? quote.volume : null },
      year: bars.length >= 200 ? { high: Math.max(...bars.map((b) => b.high)), low: Math.min(...bars.map((b) => b.low)) } : null,
    };
    // `feed` is a new object with every price; its parts decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, quote, candles, feed.state, feed.at?.getTime()]);
}

/** The near expiries of the exchange's own list. Empty when there is none; null while it is asked. */
export function useExpiries(symbol: string, on = true) {
  const q = useQuery({ queryKey: qk.optionChain.expiries(symbol), queryFn: () => fetchDhanExpiryList(symbol), staleTime: 60 * 60_000, enabled: on, retry: 1 });
  const list = useMemo(() => q.data?.map((iso) => ({ iso, label: formatExpiryLabel(iso) })) ?? null, [q.data]);
  return { list, failed: q.isError, retry: () => void q.refetch(), busy: q.isFetching };
}

/** One expiry of the chain, from the store every reader shares, so one strike has one price on the whole page. */
export function useChain(symbol: string, expiry: string | null) {
  const [state, setState] = useState<{ key: string; chain: DhanOptionChain | null; answered: boolean }>({ key: '', chain: null, answered: false });
  const key = `${symbol}|${expiry}`;
  useEffect(() => {
    if (!expiry) return;
    return subscribeChain(symbol, expiry, (chain, answered) => setState({ key: `${symbol}|${expiry}`, chain, answered }));
  }, [symbol, expiry]);
  // The answer to another question is no answer, also when the exchange served another expiry.
  const mine = expiry !== null && state.key === key;
  const right = mine && (state.chain?.resolvedExpiry == null || state.chain.resolvedExpiry === expiry);
  const chain = right ? state.chain : null;
  const rows: ChainRow[] = useMemo(() => chainRows(chain), [chain]);
  return { rows, spot: chain?.spot ?? null, waiting: expiry !== null && (!mine || !state.answered) && rows.length === 0 };
}

const SAVE_AFTER_MS = 900;
/**
 * The layout comes from the account when the person arrives and goes back to it
 * after a change. Without an account it stays in this browser.
 */
export function useKeepLayout() {
  const loaded = useSettingsStore((s) => s.loaded);
  const layout = useWorkspaceStore((s) => s.tradeLayout);
  const time = useWorkspaceStore(openTime);
  const known = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded) { known.current = null; return; }
    const saved = useSettingsStore.getState().prefs.layout.trade;
    const now = { ...layout, time };
    if (known.current === null) {
      known.current = JSON.stringify(saved ?? now);
      if (saved && JSON.stringify(now) !== known.current) {
        const { time: at, ...rest } = saved;
        const s = useWorkspaceStore.getState();
        s.setTradeLayout(rest);
        s.setChartTimeframe(at as typeof time);
      }
      return;
    }
    const text = JSON.stringify(now);
    if (text === known.current) return;
    const t = setTimeout(() => {
      known.current = text;
      void useSettingsStore.getState().replace('layout', { trade: now });
    }, SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [loaded, layout, time]);
}
