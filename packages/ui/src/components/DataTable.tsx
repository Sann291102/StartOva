'use client';

import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';

export interface DataColumn<Row> {
  key: string;
  label: ReactNode;
  cell: (row: Row) => ReactNode;
  /** Makes the column sortable. Null sorts last in both directions: a missing price is not a low price. */
  sortBy?: (row: Row) => number | string | null | undefined;
  align?: 'left' | 'right';
  /** CSS width of the column. */
  width?: string;
  /** Leave the column out below 760px. Name, price and change always stay. */
  hideOnPhone?: boolean;
}

export interface DataSort {
  key: string;
  descending: boolean;
}

export interface DataTableProps<Row> {
  /** What the table lists, for screen readers. */
  caption: string;
  columns: ReadonlyArray<DataColumn<Row>>;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** Give both to keep the sort in the address; without them the table keeps it. */
  sort?: DataSort | null;
  onSort?: (sort: DataSort) => void;
  /** The body scrolls inside this height with the head fixed. Needed for long lists. */
  maxHeight?: number | string;
  selectedKey?: string | null;
  /** A click anywhere on a row. Keep a button or link in the row that does the same for the keyboard. */
  onRow?: (row: Row) => void;
  empty?: ReactNode;
  className?: string;
}

/** Above this many rows only the ones near the screen are drawn. */
const DRAW_ALL = 100;
const SPARE = 8;

export function sortRows<Row>(rows: readonly Row[], column: DataColumn<Row> | undefined, descending: boolean): readonly Row[] {
  const by = column?.sortBy;
  if (!by) return rows;
  const missing = (v: unknown) => v == null || (typeof v === 'number' && Number.isNaN(v));
  return [...rows].sort((a, b) => {
    const x = by(a);
    const y = by(b);
    if (missing(x) || missing(y)) return Number(missing(x)) - Number(missing(y));
    const order = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x! - y!;
    return descending ? -order : order;
  });
}

/**
 * The table of the design: 30px rows, quiet head that stays in view, figures to
 * the right. A real `<table>`; the first column is the row's heading.
 */
export function DataTable<Row>({ caption, columns, rows, rowKey, sort, onSort, maxHeight, selectedKey, onRow, empty, className }: DataTableProps<Row>) {
  const [own, setOwn] = useState<DataSort | null>(null);
  const active = sort === undefined ? own : sort;
  const sorted = useMemo(() => sortRows(rows, columns.find((c) => c.key === active?.key), !!active?.descending), [rows, columns, active?.key, active?.descending]);

  const box = useRef<HTMLDivElement>(null);
  const windowed = maxHeight != null && sorted.length > DRAW_ALL;
  const [view, setView] = useState({ top: 0, height: 600, row: 30 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!windowed || !el) return;
    const read = () => {
      const next = { top: el.scrollTop, height: el.clientHeight || 600, row: el.querySelector<HTMLElement>('tbody tr[data-row]')?.offsetHeight || 30 };
      setView((v) => (v.top === next.top && v.height === next.height && v.row === next.row ? v : next));
    };
    read();
    el.addEventListener('scroll', read, { passive: true });
    window.addEventListener('resize', read);
    return () => {
      el.removeEventListener('scroll', read);
      window.removeEventListener('resize', read);
    };
  }, [windowed]);

  // A table wider than its place is moved with the arrow keys, so it can be reached with Tab. One that fits is no stop.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const look = new ResizeObserver(() => setWide(el.scrollWidth > el.clientWidth + 1));
    look.observe(el);
    if (el.firstElementChild) look.observe(el.firstElementChild);
    return () => look.disconnect();
  }, [rows.length === 0]);
  const moves = maxHeight != null || wide;

  const from = windowed ? Math.max(0, Math.min(sorted.length - 1, Math.floor(view.top / view.row)) - SPARE) : 0;
  const to = windowed ? Math.min(sorted.length, from + Math.ceil(view.height / view.row) + 2 * SPARE) : sorted.length;

  const press = (c: DataColumn<Row>) => {
    // First press: figures from high to low, names from A to Z.
    const next = { key: c.key, descending: active?.key === c.key ? !active.descending : c.align !== 'left' };
    if (sort === undefined) setOwn(next);
    onSort?.(next);
  };
  const cell = (c: DataColumn<Row>, i: number) =>
    cn('h-row whitespace-nowrap border-b border-border px-2 font-normal', i === 0 && 'pl-0', c.align === 'left' || i === 0 ? 'text-left' : 'text-right', c.hideOnPhone && 'max-[760px]:hidden');
  const pressRow = (e: MouseEvent, row: Row) => {
    // What has its own action keeps it, and marking a figure to copy it is not a click.
    if ((e.target as Element).closest('a, button, input, select, textarea, label') || window.getSelection()?.toString()) return;
    onRow?.(row);
  };
  const gap = (height: number) => height > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height, padding: 0 }} /></tr>;

  if (rows.length === 0 && empty != null) return <div className={cn('py-3 text-[14px] text-text', className)}>{empty}</div>;
  return (
    <div ref={box} tabIndex={moves ? 0 : undefined} role={moves ? 'region' : undefined} aria-label={moves ? caption : undefined} className={cn('overflow-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', className)} style={{ maxHeight }}>
      <table aria-rowcount={sorted.length + 1} className="w-full border-separate border-spacing-0 tabular-nums text-text" style={{ fontSize: 'var(--row-font)' }}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr aria-rowindex={1}>
            {columns.map((c, i) => {
              const on = active?.key === c.key;
              return (
                <th key={c.key} scope="col" aria-sort={on ? (active!.descending ? 'descending' : 'ascending') : undefined} style={{ width: c.width }} className={cn(cell(c, i), 'sticky top-0 z-[1] !border-border2 bg-bg text-[12px] !font-medium text-muted')}>
                  {c.sortBy ? (
                    <button type="button" onClick={() => press(c)} className={cn('min-h-[24px] rounded-tag hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', on && 'font-semibold text-text')}>
                      {c.label}
                      <span aria-hidden="true">{on ? (active!.descending ? ' ↓' : ' ↑') : ''}</span>
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {gap(from * view.row)}
          {sorted.slice(from, to).map((row, n) => {
            const key = rowKey(row);
            return (
              <tr key={key} data-row="" aria-rowindex={from + n + 2} aria-selected={selectedKey === key || undefined} onClick={onRow && ((e) => pressRow(e, row))} className={cn('hover:bg-hover', onRow && 'cursor-pointer', selectedKey === key && 'bg-hover')}>
                {columns.map((c, i) => (i === 0 ? <th key={c.key} scope="row" className={cell(c, i)}>{c.cell(row)}</th> : <td key={c.key} className={cell(c, i)}>{c.cell(row)}</td>))}
              </tr>
            );
          })}
          {gap((sorted.length - to) * view.row)}
        </tbody>
      </table>
    </div>
  );
}
