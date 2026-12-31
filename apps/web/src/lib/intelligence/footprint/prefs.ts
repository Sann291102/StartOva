import { useSyncExternalStore } from 'react';
import type { FootprintChart, FootprintMinutes, FootprintStatus } from './api';
import { isFootprintKey } from './open';

/** What a person chose for this view. A matter of this screen, so this browser keeps it. */
export interface FootprintPrefs {
  charts: FootprintChart[];
  /** Price steps per row, or null for automatic. */
  steps: number | null;
  ratio: number;
}

/** Four charts for now. The grid, the request and the server's limit all follow their own copy of this number. */
export const CHARTS = 4;
export const STEPS = [1, 2, 5, 10, 20, 50] as const;
export const RATIOS = [2, 3, 4, 5] as const;
export const MINUTES: readonly FootprintMinutes[] = [1, 5, 15, 60];
const STORE = 'startova.footprint';
const FIRST: FootprintPrefs = { charts: [], steps: null, ratio: 3 };

/** Reads what a browser kept, which may be old or touched by hand: anything unknown falls back. */
export function readPrefs(raw: string | null): FootprintPrefs {
  try {
    const v = JSON.parse(raw ?? '{}') as Partial<FootprintPrefs>;
    return {
      charts: (Array.isArray(v.charts) ? v.charts : []).filter((c) => isFootprintKey(c?.key) && MINUTES.includes(c.minutes)).slice(0, CHARTS).map(({ key, minutes }) => ({ key, minutes })),
      steps: (STEPS as readonly unknown[]).includes(v.steps) ? v.steps! : null,
      ratio: (RATIOS as readonly unknown[]).includes(v.ratio) ? v.ratio! : FIRST.ratio,
    };
  } catch {
    return FIRST;
  }
}

let state: FootprintPrefs | null = null;
const listeners = new Set<() => void>();
const now = () => (state ??= readPrefs((() => { try { return localStorage.getItem(STORE); } catch { return null; } })()));
export function setFootprintPrefs(change: Partial<FootprintPrefs>): void {
  state = { ...now(), ...change };
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* it holds until the page is left */ }
  listeners.forEach((l) => l());
}
export const useFootprintPrefs = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, now, () => FIRST);

/** What the footprint has to know of a stock of the stage. */
export interface SectorStock { symbol: string; sector: string | null; volumeRatio?: number | null }

/**
 * The charts of one stock that was pressed on the stage: itself, then others of its sector.
 * Recorded ones come first, because only they have a footprint, and among equals the one
 * with the most volume against its usual. Never a stock of another sector to fill a place.
 */
export function chartsFor(symbol: string, stocks: readonly SectorStock[], instruments: FootprintStatus['instruments']): FootprintChart[] {
  const known = new Map<string, string>();
  for (const i of instruments) if (!known.has(i.symbol) || i.exchange === 'NSE') known.set(i.symbol, i.key);
  const sector = stocks.find((s) => s.symbol === symbol)?.sector ?? null;
  const others = sector === null ? [] : stocks.filter((s) => s.sector === sector && s.symbol !== symbol);
  const near = [...others].sort((a, b) => Number(known.has(b.symbol)) - Number(known.has(a.symbol)) || (b.volumeRatio ?? 0) - (a.volumeRatio ?? 0) || (a.symbol < b.symbol ? -1 : 1));
  return [symbol, ...near.map((s) => s.symbol)].slice(0, CHARTS).map((s): FootprintChart => ({ key: known.get(s) ?? `NSE:${s}`, minutes: 5 }));
}

/**
 * The chosen charts that are still recorded. Empty places get the nearest futures of the
 * indices, one for each index, and without those the next stocks: first one company on
 * both exchanges, then others.
 */
export function chartsToShow(chosen: readonly FootprintChart[], instruments: FootprintStatus['instruments']): FootprintChart[] {
  const known = new Set(instruments.map((i) => i.key));
  const kept = chosen.filter((c) => known.has(c.key));
  const indices = new Map<string, FootprintStatus['instruments'][number]>();
  for (const i of instruments) {
    const has = i.instrumentType === 'INDEX_FUT' && i.underlying ? indices.get(i.underlying) : undefined;
    if (i.instrumentType === 'INDEX_FUT' && i.underlying && (!has || (i.expiry ?? '') < (has.expiry ?? ''))) indices.set(i.underlying, i);
  }
  const shares = instruments.filter((i) => i.exchange === 'NSE' || i.exchange === 'BSE'), first = shares[0]?.symbol;
  const next = [...Array.from(indices.values()), ...shares.filter((i) => i.symbol === first), ...shares.filter((i) => i.symbol !== first && i.exchange === 'NSE'), ...shares.filter((i) => i.symbol !== first && i.exchange === 'BSE')].filter((i) => !kept.some((c) => c.key === i.key));
  return [...kept, ...next.map((i): FootprintChart => ({ key: i.key, minutes: 5 }))].slice(0, CHARTS);
}
