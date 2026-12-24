'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Badge, cn } from '@startova/ui';
import { qk } from '@/lib/query/keys';
import { fmt, fmtPrice, pct, NO_VALUE } from '@/lib/format';
import { type Greeks } from '@/lib/black-scholes';
import { useFollowedContracts } from '@/lib/query/useFollowedContracts';
import { useTradeBasketStore, useHydrateTradeBasket, contractKeyOf, type ContractKey } from '@/lib/store/tradeBasketStore';
import { formatExpiryLabel } from '@/lib/options/expiry';
import { fetchDhanExpiryList, type DhanOptionChain, type DhanOptionStrike } from '@/lib/dhanLiveFeed';
import { subscribeChain } from '@/lib/live/optionChainStore';
import { TradeIcon, SparkleIcon, BookmarkIcon, LayersIcon } from '@/components/shell/icons';
import { QuickActionsDock, type QuickAction } from './QuickActionsDock';
import { ContractAnalysisDrawer, type ContractAnalysisData } from './ContractAnalysisDrawer';

/** How many near-term expiries the tab row offers. Every strike Dhan returns
 *  is shown, so a trader can scroll to far OTM strikes for hedges and spreads. */
const MAX_EXPIRY_TABS = 8;

/**
 * One strike of the live chain. A leg Dhan did not return (no CE or no PE at
 * this strike), or a value it did not carry, is null and renders as "—": a
 * missing price is never shown as 0.00 (audit P0, 2026-12-22).
 */
interface Row {
  strike: number;
  callOi: number | null;
  callOiChangePct: number | null;
  callVolume: number | null;
  callLtp: number | null;
  callLtpChangePct: number | null;
  putOi: number | null;
  putOiChangePct: number | null;
  putVolume: number | null;
  putLtp: number | null;
  putLtpChangePct: number | null;
  /** Average of the legs' own IVs; null when Dhan gave neither. */
  ivPct: number | null;
  /** Dhan's own per-leg Greeks; null when it did not send them. */
  callGreeks: Greeks | null;
  putGreeks: Greeks | null;
}

/** A leg's LTP change vs its previous close; null when there is no previous close. */
function legChangePct(ltp: number, previousClose: number): number | null {
  return previousClose ? ((ltp - previousClose) / previousClose) * 100 : null;
}

function oiChangePct(oi: number, previousOi: number): number | null {
  return previousOi ? ((oi - previousOi) / previousOi) * 100 : null;
}

function toGreeks(leg: DhanOptionStrike['ce']): Greeks | null {
  if (!leg || leg.delta == null) return null;
  return { delta: leg.delta, gamma: leg.gamma ?? 0, theta: leg.theta ?? 0, vega: leg.vega ?? 0 };
}

/** Real Dhan chain -> table rows. Returns ALL strikes so the trader can scroll
 *  to far OTM for hedges and spreads — the table container scrolls vertically. */
function rowsFromLiveChain(chain: DhanOptionChain): Row[] {
  return chain.strikes.map((s) => {
    const ivValues = [s.ce?.iv, s.pe?.iv].filter((v): v is number => v != null && v > 0);
    return {
      strike: s.strike,
      callOi: s.ce ? s.ce.oi : null,
      callOiChangePct: s.ce ? oiChangePct(s.ce.oi, s.ce.previousOi) : null,
      callVolume: s.ce ? s.ce.volume : null,
      callLtp: s.ce ? s.ce.ltp : null,
      callLtpChangePct: s.ce ? legChangePct(s.ce.ltp, s.ce.previousClose) : null,
      putOi: s.pe ? s.pe.oi : null,
      putOiChangePct: s.pe ? oiChangePct(s.pe.oi, s.pe.previousOi) : null,
      putVolume: s.pe ? s.pe.volume : null,
      putLtp: s.pe ? s.pe.ltp : null,
      putLtpChangePct: s.pe ? legChangePct(s.pe.ltp, s.pe.previousClose) : null,
      ivPct: ivValues.length > 0 ? ivValues.reduce((a, v) => a + v, 0) / ivValues.length : null,
      callGreeks: toGreeks(s.ce),
      putGreeks: toGreeks(s.pe),
    };
  });
}

