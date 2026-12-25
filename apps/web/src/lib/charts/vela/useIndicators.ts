'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import { INDICATOR_GROUPS } from './indicatorGroups';

export { INDICATOR_GROUPS };
import { entryOf, fromEntry } from './indicatorEntry';
import { keptIndicators, savePersistedIndicators } from './symbolSafety';

export interface IndicatorInfo { type: string; title: string }

/** The second line of a comparison is no indicator of the person: it is neither kept nor taken away here. */
const COMPARE = 'compare';
const ownOn = (chart: Vela) => chart.indicators().filter((h) => h.nativeType && h.nativeType !== COMPARE);
const entriesOn = (chart: Vela) => ownOn(chart).map(entryOf);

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
        setOn(chart.presentNativeIndicators().filter((t) => t !== COMPARE));
        const now = entriesOn(chart);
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
      const here = entriesOn(chart);
      // An instrument without a choice of its own keeps what is on the chart.
      const want = keptIndicators(person, instrument) ?? (here.length ? here : start.current);
      restoring = true;
      ownOn(chart).filter((h) => !want.includes(entryOf(h))).forEach((h) => h.remove());
      for (const entry of want) {
        const { type, inputs } = fromEntry(entry);
        try { if (!here.includes(entry)) chart.addNativeIndicator(type, inputs ? { inputs } : undefined); } catch { /* not possible for this instrument */ }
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
