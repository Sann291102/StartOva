'use client';

import { useEffect, useRef, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import { cn } from '@startova/ui';
import { loadPersistedIndicators, savePersistedIndicators } from '@/lib/charts/vela/symbolSafety';

/**
 * Compact indicator toolbar for Vela's built-in Apache-2.0 native indicators
 * (ZERO Pine Script / zero `@luxalgo/vela-pinets` dependency).
 *
 * Uses the live `chart.availableNativeIndicators()` catalog so every chip is
 * guaranteed to match a registered indicator id in the installed Vela build.
 *
 * Persists active indicator types in `localStorage` (keyed by scope + symbol,
 * NOT timeframe) so switching timeframes (e.g. 15m -> 5m) keeps indicators
 * intact even when a parent briefly shows a loading state.
 */

const FEATURED_INDICATOR_TYPES = [
  'volume',
  'vpvr',
  'vwap',
  'bollinger-bands',
  'supertrend',
  'rsi',
  'macd',
  'average-true-range',
  'ichimoku-cloud',
  'pivot-points',
  'stochastic',
  'average-directional-index',
  'moving-average',
] as const;

const SHORT_LABELS: Record<string, string> = {
  volume: 'Vol',
  vpvr: 'VPVR',
  vwap: 'VWAP',
  'bollinger-bands': 'BB',
  supertrend: 'SuperTrend',
  rsi: 'RSI',
  macd: 'MACD',
  'average-true-range': 'ATR',
  'ichimoku-cloud': 'Ichimoku',
  'pivot-points': 'Pivots',
  stochastic: 'Stoch',
  'average-directional-index': 'ADX',
  'moving-average': 'MA',
};

interface CatalogItem {
  type: string;
  title: string;
  supported: boolean;
  present: boolean;
}

export interface IndicatorPickerBarProps {
  chart: Vela | null;
  className?: string;
  persistScope?: string;
  persistKey?: string;
  showToolsToggle?: boolean;
  toolsVisible?: boolean;
  onToggleTools?: () => void;
}

export function IndicatorPickerBar({
  chart,
  className,
  persistScope = 'local',
  persistKey,
  showToolsToggle = false,
  toolsVisible = false,
  onToggleTools,
}: IndicatorPickerBarProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [active, setActive] = useState<string[]>([]);
  const handlesRef = useRef<Map<string, { remove(): void }>>(new Map());
  const restoredForRef = useRef<string>('');
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  useEffect(() => {
    if (!chart) {
      setCatalog([]);
      setActive([]);
      handlesRef.current = new Map();
      restoredForRef.current = '';
      return;
    }

    let cancelled = false;
    let restoring = false;
    const syncPresence = () => {
      if (restoring) return;
      try {
        const list = chart.presentNativeIndicators();
        setActive(list);
        if (persistKey) savePersistedIndicators(persistScope, persistKey, list);
      } catch {
        // Chart destroyed mid-update.
      }
    };

    const restoreSaved = () => {
      if (!persistKey) return;
      const token = `${persistScope}:${persistKey}`;
      if (restoredForRef.current === token) return;
      restoredForRef.current = token;
      const saved = loadPersistedIndicators(persistScope, persistKey);
      if (saved.length === 0) return;
      const current = new Set(chart.presentNativeIndicators());
      restoring = true;
      try {
        for (const type of saved) {
          if (current.has(type)) continue;
          try {
            const handle = chart.addNativeIndicator(type);
            handlesRef.current.set(type, handle);
          } catch {
            // Ignore indicator unsupported on current instrument.
          }
        }
      } finally {
        restoring = false;
      }
      setActive(chart.presentNativeIndicators());
    };

    void chart.availableNativeIndicators().then((list) => {
      if (cancelled) return;
      setCatalog(
        list.map((i) => ({
          type: i.type,
          title: i.title,
          supported: i.supported,
          present: i.present,
        })),
      );
      restoreSaved();
      syncPresence();
    });

    const u1 = chart.on('indicator:added', syncPresence);
    const u2 = chart.on('indicator:removed', syncPresence);
    return () => {
      cancelled = true;
      u1();
      u2();
    };
  }, [chart, persistKey, persistScope]);

  if (!chart) return null;

  const toggle = (type: string) => {
    const currentlyActive = chart.presentNativeIndicators();
    if (currentlyActive.includes(type)) {
      const existing = handlesRef.current.get(type);
      if (existing) {
        try {
          existing.remove();
        } catch {
          // Ignore if already removed via legend close button.
        }
        handlesRef.current.delete(type);
      }
      const next = chart.presentNativeIndicators();
      setActive(next);
      if (persistKey) savePersistedIndicators(persistScope, persistKey, next);
      return;
    }
    try {
      const handle = chart.addNativeIndicator(type);
      handlesRef.current.set(type, handle);
    } catch {
      // Fail soft if indicator unsupported on current symbol.
    }
    const next = chart.presentNativeIndicators();
    setActive(next);
    if (persistKey) savePersistedIndicators(persistScope, persistKey, next);
  };

  const featured = FEATURED_INDICATOR_TYPES.filter((t) => {
    const entry = catalog.find((c) => c.type === t);
    return entry ? entry.supported : true;
  });

  const filtered = query.trim()
    ? catalog.filter(
        (c) =>
          c.supported &&
          (c.title.toLowerCase().includes(query.trim().toLowerCase()) ||
            c.type.toLowerCase().includes(query.trim().toLowerCase())),
      )
    : catalog.filter((c) => c.supported);

  return (
    <div ref={rootRef} className={cn('relative flex items-center gap-1', className)}>
      {/* Inner chip strip scrolls horizontally on narrow mobile screens without
          clipping the `+ Indicators` dropdown menu anchored outside it. */}
      <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible sm:pb-0 [&::-webkit-scrollbar]:hidden">
        {showToolsToggle && onToggleTools && (
          <button
            type="button"
            aria-pressed={toolsVisible}
            onClick={onToggleTools}
            className={cn(
              'shrink-0 rounded border px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
              toolsVisible ? 'border-accent bg-accent-bg text-accent' : 'border-border2 text-muted hover:bg-hover hover:text-text',
            )}
          >
            Tools
          </button>
        )}
        {featured.slice(0, 8).map((type) => {
          const on = active.includes(type);
          return (
            <button
              key={type}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(type)}
              className={cn(
                'shrink-0 rounded border px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                on ? 'border-accent bg-accent-bg text-accent' : 'border-border text-muted hover:bg-hover hover:text-text',
              )}
            >
              {SHORT_LABELS[type] ?? type}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="shrink-0 rounded border border-border2 px-2 py-0.5 text-[10.5px] font-semibold text-muted hover:bg-hover hover:text-text"
      >
        + Indicators ({catalog.filter((c) => c.supported).length})
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Add chart indicator"
          className="absolute right-0 top-full z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-lg border border-border2 bg-card p-2 shadow-elev3 sm:left-0 sm:right-auto"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search indicators…"
            className="mb-2 w-full rounded border border-border bg-bg px-2 py-1 text-[11.5px] text-text placeholder:text-faint focus:border-accent focus:outline-none"
          />
          <ul className="max-h-56 space-y-0.5 overflow-y-auto">
            {filtered.slice(0, 40).map((item) => {
              const on = active.includes(item.type);
              return (
                <li key={item.type}>
                  <button
                    type="button"
                    onClick={() => toggle(item.type)}
                    className={cn(
                      'flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] hover:bg-hover',
                      on ? 'font-semibold text-accent' : 'text-text',
                    )}
                  >
                    <span className="truncate">{item.title}</span>
                    {on && <span className="ml-2 text-[10px] uppercase">on</span>}
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 && (
              <li className="px-2 py-2 text-[11px] text-faint">No matching indicators.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