/** Rank the top-4 OI values in a column, matching the reference's "OI 1..4" badges. */
function oiRanks(values: Array<number | null>): Map<number, number> {
  const ranked = values
    .map((v, i) => [v, i] as const)
    .filter((e): e is readonly [number, number] => e[0] != null)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 4);
  const ranks = new Map<number, number>();
  ranked.forEach(([, i], rank) => ranks.set(i, rank + 1));
  return ranks;
}

function ChangeCell({ value }: { value: number | null }) {
  if (value == null) return <span className="text-[9.5px] text-faint">{NO_VALUE}</span>;
  return <span className={cn('text-[9.5px]', value >= 0 ? 'text-up' : 'text-down')}>({pct(value)})</span>;
}

interface OptionChainTabProps {
  /** Underlying symbol this chain belongs to — carried into contract nav
   *  links (Chart/Buy/Sell). Also picks the strike interval (strikeStepFor)
   *  and, with spotPrice, where the ladder is centered. */
  underlyingSymbol?: string;
  /** Real spot (Dhan LTP) when the caller has one — see ChartPanel, which
   *  passes its own already-live-aware `q.ltp`. Used only when the chain
   *  itself carries no spot; with neither, no strike is marked ATM. */
  spotPrice?: number;
  initialExpiryLabel?: string;
  /** Called the moment the user acts on a contract (Open chart / Buy / Sell),
   *  so the host (ChartPanel) can switch to its Charts view immediately —
   *  even when re-selecting the same strike, where the URL is unchanged and
   *  the router push is a no-op, so nothing would otherwise "open". */
  onOpenChart?: () => void;
}

interface ExpiryOption {
  label: string;
  /** Real ISO date from Dhan's expiry list. */
  iso: string;
}

