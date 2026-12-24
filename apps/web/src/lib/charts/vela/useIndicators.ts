'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import { keptIndicators, savePersistedIndicators } from './symbolSafety';

export interface IndicatorInfo { type: string; title: string }

/**
 * The indicators of one chart: which exist, which are on, and switching them. What
 * is on is kept per person and stock, not per candle time, so a change of time
 * keeps them.
 */
export function useIndicators(chart: Vela | null, person: string, instrument: string, first: readonly string[] = []) {
  const [all, setAll] = useState<IndicatorInfo[]>([]);
  const [on, setOn] = useState<string[]>([]);
  const start = useRef(first);

  useEffect(() => {
    if (!chart) return;
    let gone = false;
    let restoring = false;
    let saving: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      if (restoring || gone) return;
      try {
        const now = chart.presentNativeIndicators();
        setOn(now);
        // A chart that is taken down removes its indicators one by one. That is not
        // the person's choice, so a change counts only when the chart outlives it.
        clearTimeout(saving);
        saving = setTimeout(() => savePersistedIndicators(person, instrument, now), 60);
      } catch { /* the chart is being taken down */ }
    };
    const added = chart.on('indicator:added', read);
    const removed = chart.on('indicator:removed', read);
    void chart.availableNativeIndicators().then((list) => {
      if (gone) return;
      setAll(list.filter((i) => i.supported).map(({ type, title }) => ({ type, title })));
      const here = chart.presentNativeIndicators();
      // An instrument without a choice of its own keeps what is on the chart.
      const want = keptIndicators(person, instrument) ?? (here.length ? here : start.current);
      restoring = true;
      chart.indicators().filter((h) => h.nativeType && !want.includes(h.nativeType)).forEach((h) => h.remove());
      for (const type of want) {
        try { if (!here.includes(type)) chart.addNativeIndicator(type); } catch { /* not possible for this instrument */ }
      }
      restoring = false;
      read();
    });
    return () => { gone = true; clearTimeout(saving); added(); removed(); };
  }, [chart, person, instrument]);

  const toggle = useCallback((type: string) => {
    if (!chart) return;
    try {
      const there = chart.indicators().filter((h) => h.nativeType === type);
      if (there.length) there.forEach((h) => h.remove());
      else chart.addNativeIndicator(type);
    } catch { /* not possible for this instrument: the box stays as it was */ }
  }, [chart]);

  return { all, on, toggle };
}

/** The groups of the board, by the chart's own names. What is in none of them is listed last. */
export const INDICATOR_GROUPS: ReadonlyArray<{ name: string; types: readonly string[] }> = [
  { name: 'Trend', types: ['moving-average', 'rma', 'zlema', 'vidya', 'ma-envelope', 'lsma', 'linear-regression-slope', 'guppy-multiple-moving-average', 'moving-average-channel', 'supertrend', 'ichimoku-cloud', 'parabolic-sar', 'average-directional-index', 'aroon', 'vortex-indicator', 'trend-strength-index', 'chop-zone', 'williams-alligator', 'gator-oscillator', 'majority-rule', 'advance-decline', 'choppiness-index', 'chandelier-exit', 'chande-kroll-stop', 'mass-index'] },
  { name: 'Momentum', types: ['rsi', 'macd', 'stochastic', 'stochastic-rsi', 'commodity-channel-index', 'williams-percent-r', 'rate-of-change', 'awesome-oscillator', 'accelerator-oscillator', 'trix', 'ppo', 'momentum', 'chande-momentum-oscillator', 'connors-rsi', 'fisher-transform', 'true-strength-index', 'smi-ergodic', 'schaff-trend-cycle', 'know-sure-thing', 'coppock-curve', 'detrended-price-oscillator', 'ultimate-oscillator', 'relative-vigor-index', 'balance-of-power', 'elder-ray', 'accumulative-swing-index', 'rank-correlation-index'] },
  { name: 'Volatility', types: ['bollinger-bands', 'average-true-range', 'keltner-channels', 'donchian-channels', 'standard-deviation', 'historical-volatility', 'chaikin-volatility', 'percent-b', 'bandwidth', 'standard-error', 'standard-error-bands', 'volatility-index', 'volatility-ohlc', 'volatility-close-to-close', 'volatility-zero-trend', 'relative-volatility-index', 'ttm-squeeze', 'ulcer-index'] },
  { name: 'Volume', types: ['volume', 'vpvr', 'vwap', 'on-balance-volume', 'money-flow-index', 'accumulation-distribution', 'chaikin-money-flow', 'chaikin-oscillator', 'net-volume', 'ease-of-movement', 'force-index', 'klinger-oscillator', 'negative-volume-index', 'positive-volume-index', 'price-volume-trend', 'volume-oscillator', 'pvo', 'volume-flow-indicator', 'intraday-intensity'] },
  { name: 'Levels', types: ['pivot-points', '52-week-high-low', 'zigzag', 'williams-fractal'] },
];

/** Group, search and order the list of the chart. Every indicator is in exactly one group. */
export function inGroups(all: readonly IndicatorInfo[], words = ''): Array<{ name: string; items: IndicatorInfo[] }> {
  const w = words.trim().toLowerCase();
  const hit = all.filter((i) => !w || i.title.toLowerCase().includes(w) || i.type.replace(/-/g, ' ').includes(w));
  const named = new Set(INDICATOR_GROUPS.flatMap((g) => g.types));
  return [
    ...INDICATOR_GROUPS.map((g) => ({ name: g.name, items: g.types.map((t) => hit.find((i) => i.type === t)).filter((i): i is IndicatorInfo => !!i) })),
    { name: 'Others', items: hit.filter((i) => !named.has(i.type)) },
  ].filter((g) => g.items.length > 0);
}
