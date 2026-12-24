'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { sortStocks, type ListSort } from '@/lib/intelligence/stage/filter';
import type { StageStock } from '@/lib/intelligence/stage/model';
import { fmtPct, fmtPrice } from '../ui';
import { STAGE } from './light';

const REFRESH_MS = 1000;
const COLUMNS: { key: ListSort | null; label: string; numeric?: boolean; title?: string }[] = [
  { key: 'symbol', label: 'Stock' },
  { key: 'move', label: 'Move', numeric: true },
  { key: 'price', label: 'Last price', numeric: true },
  { key: null, label: 'Prev close', numeric: true },
  { key: null, label: 'Open', numeric: true },
  { key: null, label: 'Day low', numeric: true },
  { key: null, label: 'Day high', numeric: true },
  { key: 'setup', label: 'Setup' },
  { key: 'checks', label: 'Checks held', numeric: true, title: 'How many of the structure checks that could be read hold on closed candles. A count, not a probability.' },
  { key: 'sector', label: 'Sector' },
];

/**
 * The stage as a table: every stock a filter keeps, sortable by column, each
 * row opening the same record a panel opens. Rows refresh once a second, so
 * the row under the pointer does not jump several times a second.
 */
export function StageList({ stocks, matches, onOpen }: { stocks: StageStock[]; matches: ReadonlySet<string> | null; onOpen: (symbol: string) => void }) {
  const [sort, setSort] = useState<{ key: ListSort; descending: boolean }>({ key: 'move', descending: true });
  const latest = useRef(stocks);
  latest.current = stocks;
  const [rows, setRows] = useState(stocks);
  useEffect(() => {
    const t = setInterval(() => setRows(latest.current), REFRESH_MS);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    setRows((r) => (r.length === stocks.length ? r : stocks));
  }, [stocks]);
  const shown = useMemo(() => sortStocks(matches ? rows.filter((s) => matches.has(s.symbol)) : rows, sort.key, sort.descending), [rows, matches, sort]);
  // Text columns read best from A, numbers from the largest.
  const choose = (key: ListSort, numeric = false) => setSort((s) => (s.key === key ? { key, descending: !s.descending } : { key, descending: numeric }));

  return (
    <div className="h-full overflow-auto" data-testid="stage-list" tabIndex={0} role="region" aria-label="All stocks as a list">
      <table className="w-full min-w-[980px] border-collapse text-[13px]">
        <thead className="sticky top-0 z-10 bg-[#fbfcfc]">
          <tr>
            {COLUMNS.map((c) => (
              <th
                key={c.label}
                scope="col"
                title={c.title}
                aria-sort={c.key && sort.key === c.key ? (sort.descending ? 'descending' : 'ascending') : undefined}
                className={`border-b border-[#b9c4bf] px-3 py-2 font-semibold ${c.numeric ? 'text-right' : 'text-left'}`}
              >
                {c.key ? (
                  <button type="button" onClick={() => choose(c.key!, c.numeric)} className="hover:underline">
                    {c.label}
                    <span aria-hidden> {sort.key === c.key ? (sort.descending ? '↓' : '↑') : ''}</span>
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((s) => (
            <Row key={s.symbol} s={s} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
      {shown.length === 0 && <p className={`px-3 py-6 text-sm ${STAGE.muted}`}>No stock matches. Clear a filter to see more.</p>}
    </div>
  );
}

const Row = memo(function Row({ s, onOpen }: { s: StageStock; onOpen: (symbol: string) => void }) {
  const num = 'px-3 py-1.5 text-right tabular-nums';
  return (
    <tr data-testid="stage-list-row" data-symbol={s.symbol} className="border-b border-[#e6ebe8] hover:bg-[#f0f4f2]">
      <th scope="row" className="px-3 py-1.5 text-left font-semibold">
        <button type="button" onClick={() => onOpen(s.symbol)} title={s.name} className="hover:underline">
          {s.symbol}
        </button>
      </th>
      <td className={`${num} font-semibold ${s.pct > 0 ? STAGE.up : s.pct < 0 ? STAGE.down : ''}`}>{fmtPct(s.pct)}</td>
      <td className={num}>{fmtPrice(s.ltp)}</td>
      <td className={num}>{fmtPrice(s.previousClose)}</td>
      <td className={num}>{fmtPrice(s.open)}</td>
      <td className={num}>{fmtPrice(s.low)}</td>
      <td className={num}>{fmtPrice(s.high)}</td>
      <td className="px-3 py-1.5">{s.state ?? '—'}</td>
      <td className={num}>{s.checks ? `${s.checks.held} of ${s.checks.of}` : '—'}</td>
      <td className="px-3 py-1.5">{s.sector ?? '—'}</td>
    </tr>
  );
});