export function OptionChainTab({ underlyingSymbol = 'NIFTY', spotPrice, initialExpiryLabel, onOpenChart }: OptionChainTabProps) {
  useHydrateTradeBasket();
  const router = useRouter();
  const followed = useFollowedContracts();
  const strategyLegs = useTradeBasketStore((s) => s.strategyLegs);
  const toggleStrategy = useTradeBasketStore((s) => s.toggleStrategy);

  // Real expiry dates from Dhan's Option Chain API (bridge's
  // /optionchain/expirylist route) — null while loading/not-yet-known,
  // [] once confirmed there are none (ETF/commodity, or unreachable). There is
  // no invented fallback table: without real expiries the tab says the chain
  // is unavailable (audit P0, 2026-12-22).
  const [expiryIdx, setExpiryIdx] = useState(0);
  const [chain, setChain] = useState<DhanOptionChain | null>(null);
  /** True from asking for an expiry's chain until the store answers. */
  const [chainLoading, setChainLoading] = useState(false);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<ContractAnalysisData | null>(null);

  // Shares the cached expiry list with Sentinel's `useExpiries` and the
  // ApplyStrategy dialog. It also gives the request a failure path it did not
  // have: the previous `.then()` carried no `.catch`, so a rejected list was an
  // unhandled promise rejection that left `liveExpiries` null forever.
  const expiryQuery = useQuery({
    queryKey: qk.optionChain.expiries(underlyingSymbol),
    queryFn: () => fetchDhanExpiryList(underlyingSymbol),
    staleTime: 60 * 60 * 1000,
  });

  const liveExpiries: ExpiryOption[] | null = useMemo(() => {
    if (!expiryQuery.data) return expiryQuery.isError ? [] : null;
    // Dhan's expiry list runs years out (monthly/yearly contracts beyond the
    // weeklies) — the tab row only needs the near-term ones a trader actually
    // picks from.
    return expiryQuery.data
      .slice(0, MAX_EXPIRY_TABS)
      .map((iso) => ({ label: formatExpiryLabel(iso), iso }));
  }, [expiryQuery.data, expiryQuery.isError]);

  useEffect(() => {
    if (!liveExpiries || liveExpiries.length === 0) return;
    const found = initialExpiryLabel ? liveExpiries.findIndex((e) => e.label === initialExpiryLabel) : -1;
    setExpiryIdx(found >= 0 ? found : 0);
    // initialExpiryLabel is only meant to apply on first resolve for a symbol
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [underlyingSymbol, liveExpiries]);

  const expiries: ExpiryOption[] = liveExpiries ?? [];
  const expiry: ExpiryOption | null = expiries[expiryIdx] ?? expiries[0] ?? null;
  const expiryIso = expiry?.iso ?? null;
  const expiryLabel = expiry?.label ?? '';

  /**
   * Real chain data for the selected underlying + expiry.
   *
   * Read through the shared store rather than a private interval. This table,
   * the contract chart's premium and an open position's mark in the blotter
   * all want this exact series at the same moment; on three separate timers
   * they showed three prices for one strike, each a second or two apart. One
   * subscription means one fetch and one number. See lib/live/optionChainStore.
   */
  useEffect(() => {
    if (!expiryIso) {
      setChain(null);
      setChainLoading(false);
      return;
    }
    setChainLoading(true);
    return subscribeChain(underlyingSymbol, expiryIso, (data, settled) => {
      // A settled null is the bridge saying it has no chain for this series.
      // Clearing shows the "no live chain" notice — holding the last good
      // chain instead would leave the previous expiry's prices sitting under
      // the new expiry's tab.
      if (data || settled) {
        setChain(data);
        setChainLoading(false);
      }
    });
  }, [underlyingSymbol, expiryIso]);

  const live = chain != null && chain.strikes.length > 0;
  const SPOT: number | null = chain?.spot ?? spotPrice ?? null;

  const ROWS = useMemo(() => (live ? rowsFromLiveChain(chain!) : []), [live, chain]);

  // Find the two strikes that bracket the current spot price.
  // E.g. if spot = 24624.65 with 50-step, highlight both 24600 and 24650.
  const atmStrikes = useMemo(() => {
    const set = new Set<number>();
    if (ROWS.length === 0 || SPOT == null) return set;
    // Strike just below (or equal) spot
    const below = [...ROWS].reverse().find((r) => r.strike <= SPOT);
    // Strike just above (or equal) spot
    const above = ROWS.find((r) => r.strike >= SPOT);
    if (below) set.add(below.strike);
    if (above) set.add(above.strike);
    // If spot lands exactly on a strike, only that one will be in the set
    return set;
  }, [ROWS, SPOT]);

  // The "primary" ATM strike used for scroll targeting — the one closest to spot
  const primaryAtmStrike = useMemo(
    () =>
      SPOT == null
        ? undefined
        : ROWS.reduce((closest, r) => (Math.abs(r.strike - SPOT) < Math.abs(closest.strike - SPOT) ? r : closest), ROWS[0])?.strike,
    [ROWS, SPOT],
  );

  // Average over the strikes that carry an IV; null when none does.
  const AVG_IV = useMemo(() => {
    const ivs = ROWS.map((r) => r.ivPct).filter((v): v is number => v != null);
    return ivs.length > 0 ? ivs.reduce((a, v) => a + v, 0) / ivs.length : null;
  }, [ROWS]);
  const callOiRanks = useMemo(() => oiRanks(ROWS.map((r) => r.callOi)), [ROWS]);
  const putOiRanks = useMemo(() => oiRanks(ROWS.map((r) => r.putOi)), [ROWS]);

  // Auto-scroll the ATM row into the center of the viewport, but ONLY when:
  //  - the component first renders with data
  //  - the expiry tab changes
  //  - the ATM strike itself shifts (spot moved far enough to change which strike is closest)
  // This avoids fighting user scrolling on every 3s data poll.
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const atmRowRef = useRef<HTMLTableRowElement>(null);
  const lastScrolledAtmRef = useRef<string | null>(null);
  useEffect(() => {
    const scrollKey = `${expiryLabel}:${primaryAtmStrike}`;
    if (scrollKey === lastScrolledAtmRef.current) return; // ATM hasn't changed — don't scroll

    // Double-rAF: first rAF fires after React commits the DOM (refs are set),
    // second rAF fires after the browser has completed layout of those new rows.
    // This guarantees the ATM row element exists and has its final position.
    const frame1 = requestAnimationFrame(() => {
      const frame2 = requestAnimationFrame(() => {
        const row = atmRowRef.current;
        const container = tableContainerRef.current;
        if (!row || !container) return;
        lastScrolledAtmRef.current = scrollKey;

        // Calculate where the row is relative to the container's scroll viewport,
        // then scroll so the row is centered vertically in the container.
        const rowRect = row.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const rowMiddle = rowRect.top + rowRect.height / 2;
        const containerMiddle = containerRect.top + containerRect.height / 2;
        const scrollOffset = rowMiddle - containerMiddle;
        container.scrollTop = container.scrollTop + scrollOffset;
      });
      cleanupRef = frame2;
    });
    let cleanupRef = frame1;
    return () => cancelAnimationFrame(cleanupRef);
  }, [ROWS, primaryAtmStrike, expiryLabel]);

  // A leg Dhan did not return holds no open interest, so it adds nothing.
  const totalCallOi = ROWS.reduce((a, r) => a + (r.callOi ?? 0), 0);
  const totalPutOi = ROWS.reduce((a, r) => a + (r.putOi ?? 0), 0);
  const pcr: number | null = totalCallOi > 0 ? totalPutOi / totalCallOi : null;

  function contractKey(strike: number, optionType: 'CE' | 'PE'): ContractKey {
    return { underlying: underlyingSymbol, strike, optionType, expiryLabel };
  }

  function navigateToContract(strike: number, optionType: 'CE' | 'PE', action?: 'buy' | 'sell') {
    // Switch the host to the chart right away — covers re-selecting the same
    // strike, where the query string doesn't change and router.push is a no-op.
    onOpenChart?.();
    const params = new URLSearchParams({
      symbol: underlyingSymbol,
      strike: String(strike),
      type: optionType,
      // The real ISO date, so the /trade page resolves the same series.
      expiry: expiryIso ?? '',
    });
    if (action) params.set('action', action);
    router.push(`/trade?${params.toString()}`);
  }

  function actionsFor(strike: number, optionType: 'CE' | 'PE', ltp: number, ltpChangePct: number | null, ivPct: number | null): QuickAction[] {
    const key = contractKey(strike, optionType);
    const leg = { underlying: underlyingSymbol, strike, optionType, expiry: expiryIso ?? expiryLabel };
    const inWatchlist = followed.has(leg);
    const inStrategy = strategyLegs.some((w) => contractKeyOf(w) === contractKeyOf(key));
    const row = ROWS.find((r) => r.strike === strike);
    // Analysis reads Dhan's own Greeks and IV. Without them it is not offered,
    // rather than run on an estimate presented as the contract's own numbers.
    const greeks = (optionType === 'CE' ? row?.callGreeks : row?.putGreeks) ?? null;
    const oi = row ? (optionType === 'CE' ? row.callOi : row.putOi) : null;
    const volume = row ? (optionType === 'CE' ? row.callVolume : row.putVolume) : null;
    const canAnalyse = row != null && greeks != null && ivPct != null && AVG_IV != null && ltpChangePct != null && oi != null && volume != null;
    const actions: QuickAction[] = [
      { key: 'buy', label: 'Buy', icon: <span className="text-[10px] font-bold">B</span>, tone: 'up', onClick: () => navigateToContract(strike, optionType, 'buy') },
      { key: 'sell', label: 'Sell', icon: <span className="text-[10px] font-bold">S</span>, tone: 'down', onClick: () => navigateToContract(strike, optionType, 'sell') },
      { key: 'chart', label: 'Open chart', icon: <TradeIcon className="h-3 w-3" />, onClick: () => navigateToContract(strike, optionType) },
    ];
    if (canAnalyse) {
      actions.push({
        key: 'analyze',
        label: 'Analyze',
        icon: <SparkleIcon className="h-3 w-3" />,
        tone: 'teal',
        onClick: () => {
          setAnalysis({
            underlying: underlyingSymbol,
            strike,
            optionType,
            expiryLabel,
            ltp,
            ltpChangePct,
            ivPct,
            oi,
            oiChangePct: (optionType === 'CE' ? row.callOiChangePct : row.putOiChangePct) ?? 0,
            volume,
            greeks,
            ivVsAverage: ivPct - AVG_IV,
          });
        },
      });
    }
    actions.push(
      { key: 'watchlist', label: inWatchlist ? 'Remove from watchlist' : 'Add to watchlist', icon: <BookmarkIcon className="h-3 w-3" />, active: inWatchlist, onClick: () => followed.toggle(leg) },
      { key: 'strategy', label: inStrategy ? 'Remove from strategy' : 'Add to strategy', icon: <LayersIcon className="h-3 w-3" />, active: inStrategy, onClick: () => toggleStrategy(key) },
    );
    return actions;
  }

  // Calculate summary metrics matching reference image.png
  const maxCallOiRow = useMemo(
    () => ROWS.filter((r) => r.callOi != null).reduce<Row | undefined>((max, r) => (!max || r.callOi! > max.callOi! ? r : max), undefined),
    [ROWS],
  );
  const maxPutOiRow = useMemo(
    () => ROWS.filter((r) => r.putOi != null).reduce<Row | undefined>((max, r) => (!max || r.putOi! > max.putOi! ? r : max), undefined),
    [ROWS],
  );

  const maxPainStrike = useMemo((): number | null => {
    if (ROWS.length === 0 || totalCallOi + totalPutOi === 0) return null;
    let minLoss = Infinity;
    let bestStrike: number | null = null;
    for (const targetRow of ROWS) {
      const s = targetRow.strike;
      let totalLoss = 0;
      for (const r of ROWS) {
        if (s > r.strike) totalLoss += (s - r.strike) * (r.callOi ?? 0);
        if (s < r.strike) totalLoss += (r.strike - s) * (r.putOi ?? 0);
      }
      if (totalLoss < minLoss) {
        minLoss = totalLoss;
        bestStrike = s;
      }
    }
    return bestStrike;
  }, [ROWS, totalCallOi, totalPutOi]);

  const fmtCr = (val: number) => (val >= 10_000_000 ? `${(val / 10_000_000).toFixed(2)} Cr` : val >= 100_000 ? `${(val / 100_000).toFixed(2)} L` : val.toLocaleString('en-IN'));

  if (!live) {
    // No invented strikes, premiums, OI or Greeks: the tab says what is missing.
    const message =
      liveExpiries === null || chainLoading
        ? `Loading the option chain for ${underlyingSymbol}…`
        : expiries.length === 0
          ? `No live option chain for ${underlyingSymbol} right now. Strikes, premiums and Greeks appear when Dhan's option chain is reachable; nothing is estimated.`
          : `No live chain for ${underlyingSymbol} · ${expiryLabel}. Nothing is estimated.`;
    return (
      <div className="flex flex-1 flex-col space-y-3 p-3">
        {expiries.length > 0 && <ExpiryTabs expiries={expiries} selected={expiryIdx} onSelect={setExpiryIdx} />}
        <p data-testid="option-chain-unavailable" className="rounded-lg bg-card px-3 py-6 text-center text-xs text-muted">
          {message}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col space-y-3 p-3">
      {/* 7 Summary Stat Tiles (reference image.png) */}
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 lg:grid-cols-7">
        <div className="rounded-xl bg-card p-2.5 shadow-sm">
          <div className="text-[10px] font-semibold text-faint">Max Pain</div>
          <div className="mt-0.5 font-mono text-base font-extrabold text-text">{fmtPrice(maxPainStrike)}</div>
        </div>

        <div className="rounded-xl bg-card p-2.5 shadow-sm">
          <div className="flex items-center justify-between text-[10px] font-semibold text-faint">
            <span>Put Call Ratio</span>
            <span>ℹ</span>
          </div>
          <div className="mt-0.5 font-mono text-base font-extrabold text-text">{pcr != null ? pcr.toFixed(2) : NO_VALUE}</div>
          <div className="mt-1 flex h-1 w-full overflow-hidden rounded-full bg-border">
            <div style={{ width: `${pcr != null ? Math.min(100, Math.max(10, pcr * 50)) : 50}%` }} className="bg-up h-full" />
            <div className="flex-1 bg-down h-full" />
          </div>
        </div>

        <div className="rounded-xl bg-card p-2.5 shadow-sm">
          <div className="flex items-center justify-between text-[10px] font-semibold text-faint">
            <span>PCR (OI)</span>
            <span>ℹ</span>
          </div>
          <div className="mt-0.5 font-mono text-base font-extrabold text-text">{pcr != null ? pcr.toFixed(2) : NO_VALUE}</div>
        </div>

        <div className="rounded-xl bg-card p-2.5 shadow-sm">
          <div className="text-[10px] font-semibold text-faint">Spot Price</div>
          <div className="mt-0.5 font-mono text-base font-extrabold text-text">{fmtPrice(SPOT)}</div>
        </div>

        <div className="rounded-xl bg-card p-2.5 shadow-sm">
          <div className="text-[10px] font-semibold text-faint">IV</div>
          <div className="mt-0.5 font-mono text-base font-extrabold text-text">{AVG_IV != null ? `${AVG_IV.toFixed(2)}%` : NO_VALUE}</div>
        </div>

        <div className="rounded-xl bg-card p-2.5 shadow-sm">
          <div className="text-[10px] font-semibold text-faint">Max OI (Call)</div>
          <div className="mt-0.5 font-mono text-base font-extrabold text-text">{maxCallOiRow ? fmtCr(maxCallOiRow.callOi!) : NO_VALUE}</div>
          <div className="text-[10px] text-faint">{maxCallOiRow ? `@ ${maxCallOiRow.strike}` : ''}</div>
        </div>

        <div className="rounded-xl bg-card p-2.5 shadow-sm">
          <div className="text-[10px] font-semibold text-faint">Max OI (Put)</div>
          <div className="mt-0.5 font-mono text-base font-extrabold text-text">{maxPutOiRow ? fmtCr(maxPutOiRow.putOi!) : NO_VALUE}</div>
          <div className="text-[10px] text-faint">{maxPutOiRow ? `@ ${maxPutOiRow.strike}` : ''}</div>
        </div>
      </div>

      {/* Controls Bar: Expiries & Strike dropdowns (reference image.png) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-card p-1.5 text-xs">
        <ExpiryTabs expiries={expiries} selected={expiryIdx} onSelect={setExpiryIdx} />

        <div className="flex items-center gap-2 pr-1">
          <select className="rounded-md border border-border/40 bg-bg px-2 py-1 text-xs font-semibold text-text">
            <option>Select Strike ∨</option>
          </select>
          <select className="rounded-md border border-border/40 bg-bg px-2 py-1 text-xs font-semibold text-text">
            <option>ATM ∨</option>
          </select>
        </div>
      </div>

      {/* 10-Column Option Chain Table (reference image.png) */}
      <div ref={tableContainerRef} className="min-w-0 flex-1 overflow-x-auto overflow-y-auto rounded-lg bg-card" style={{ maxHeight: 'calc(100vh - 340px)' }}>
        <table className="w-full min-w-[760px] border-separate border-spacing-0 text-[14px]">
          <thead className="sticky top-0 z-10 bg-card text-faint">
            <tr className="border-b border-border/80 bg-hover/60 text-[13px] uppercase font-extrabold tracking-wider">
              <th colSpan={5} className="py-2 text-center text-up">CALLS</th>
              <th className="py-2 text-center text-text">STRIKE</th>
              <th colSpan={4} className="py-2 text-center text-down">PUTS</th>
            </tr>
            <tr className="border-b border-border text-faint text-[13px]">
              <th className="py-1 pl-2 text-left font-semibold">OI</th>
              <th className="py-1 text-right font-semibold">LTP</th>
              <th className="py-1 text-right font-semibold">Change</th>
              <th className="py-1 text-right font-semibold">IV</th>
              <th className="py-1 text-right pr-2 font-semibold">Delta</th>
              <th className="w-20 py-1 text-center font-bold text-text bg-hover/30">Strike</th>
              <th className="py-1 pl-2 text-left font-semibold">IV</th>
              <th className="py-1 text-left font-semibold">Change</th>
              <th className="py-1 text-left font-semibold">LTP</th>
              <th className="py-1 pr-2 text-right font-semibold">OI</th>
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {ROWS.map((r, rowIdx) => {
              const isAtm = atmStrikes.has(r.strike);
              const isPrimaryAtm = r.strike === primaryAtmStrike;
              const callRank = callOiRanks.get(rowIdx);
              const putRank = putOiRanks.get(rowIdx);
              const callKey = `${r.strike}-CE`;
              const putKey = `${r.strike}-PE`;

              return (
                <tr
                  key={r.strike}
                  ref={isPrimaryAtm ? atmRowRef : undefined}
                  className={cn(
                    'border-b border-border/40 hover:bg-hover/50 transition-colors',
                    isAtm && 'bg-accent-bg/60 font-bold',
                  )}
                >
                  {/* CALLS SIDE: OI | LTP | Change | IV | Delta */}
                  <td className="py-1 pl-2 text-left text-faint">
                    <span className="text-muted">{r.callOi != null ? r.callOi.toLocaleString('en-IN') : NO_VALUE}</span>
                    {callRank && (
                      <Badge tone="warning" className="ml-1 px-1 py-0 text-[8px]">
                        OI{callRank}
                      </Badge>
                    )}
                  </td>
                  <td
                    className="relative py-1 text-right"
                    onMouseEnter={() => setHoverKey(callKey)}
                    onMouseLeave={() => setHoverKey((k) => (k === callKey ? null : k))}
                  >
                    <span className={cn('font-bold', r.callLtp != null ? 'text-up' : 'text-faint')}>{fmtPrice(r.callLtp)}</span>
                    {r.callLtp != null && (
                      <QuickActionsDock visible={hoverKey === callKey} actions={actionsFor(r.strike, 'CE', r.callLtp, r.callLtpChangePct, r.ivPct)} />
                    )}
                  </td>
                  <td className="py-1 text-right">
                    <ChangeCell value={r.callLtpChangePct} />
                  </td>
                  <td className="py-1 text-right text-faint">{r.ivPct != null ? `${r.ivPct.toFixed(1)}%` : NO_VALUE}</td>
                  <td className="py-1 pr-2 text-right text-faint">{r.callGreeks ? r.callGreeks.delta.toFixed(2) : NO_VALUE}</td>

                  {/* STRIKE CENTER */}
                  <td className={cn('py-1 text-center font-bold bg-hover/20 border-x border-border/40', isAtm ? 'text-accent' : 'text-text')}>
                    {r.strike.toLocaleString('en-IN')}
                  </td>

                  {/* PUTS SIDE: IV | Change | LTP | OI */}
                  <td className="py-1 pl-2 text-left text-faint">{r.ivPct != null ? `${r.ivPct.toFixed(1)}%` : NO_VALUE}</td>
                  <td className="py-1 text-left">
                    <ChangeCell value={r.putLtpChangePct} />
                  </td>
                  <td
                    className="relative py-1 text-left"
                    onMouseEnter={() => setHoverKey(putKey)}
                    onMouseLeave={() => setHoverKey((k) => (k === putKey ? null : k))}
                  >
                    <span className={cn('font-bold', r.putLtp != null ? 'text-down' : 'text-faint')}>{fmtPrice(r.putLtp)}</span>
                    {r.putLtp != null && (
                      <QuickActionsDock visible={hoverKey === putKey} actions={actionsFor(r.strike, 'PE', r.putLtp, r.putLtpChangePct, r.ivPct)} />
                    )}
                  </td>
                  <td className="py-1 pr-2 text-right text-faint">
                    {putRank && (
                      <Badge tone="warning" className="mr-1 px-1 py-0 text-[8px]">
                        OI{putRank}
                      </Badge>
                    )}
                    <span className="text-muted">{r.putOi != null ? r.putOi.toLocaleString('en-IN') : NO_VALUE}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-2 text-[10px] text-faint">
        <span>PCR (OI) <b className="text-text">{pcr != null ? pcr.toFixed(2) : NO_VALUE}</b></span>
        <span>{followed.problem && <span role="alert" className="text-down-text">{followed.problem} </span>}Watchlist <b className="text-text">{followed.count}</b> · Strategy <b className="text-text">{strategyLegs.length}</b></span>
        <span>
          {`Live from Dhan's Option Chain API for ${underlyingSymbol} · ${expiryLabel} expiry. "—" marks a value Dhan did not send.`}
        </span>
      </div>

      <ContractAnalysisDrawer data={analysis} onClose={() => setAnalysis(null)} />
    </div>
  );
}

/** The expiry tab row. Only real expiries from Dhan's list are ever offered. */
function ExpiryTabs({ expiries, selected, onSelect }: { expiries: ExpiryOption[]; selected: number; onSelect: (i: number) => void }) {
  return (
    <div role="tablist" aria-label="Expiry" className="flex items-center gap-1 overflow-x-auto">
      {expiries.map((e, i) => (
        <button
          key={e.iso}
          role="tab"
          aria-selected={selected === i}
          onClick={() => onSelect(i)}
          className={cn(
            'shrink-0 rounded px-2.5 py-1 text-[11px] font-bold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
            selected === i ? 'bg-accent-bg text-accent' : 'text-muted hover:bg-hover hover:text-text',
          )}
        >
          {e.label}
        </button>
      ))}
    </div>
  );
}
