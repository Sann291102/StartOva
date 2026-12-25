'use client';

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/cn';
import { Change, FreshnessStamp, LineIcon, UiLink, type FreshnessState } from './text';

/*
 * Market pictures: BreadthBar, RankedBars, SectorMap, TileMap, SymbolPeek, and DataList
 * for headlines. They draw what they are given. A price nobody has is grey or
 * written out; it is never drawn as zero.
 */

/** Up, unchanged and down of one named group. `group` says which one ("208 F&O stocks"), never "the market". */
export function BreadthBar({ up, unchanged, down, group, className }: { up: number; unchanged: number; down: number; group: string; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex justify-between text-[13px] tabular-nums">
        <span className="text-up-text">▲ {up} up</span>
        <span className="text-muted">{unchanged} unchanged</span>
        <span className="text-down-text">▼ {down} down</span>
      </div>
      <div role="img" aria-label={`${group}: ${up} up, ${unchanged} unchanged, ${down} down`} className="flex h-3 gap-0.5">
        {([[up, 'bg-up'], [unchanged, 'bg-flat'], [down, 'bg-down']] as const).map(([n, colour]) => n > 0 && <span key={colour} className={colour} style={{ flex: n }} />)}
      </div>
    </div>
  );
}

export interface RankedRow {
  key: string;
  label: string;
  value: number | null;
  href?: string;
}

