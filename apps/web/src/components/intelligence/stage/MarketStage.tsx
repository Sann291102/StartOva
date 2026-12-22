'use client';

import { memo, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { DARK, LIGHT, StageEngine, type StageStats } from '@/lib/intelligence/stage/engine';
import { rank, type StageSide, type StageStock } from '@/lib/intelligence/stage/model';

export interface MarketStageHandle {
  /** False when there is nothing to replay (no candle history) or reduced motion is on. */
  replay(): boolean;
  stats(): StageStats | null;
  /** One screenful of ranks towards the weaker (1) or stronger (-1) end. */
  page(side: StageSide, direction: 1 | -1): void;
}

export type StageWindows = Record<StageSide, { from: number; to: number; of: number }>;

interface Props {
  stocks: StageStock[];
  /** Symbols whose price changed since the previous `stocks`: each gets one pulse. */
  ticked?: readonly string[];
  theme?: 'light' | 'dark';
  /** The stocks a search or filter keeps; null for all. The fan fades the rest, the panels leave them out. */
  matches?: ReadonlySet<string> | null;
  /** Changes when the person changes the filter, not when a price moves a stock in or out of it. */
  filterKey?: string;
  onOpen?: (symbol: string) => void;
  /** The stocks now on large cards, whenever that set changes. */
  onCards?: (symbols: string[]) => void;
  /** Which ranks each side's panels show. */
  onWindows?: (windows: StageWindows) => void;
  ref?: Ref<MarketStageHandle>;
}

const SIDE_NAME: Record<StageSide, string> = { bull: 'Bullish Strength', bear: 'Bearish Strength' };

/**
 * The market stage: every stock as one line from its previous close, sorted
 * into a rail and joined to ranked panels. The canvases are a picture of the
 * table underneath, which carries the same rows for screen readers.
 */
export function MarketStage({ stocks, ticked, theme = 'light', matches = null, filterKey = '', onOpen, onCards, onWindows, ref }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const fan = useRef<HTMLCanvasElement>(null);
  const panels = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const route = useRef<HTMLDivElement>(null);
  const engine = useRef<StageEngine | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [windows, setWindows] = useState<StageWindows | null>(null);
  const latest = useRef(stocks);
  latest.current = stocks;
  const palette = theme === 'dark' ? DARK : LIGHT;

  const cards = useRef('');
  const onCardsRef = useRef(onCards);
  onCardsRef.current = onCards;
  const onWindowsRef = useRef(onWindows);
  onWindowsRef.current = onWindows;
  const lastFilter = useRef(filterKey);

  /** Kept as the same object while nothing moved, so a quote does not re-render the stage. */
  const readWindows = () => {
    const e = engine.current;
    if (!e) return;
    const next = { bull: e.window('bull'), bear: e.window('bear') };
    // Sorted: two cards trading places is not a new set.
    const shown = e.cards().sort();
    if (shown.join() !== cards.current) {
      cards.current = shown.join();
      onCardsRef.current?.(shown);
    }
    setWindows((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };

  const page = (side: StageSide, direction: 1 | -1) => {
    const w = engine.current?.window(side);
    if (!w) return;
    engine.current?.scroll(side, direction * Math.max(1, w.to - w.from));
    readWindows();
  };

  useEffect(() => {
    const el = host.current;
    if (!el || !fan.current || !panels.current || !live.current || !route.current) return;
    let e: StageEngine;
    try {
      e = new StageEngine({ fan: fan.current, panels: panels.current, live: live.current }, LIGHT, matchMedia('(prefers-reduced-motion: reduce)').matches, route.current);
    } catch {
      setFailed(true);
      return;
    }
    engine.current = e;
    const size = new ResizeObserver(() => {
      e.resize(el.clientWidth, el.clientHeight, window.devicePixelRatio);
      readWindows();
    });
    size.observe(el);
    // Native listener: React's wheel handler is passive and could not stop the page scrolling.
    let acc = 0;
    const onWheel = (ev: WheelEvent) => {
      const r = el.getBoundingClientRect();
      if (ev.ctrlKey || ev.clientX - r.left < r.width * 0.43) return;
      const w = e.window(e.sideAt(ev.clientY - r.top));
      // At the last rank the wheel goes on to scroll the page, so nobody is trapped here.
      if (ev.deltaY < 0 ? w.from <= 1 : w.to >= w.of) {
        acc = 0;
        return;
      }
      ev.preventDefault();
      acc += ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaY;
      const steps = Math.trunc(acc / 50);
      if (!steps) return;
      acc -= steps * 50;
      e.scroll(e.sideAt(ev.clientY - r.top), steps);
      readWindows();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      size.disconnect();
      el.removeEventListener('wheel', onWheel);
      e.destroy();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    engine.current?.setPalette(palette);
  }, [palette]);
  useEffect(() => {
    engine.current?.setStocks(stocks, ticked);
    readWindows();
  }, [stocks, ticked]);
  useEffect(() => {
    engine.current?.setHot(hot);
  }, [hot]);
  useEffect(() => {
    engine.current?.setMatches(matches, lastFilter.current !== filterKey);
    lastFilter.current = filterKey;
    // A single match is brought into view; a broad filter leaves the window alone.
    if (matches?.size === 1) engine.current?.reveal(Array.from(matches)[0]);
    readWindows();
  }, [matches, filterKey]);
  useEffect(() => {
    if (windows) onWindowsRef.current?.(windows);
  }, [windows]);

  useImperativeHandle(ref, () => ({ replay: () => engine.current?.replay() ?? false, stats: () => engine.current?.stats ?? null, page }));

  const at = (ev: React.PointerEvent | React.MouseEvent) => {
    const r = host.current!.getBoundingClientRect();
    return engine.current?.pick(ev.clientX - r.left, ev.clientY - r.top) ?? null;
  };

  /** Up and down walk the ranks, strongest to weakest, and the panels follow. Home and End go to either end. */
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === 'Escape') return setHot(null);
    if (ev.key === 'Enter' && hot) return onOpen?.(hot);
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -Infinity, End: Infinity }[ev.key];
    if (step === undefined) return;
    ev.preventDefault();
    const ranked = rank(matches ? latest.current.filter((s) => matches.has(s.symbol)) : latest.current);
    const order = [...ranked.bull, ...ranked.flat, ...[...ranked.bear].reverse()];
    const i = order.findIndex((s) => s.symbol === hot);
    const next = order[i < 0 && step !== Infinity ? 0 : Math.min(order.length - 1, Math.max(0, i + step))];
    if (!next) return;
    setHot(next.symbol);
    engine.current?.reveal(next.symbol);
    readWindows();
  };

  if (failed) return <p className="p-6 text-sm">This browser cannot draw the market stage. Use the list view instead.</p>;

  return (
    <div className="relative h-full w-full" style={{ background: palette.bg, color: palette.ink }}>
      <div
        ref={host}
        tabIndex={0}
        role="application"
        aria-label="Market stage. Use the up and down arrow keys to move through the ranks, Enter to open a stock."
        aria-describedby="stage-hot"
        data-testid="market-stage"
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#3a3fc4]"
        style={{ cursor: hot ? 'pointer' : 'default' }}
        onPointerMove={(ev) => setHot(at(ev))}
        onPointerLeave={() => setHot(null)}
        onClick={(ev) => {
          const s = at(ev);
          if (s) onOpen?.(s);
        }}
        onKeyDown={onKey}
      >
        <canvas ref={fan} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
        <div ref={route} aria-hidden className="pointer-events-none absolute hidden h-[2.5px]" />
        <canvas ref={panels} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
        <canvas ref={live} aria-hidden className="pointer-events-none absolute left-0 top-0" />
      </div>
      <p id="stage-hot" aria-live="polite" className="sr-only">
        {hot ?? ''}
      </p>
      {windows && (
        <p data-testid="stage-windows" className="sr-only">
          {(['bull', 'bear'] as const).map((s) => `${SIDE_NAME[s]} ${windows[s].from} to ${windows[s].to} of ${windows[s].of}`).join('. ')}
        </p>
      )}
      <StageTable stocks={stocks} />
    </div>
  );
}

const TABLE_MS = 5000;

/**
 * The same rows as the picture, for screen readers. Refreshed every five
 * seconds: a table that changes three times a second cannot be read aloud,
 * and re-rendering it on every quote cost the stage its frame rate.
 */
const StageTable = memo(function StageTable({ stocks }: { stocks: StageStock[] }) {
  const latest = useRef(stocks);
  latest.current = stocks;
  const [rows, setRows] = useState(stocks);
  useEffect(() => {
    const t = setInterval(() => setRows(latest.current), TABLE_MS);
    return () => clearInterval(t);
  }, []);
  // The first real rows show at once; only later refreshes wait.
  useEffect(() => {
    setRows((r) => (r.length === stocks.length ? r : stocks));
  }, [stocks]);
  return <StageRows rows={rows} />;
});

const StageRows = memo(function StageRows({ rows }: { rows: StageStock[] }) {
  const ranked = rank(rows);
  return (
      <table className="sr-only">
        <caption>Stocks by percent move from the previous close</caption>
        <thead>
          <tr>
            <th>Side</th>
            <th>Rank</th>
            <th>Stock</th>
            <th>Move</th>
            <th>Last price</th>
          </tr>
        </thead>
        <tbody>
          {([['Bullish Strength', ranked.bull], ['Bearish Strength', ranked.bear], ['Unchanged', ranked.flat]] as const).flatMap(([side, list]) =>
            list.map((s, i) => (
              <tr key={s.symbol} data-testid="stage-row">
                <td>{side}</td>
                <td>{i + 1}</td>
                <td>{s.symbol}</td>
                <td>{s.pct.toFixed(2)}%</td>
                <td>{s.ltp.toFixed(2)}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
  );
});
