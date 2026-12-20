'use client';

import { useEffect, useRef, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import { cn } from '@startova/ui';

/**
 * Compact indicator toolbar for Vela's built-in Apache-2.0 native indicators
 * (ZERO Pine Script / zero `@luxalgo/vela-pinets` dependency).
 *
 * Uses the live `chart.availableNativeIndicators()` catalog so every chip is
 * guaranteed to match a registered indicator id in the installed Vela build.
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

export function IndicatorPickerBar({ chart, className }: { chart: Vela | null; className?: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [active, setActive] = useState<string[]>([]);
  const [handles, setHandles] = useState<Map<string, { remove(): void }>>(new Map());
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
      setHandles(new Map());
      return;
    }
    let cancelled = false;
    const syncPresence = () => {
      try {
        setActive(chart.presentNativeIndicators());
      } catch {
        // Chart destroyed mid-update.
      }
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
      syncPresence();
    });
    const u1 = chart.on('indicator:added', syncPresence);
    const u2 = chart.on('indicator:removed', syncPresence);
    return () => {
      cancelled = true;
      u1();
      u2();
    };
  }, [chart]);

  if (!chart) return null;

  const toggle = (type: string) => {
    const existing = handles.get(type);
    if (active.includes(type)) {
      if (existing) {
        try {
          existing.remove();
        } catch {
          // Ignore if already removed via legend close button.
        }
        setHandles((prev) => {
          const next = new Map(prev);
          next.delete(type);
          return next;
        });
      }
      setActive(chart.presentNativeIndicators());
      return;
    }
    try {
      const handle = chart.addNativeIndicator(type);
      setHandles((prev) => {
        const next = new Map(prev);
        next.set(type, handle);
        return next;
      });
    } catch {
      // Fail soft if indicator unsupported on current symbol.
    }
    setActive(chart.presentNativeIndicators());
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
    <div ref={rootRef} className={cn('relative flex flex-wrap items-center gap-1', className)}>
      {featured.slice(0, 8).map((type) => {
        const on = active.includes(type);
        return (
          <button
            key={type}
            type="button"
            aria-pressed={on}
            onClick={() => toggle(type)}
            className={cn(
              'rounded border px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors duration-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
              on ? 'border-teal bg-teal-bg text-teal' : 'border-border text-muted hover:bg-hover hover:text-text',
            )}
          >
            {SHORT_LABELS[type] ?? type}
          </button>
        );
      })}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="rounded border border-border2 px-2 py-0.5 text-[10.5px] font-semibold text-muted hover:bg-hover hover:text-text"
      >
        + Indicators ({catalog.filter((c) => c.supported).length})
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Add chart indicator"
          className="absolute left-0 top-full z-30 mt-1 w-64 rounded-lg border border-border2 bg-card p-2 shadow-elev3"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search indicators…"
            className="mb-2 w-full rounded border border-border bg-bg px-2 py-1 text-[11.5px] text-text placeholder:text-faint focus:border-teal focus:outline-none"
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
                      on ? 'font-semibold text-teal' : 'text-text',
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