/** Bars from a middle line: losses to the left, gains to the right. */
export function RankedBars({ rows, label, onSelect, selected, className }: { rows: readonly RankedRow[]; label: string; onSelect?: (key: string) => void; selected?: string | null; className?: string }) {
  const widest = Math.max(0.01, ...rows.map((r) => Math.abs(r.value ?? 0)));
  return (
    <ul aria-label={label} className={className}>
      {rows.map((r) => {
        const inside = (
          <>
            <span className="truncate">{r.label}</span>
            <span aria-hidden="true" className="relative block h-3">
              <span className="absolute -bottom-2 -top-2 left-1/2 w-px bg-border2" />
              {!!r.value && <span className={cn('absolute top-0 h-3', r.value > 0 ? 'left-1/2 rounded-r-[3px] bg-up' : 'right-1/2 rounded-l-[3px] bg-down')} style={{ width: `${(Math.abs(r.value) / widest) * 48}%` }} />}
            </span>
            <Change value={r.value} className="text-right" />
          </>
        );
        const row = 'grid min-h-[28px] w-full grid-cols-[104px_1fr_76px] items-center text-left text-[13px] text-text max-[760px]:min-h-[44px]';
        return (
          <li key={r.key}>
            {onSelect ? (
              <button type="button" aria-pressed={selected === r.key} onClick={() => onSelect(r.key)} className={cn(row, 'hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', selected === r.key && 'bg-accent-bg')}>{inside}</button>
            ) : r.href ? (
              <UiLink href={r.href} className={cn(row, 'hover:bg-hover')}>{inside}</UiLink>
            ) : (
              <div className={row}>{inside}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Time, text and whatever belongs at the end of the line. */
export function DataList({ items, label, className }: { label: string; items: ReadonlyArray<{ key: string; time?: string; text: ReactNode; href?: string; end?: ReactNode }>; className?: string }) {
  return (
    <ul aria-label={label} className={className}>
      {items.map((i) => (
        <li key={i.key} className="grid min-h-[36px] grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-border text-[13px]">
          <time className="text-[12px] text-muted">{i.time}</time>
          {i.href ? <UiLink href={i.href} className="text-text hover:underline">{i.text}</UiLink> : <span>{i.text}</span>}
          <span className="text-[12px]">{i.end}</span>
        </li>
      ))}
    </ul>
  );
}

export interface MapStock {
  symbol: string;
  sector: string | null;
  /** Null when there is no price: the tile is grey and says so. */
  changePct: number | null;
  /** Traded value, or 1 for equal tiles. */
  size: number;
  /** The price is of an earlier session or time: its colour is striped. */
  old?: boolean;
  /** More for the tooltip and the screen reader: the name, the price, how old it is. */
  detail?: string;
}
interface Box { x: number; y: number; w: number; h: number }

/** Splits a box into parts whose areas follow `size`, halving the longer side each time. */
export function layoutTiles<T extends { size: number }>(items: readonly T[], box: Box): Array<T & Box> {
  if (items.length === 0) return [];
  if (items.length === 1) return [{ ...items[0]!, ...box }];
  const total = items.reduce((a, i) => a + i.size, 0) || 1;
  let part = 0;
  let k = 0;
  while (k < items.length - 1 && part + items[k]!.size / 2 < total / 2) part += items[k++]!.size;
  if (k === 0) part = items[k++]!.size;
  const share = part / total;
  const { x, y, w, h } = box;
  const [a, b]: [Box, Box] = w >= h ? [{ x, y, w: w * share, h }, { x: x + w * share, y, w: w * (1 - share), h }] : [{ x, y, w, h: h * share }, { x, y: y + h * share, w, h: h * (1 - share) }];
  return [...layoutTiles(items.slice(0, k), a), ...layoutTiles(items.slice(k), b)];
}

/** Seven steps, the same as the key. Below 0.05% either way nothing meaningful moved. */
export const mapStep = (c: number) => (c <= -2 ? 0 : c <= -1 ? 1 : c <= -0.05 ? 2 : c < 0.05 ? 3 : c < 1 ? 4 : c < 2 ? 5 : 6);
/** The fill of a tile: the colour of its step, with stripes for an old price, and no fill without a price. */
export const mapFill = (step: number | null, old = false) => (step === null ? 'transparent' : old ? `repeating-linear-gradient(135deg, var(--map-${step}) 0 7px, color-mix(in srgb, var(--map-${step}) 70%, black) 7px 14px)` : `var(--map-${step})`);
const HEAD = 16;

export function SectorMapKey({ className }: { className?: string }) {
  return (
    <div role="img" aria-label="Colours from −2% or less, through no change, to +2% or more" className={cn('flex items-center text-[11px]', className)}>
      {['−2%', '−1%', '−0.05%', '0', '+0.05%', '+1%', '+2%'].map((t, i) => <span key={t} className="min-w-[50px] px-2 py-[3px] text-center text-fill-on" style={{ background: `var(--map-${i})` }}>{t}</span>)}
    </div>
  );
}

/** Stocks as tiles inside their sectors. Arrow keys walk through them; Enter opens one. Put a table of the same rows one press away. */
export function SectorMap({ stocks, height, label, onOpen, marked, className }: { stocks: readonly MapStock[]; height: number; label: string; onOpen: (symbol: string) => void; /** Tiles to outline, for a search. */ marked?: ReadonlySet<string>; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [at, setAt] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    // Before the first paint, so that no tile jumps.
    if (el?.clientWidth) setWidth(el.clientWidth);
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => el.clientWidth && setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const sectors = useMemo(() => {
    const groups = new Map<string, MapStock[]>();
    for (const s of stocks) groups.set(s.sector ?? 'Not classified', [...(groups.get(s.sector ?? 'Not classified') ?? []), s]);
    const parts = Array.from(groups).map(([name, list]) => ({ name, list: list.sort((a, b) => b.size - a.size), size: list.reduce((a, s) => a + s.size, 0) })).sort((a, b) => b.size - a.size);
    return layoutTiles(parts, { x: 0, y: 0, w: width, h: height }).map((s) => ({ ...s, tiles: layoutTiles(s.list, { x: s.x, y: s.y + HEAD, w: s.w, h: Math.max(0, s.h - HEAD) }) }));
  }, [stocks, width, height]);
  const tiles = sectors.flatMap((s) => s.tiles);
  const focus = (n: number) => {
    setAt(n);
    ref.current?.querySelectorAll<HTMLElement>('button')[n]?.focus();
  };
  const walk = (e: KeyboardEvent) => {
    const from = tiles[at];
    if (!from) return;
    const way = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    if (!way) return;
    e.preventDefault();
    const mid = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2] as const;
    const [fx, fy] = mid(from);
    let best = -1;
    let least = Infinity;
    tiles.forEach((t, i) => {
      const [x, y] = mid(t);
      const along = (x - fx) * way[0]! + (y - fy) * way[1]!;
      const aside = Math.abs((x - fx) * way[1]!) + Math.abs((y - fy) * way[0]!);
      if (i !== at && along > 0.5 && along + 2 * aside < least) { least = along + 2 * aside; best = i; }
    });
    if (best >= 0) focus(best);
  };
  const place = (b: Box) => ({ left: `${(b.x / width) * 100}%`, top: b.y, width: `${(b.w / width) * 100}%`, height: b.h });
  let n = -1;
  return (
    <div ref={ref} role="group" aria-label={label} onKeyDown={walk} className={cn('relative w-full bg-bg', className)} style={{ height }}>
      {sectors.map((s) => (
        <div key={s.name} role="group" aria-label={s.name}>
          <span aria-hidden="true" className="absolute overflow-hidden whitespace-nowrap bg-hover px-1 text-[11px] text-text" style={{ ...place(s), height: HEAD, lineHeight: `${HEAD}px` }}>{s.name}</span>
          {s.tiles.map((t) => {
            const i = ++n;
            const move = t.changePct == null ? 'no price' : `${t.changePct > 0 ? '+' : t.changePct < 0 ? '−' : ''}${Math.abs(t.changePct).toFixed(2)}%`;
            const font = t.w > 110 && t.h > 60 ? 15 : t.w > 70 ? 12 : 10;
            const fits = t.w > t.symbol.length * font * 0.68 + 4;
            return (
              <button key={t.symbol} type="button" tabIndex={i === at ? 0 : -1} aria-label={`${t.symbol} ${move}`} title={`${t.symbol} ${move}`} data-marked={marked?.has(t.symbol) || undefined} onFocus={() => setAt(i)} onClick={() => onOpen(t.symbol)}
                className="absolute flex flex-col items-center justify-center overflow-hidden data-[marked]:z-[2] data-[marked]:outline data-[marked]:outline-[3px] data-[marked]:-outline-offset-2 data-[marked]:outline-text border border-bg text-center leading-[1.15] text-fill-on hover:z-[2] hover:outline hover:outline-2 hover:-outline-offset-2 hover:outline-text focus-visible:z-[3] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text"
                style={{ ...place(t), fontSize: font, background: t.changePct == null ? 'var(--map-none)' : `var(--map-${mapStep(t.changePct)})` }}>
                {fits && t.h > 14 && <b className={t.h > 28 ? undefined : 'font-normal'}>{t.symbol}</b>}
                {fits && t.w > 40 && t.h > 28 && <span>{move}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export interface TileGroup {
  name: string;
  /** Beside the name, such as "54 stocks, −0.42%". */
  text?: string;
  /** Colour of the head; the plain one when left out. */
  background?: string;
  stocks: readonly MapStock[];
}
/** Height, letter and least width of a tile by its share of the largest size. */
const TIERS = [[0.55, 84, 16], [0.3, 64, 14], [0.12, 50, 13], [0, 38, 11]] as const;
const tileMove = (s: MapStock) => (s.changePct == null ? 'no price' : `${s.changePct > 0 ? '+' : s.changePct < 0 ? '−' : ''}${Math.abs(s.changePct).toFixed(2)}%`);
const RING = 'hover:z-[2] hover:outline hover:outline-2 hover:-outline-offset-2 hover:outline-text focus-visible:z-[3] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text';

const Tile = memo(function Tile({ stock, tier, reached, marked, onOpen, onReach }: { stock: MapStock; tier: number; reached: boolean; marked: boolean; onOpen: (symbol: string) => void; onReach: (symbol: string) => void }) {
  const [, height, font] = TIERS[tier]!;
  const move = tileMove(stock);
  const said = `${stock.symbol} ${move}${stock.detail ? `, ${stock.detail}` : ''}`;
  return (
    <button type="button" data-tile={stock.symbol} data-old={stock.old || undefined} data-marked={marked || undefined} tabIndex={reached ? 0 : -1} aria-label={said} title={said} onFocus={() => onReach(stock.symbol)} onClick={() => onOpen(stock.symbol)}
      className={cn('relative flex flex-col items-center justify-center whitespace-nowrap px-1.5 text-center leading-[1.2] tabular-nums data-[marked]:z-[2] data-[marked]:outline data-[marked]:outline-[3px] data-[marked]:-outline-offset-2 data-[marked]:outline-text', stock.changePct == null ? 'border border-dashed border-border2 text-text' : 'text-fill-on', RING)}
      style={{ flex: `1 1 ${Math.ceil(Math.max(stock.symbol.length * 0.74, 5) * font + 14 + (3 - tier) * 16)}px`, minHeight: height, fontSize: font, background: mapFill(stock.changePct == null ? null : mapStep(stock.changePct), stock.old) }}>
      <b>{stock.symbol}</b>
      <span>{move}</span>
    </button>
  );
}, (a, b) => a.tier === b.tier && a.reached === b.reached && a.marked === b.marked && a.onOpen === b.onOpen && a.onReach === b.onReach && a.stock.symbol === b.stock.symbol && a.stock.changePct === b.stock.changePct && a.stock.old === b.stock.old && a.stock.detail === b.stock.detail);

/**
 * Stocks as tiles in rows, under the head of their group. Every tile is large
 * enough for its name and its change, so none is an empty box: the picture grows
 * in height instead. The larger the size, the larger the tile, in four steps.
 * Arrow keys walk through the tiles; Enter opens one.
 */
export function TileMap({ groups, label, onOpen, onGroup, marked, most, compact = false, className }: {
  groups: readonly TileGroup[];
  label: string;
  onOpen: (symbol: string) => void;
  /** Makes the head of each group a button. */
  onGroup?: (name: string) => void;
  /** Tiles to outline, for a search. */
  marked?: ReadonlySet<string>;
  /** Shows this many of a group at first, the largest, and a button for the rest. */
  most?: number;
  /** Leaves out the two largest sizes, for a small place. */
  compact?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<string | null>(null);
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const reach = useCallback((symbol: string) => setAt(symbol), []);
  const largest = Math.max(1, ...groups.map((g) => g.stocks.reduce((a, s) => Math.max(a, s.size), 0)));
  const drawn = groups.map((g) => {
    const list = [...g.stocks].sort((a, b) => b.size - a.size);
    // A search shows what it found, wherever it stands.
    const cut = most !== undefined && !whole.has(g.name) && list.length > most ? list.filter((s, i) => i < most || marked?.has(s.symbol)) : list;
    return { ...g, list: cut, more: list.length - cut.length };
  });
  const first = drawn.find((g) => g.list.length)?.list[0]?.symbol;
  const reached = at !== null && drawn.some((g) => g.list.some((s) => s.symbol === at)) ? at : first;
  const walk = (e: KeyboardEvent) => {
    const from = e.target as HTMLElement;
    if (!from.dataset.tile) return;
    const tiles = Array.from(ref.current!.querySelectorAll<HTMLElement>('[data-tile]'));
    const i = tiles.indexOf(from);
    let to: HTMLElement | undefined;
    if (e.key === 'ArrowRight') to = tiles[i + 1];
    else if (e.key === 'ArrowLeft') to = tiles[i - 1];
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const down = e.key === 'ArrowDown';
      const here = from.getBoundingClientRect();
      const mid = here.left + here.width / 2;
      // The nearest row that way, then the tile of it that stands closest.
      let row: number | null = null;
      let least = Infinity;
      for (let k = i + (down ? 1 : -1); k >= 0 && k < tiles.length; k += down ? 1 : -1) {
        const r = tiles[k]!.getBoundingClientRect();
        if (down ? r.top <= here.top + 1 : r.top >= here.top - 1) continue;
        if (row === null) row = r.top;
        if (Math.abs(r.top - row) > 1) break;
        const aside = Math.abs(r.left + r.width / 2 - mid);
        if (aside < least) { least = aside; to = tiles[k]; }
      }
    } else return;
    e.preventDefault();
    to?.focus();
  };
  return (
    <div ref={ref} role="group" aria-label={label} onKeyDown={walk} className={cn('flex flex-col gap-2', className)}>
      {drawn.map((g) => (
        <div key={g.name} role="group" aria-label={g.name} data-group={g.name} style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${60 + Math.ceil(g.list.length / 12) * 44}px` }}>
          {onGroup ? (
            <button type="button" onClick={() => onGroup(g.name)} aria-label={`${g.name}${g.text ? `, ${g.text}` : ''}. Show this one`} className={cn('relative block min-h-[28px] w-full truncate px-2 text-left text-[13px] hover:underline max-[760px]:min-h-[44px]', g.background ? 'text-fill-on' : 'bg-hover text-text', RING)} style={{ background: g.background }}><b>{g.name}</b> {g.text}</button>
          ) : (
            <h3 className="min-h-[26px] truncate bg-hover px-2 text-[13px] font-normal leading-[26px] text-text" style={{ background: g.background }}><b>{g.name}</b> {g.text}</h3>
          )}
          <div className="flex flex-wrap gap-px pt-px">
            {g.list.map((s) => {
              const share = Math.sqrt(s.size / largest);
              return <Tile key={s.symbol} stock={s} tier={Math.max(compact ? 2 : 0, TIERS.findIndex(([from]) => share >= from))} reached={s.symbol === reached} marked={marked?.has(s.symbol) ?? false} onOpen={onOpen} onReach={reach} />;
            })}
            {g.more > 0 && <button type="button" onClick={() => setWhole(new Set([...Array.from(whole), g.name]))} className={cn('relative min-h-[44px] flex-1 whitespace-nowrap bg-hover px-3 text-[13px] text-accent', RING)}>Show {g.more} more<span className="sr-only"> of {g.name}</span></button>}
            {/* Takes the rest of the last row, so that its tiles keep their size. */}
            <span aria-hidden="true" className="h-0 basis-0" style={{ flexGrow: 999 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export interface PeekStock {
  symbol: string;
  name?: string;
  sector?: string | null;
  price: number | null;
  changePct: number | null;
  dayLow?: number | null;
  dayHigh?: number | null;
  /** Stored daily closes, oldest first. Left out until they exist. */
  closes?: readonly number[];
  freshness: FreshnessState;
  at?: Date | null;
}
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * A stock's name that opens a small preview: after 150ms of pointing, or at once
 * by click, tap or Enter. Escape closes it. It shows what the caller already has;
 * pointing at a name never causes a request.
 */
export function SymbolPeek({ stock, links, action, children, className }: { stock: PeekStock; links: ReadonlyArray<{ href: string; label: string }>; /** Something to do beside the links. */ action?: ReactNode; children?: ReactNode; className?: string }) {
  const id = useId();
  const name = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const later = (f: () => void, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(f, ms); };
  const show = () => {
    clearTimeout(timer.current);
    const b = name.current?.getBoundingClientRect();
    if (b) setAt({ left: Math.max(8, Math.min(window.innerWidth - 300, b.right + 10)), top: Math.max(8, Math.min(window.innerHeight - 230, b.top - 10)) });
  };
  const hide = () => { clearTimeout(timer.current); setAt(null); };
  useEffect(() => () => clearTimeout(timer.current), []);
  const open = at !== null;
  useEffect(() => {
    if (!open) return;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const inside = card.current?.contains(document.activeElement);
      hide();
      if (inside) name.current?.focus();
    };
    const away = (e: Event) => { if (!card.current?.contains(e.target as Node) && !name.current?.contains(e.target as Node)) hide(); };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('scroll', away, true);
    };
  }, [open]);
  const { closes } = stock;
  const low = closes ? Math.min(...closes) : 0;
  const span = closes ? Math.max(...closes) - low || 1 : 1;
  return (
    <>
      <button ref={name} type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
        onMouseEnter={() => later(show, 150)} onMouseLeave={() => later(hide, 200)}
        onClick={(e) => { show(); if (e.detail === 0) requestAnimationFrame(() => card.current?.querySelector<HTMLElement>('a')?.focus()); }}
        className={cn('min-h-[26px] min-w-[44px] text-left font-semibold text-text hover:text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', className)}>
        {children ?? stock.symbol}
      </button>
      {at && createPortal(
        <div ref={card} id={id} role="dialog" aria-label={`${stock.symbol}, preview`} onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={() => later(hide, 200)}
          className="fixed z-[90] flex w-[292px] flex-col gap-1.5 rounded-card border border-border2 bg-card px-3.5 py-3 text-[13px] text-text shadow-elev3" style={at}>
          <div className="flex items-center justify-between gap-2.5">
            <b className="text-[15px]">{stock.symbol}</b>
            <span className="truncate text-[12px] text-muted">{stock.sector ?? stock.name}</span>
            <button type="button" aria-label="Close preview" onClick={() => { hide(); name.current?.focus(); }} className="grid h-7 w-7 shrink-0 place-items-center rounded-tag hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><LineIcon name="close" size={14} /></button>
          </div>
          {stock.price == null ? <p>No live price</p> : <div className="flex justify-between tabular-nums"><b>{money(stock.price)}</b><Change value={stock.changePct} /></div>}
          {closes && closes.length > 1 && (
            <svg viewBox="0 0 264 54" aria-hidden="true" className="h-[54px] w-full"><polyline fill="none" stroke="var(--accent)" strokeWidth={1.8} points={closes.map((v, i) => `${((i * 264) / (closes.length - 1)).toFixed(1)},${(50 - ((v - low) / span) * 46).toFixed(1)}`).join(' ')} /></svg>
          )}
          <div className="flex justify-between text-[12px] text-muted"><span>{closes && closes.length > 1 ? `Last ${closes.length} days` : ''}</span>{stock.price != null && <FreshnessStamp state={stock.freshness} at={stock.at} />}</div>
          {stock.dayLow != null && stock.dayHigh != null && <div className="flex justify-between text-[12px] tabular-nums"><span className="text-muted">Day range</span><span>{money(stock.dayLow)} to {money(stock.dayHigh)}</span></div>}
          <div className="flex gap-4 border-t border-border pt-2">{links.map((l) => <UiLink key={l.href} href={l.href} className="text-accent hover:underline">{l.label}</UiLink>)}{action}</div>
        </div>,
        document.body,
      )}
    </>
  );
}
