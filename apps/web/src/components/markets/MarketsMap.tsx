'use client';

import { useMemo, useState } from 'react';
import { Button, Change, DataTable, SectorMap, SectorMapKey, SegmentedControl, SelectInput, Skeleton, TextInput, UiLink, Unavailable, mapStep, type DataColumn, type MapStock } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmtPrice, fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { usePhone } from '@/lib/hooks/usePhone';
import { eachOnce, known, onList, sectorMoves, valueCr } from '@/lib/markets/stocks';
import { useFreshness } from '@/lib/markets/useFreshness';
import { useSectors } from '@/lib/query/useSectors';
import { useWatchlists } from '@/lib/query/useWatchlists';
import { AXES, Bubbles, type Axis } from './Bubbles';
import { StockCard } from './StockCard';
import { StockName } from './StockName';

const NOT_SORTED = 'Not classified';
const axes = (Object.keys(AXES) as Axis[]).map((a) => <option key={a} value={a}>{AXES[a].label}</option>);

/** What a map draws. A stock whose traded value is unknown gets the smallest tile, not none. */
export function mapStocks(quotes: readonly DhanLiveQuote[], sectorOf: Readonly<Record<string, string>>): MapStock[] {
  const values = quotes.map(valueCr);
  const least = Math.min(...values.filter((v): v is number => known(v) && v > 0), 1);
  return quotes.map((q, i) => ({ symbol: q.symbol, sector: sectorOf[q.symbol] ?? null, changePct: known(q.ltp) ? q.changePct : null, size: Math.max(values[i] ?? 0, least) }));
}

/** Boards "Markets-Map", "Markets-Bubbles", "Markets-Matrix" and "Phone-Map". */
export function MarketsMap() {
  const [params, set] = useAddress();
  const phone = usePhone();
  const fresh = useFreshness();
  const { stocks, status } = usePrices();
  const { sectorOf, loading } = useSectors();
  const { data: lists, isPending } = useWatchlists();
  const [open, setOpen] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [x, setX] = useState<Axis>('change');
  const [y, setY] = useState<Axis>('range');
  const [sized, setSized] = useState(true);

  const view = params.get('view') === 'bubbles' ? 'bubbles' : params.get('view') === 'matrix' ? 'matrix' : 'tiles';
  const listId = params.get('list');
  const list = lists?.lists.find((l) => l.id === listId);
  const asTable = params.get('table') === '1';

  const all = useMemo(() => eachOnce(stocks), [stocks]);
  const shown = useMemo(() => {
    if (!list) return all;
    const mine = onList(stocks, new Set(list.items.map((i) => i.symbol)));
    return all.filter((q) => mine.has(q.instrumentId || q.symbol));
  }, [all, stocks, list]);
  const tiles = useMemo(() => mapStocks(shown, sectorOf), [shown, sectorOf]);
  const wanted = find.trim().toUpperCase();
  const marked = useMemo(() => new Set(wanted ? shown.filter((q) => q.symbol.startsWith(wanted) || q.displayName.toUpperCase().includes(wanted)).map((q) => q.symbol) : []), [shown, wanted]);
  const unpriced = shown.filter((q) => !known(q.ltp) || !known(q.changePct)).length;

  // Drawn once everything that places a tile is there, so that no tile jumps.
  if (status === 'loading' || loading || isPending) return <Skeleton className="h-[760px] w-full" />;
  if (status === 'unreachable') return <Unavailable reason="Live prices are unavailable right now, so there is no map to draw." detail="It comes back by itself when the prices do." />;

  const table = (
    <Button variant="outline" onClick={() => set({ table: asTable ? null : '1' }, true)}>{asTable ? 'Show the picture' : 'Show as table'}</Button>
  );
  const views = <SegmentedControl label="Picture" value={view} onChange={(v) => set({ view: v === 'tiles' ? null : v, table: null }, true)} options={[{ value: 'tiles', label: 'Tiles' }, { value: 'bubbles', label: 'Bubbles' }, { value: 'matrix', label: 'Matrix' }]} />;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5 pb-3">
        {lists && lists.lists.some((l) => l.items.length > 0) && (
          <SegmentedControl label="Which stocks" value={list ? list.id : 'all'} onChange={(v) => set({ list: v === 'all' ? null : v }, true)} options={[{ value: 'all', label: 'F&O stocks' }, ...lists.lists.filter((l) => l.items.length > 0).map((l) => ({ value: l.id, label: l.name }))]} />
        )}
        {views}
        {view === 'bubbles' && !asTable && (
          <>
            <label className="flex items-center gap-2 text-[13px] text-muted">Across <SelectInput value={x} onChange={(e) => setX(e.target.value as Axis)} className="!w-auto">{axes}</SelectInput></label>
            <label className="flex items-center gap-2 text-[13px] text-muted">Up <SelectInput value={y} onChange={(e) => setY(e.target.value as Axis)} className="!w-auto">{axes}</SelectInput></label>
            <label className="flex items-center gap-2 text-[13px] text-muted">Size <SelectInput value={sized ? 'value' : 'same'} onChange={(e) => setSized(e.target.value === 'value')} className="!w-auto"><option value="value">Traded value</option><option value="same">All the same</option></SelectInput></label>
          </>
        )}
        {view !== 'bubbles' && !asTable && !phone && <TextInput type="search" aria-label="Find on map" placeholder="Find on map" value={find} maxLength={40} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { const first = Array.from(marked)[0]; if (e.key === 'Enter' && first) setOpen(first); }} className="!w-[170px]" />}
        {table}
        {!asTable && view !== 'tiles' && !phone && <SectorMapKey className="ml-auto" />}
      </div>
      {!asTable && (view === 'tiles' || phone) && <SectorMapKey className="overflow-x-auto pb-3" />}

      {shown.length === 0 ? (
        <Unavailable reason={list ? 'None of the stocks on this list are F&O stocks with a price.' : 'The feed sends no stocks right now.'} />
      ) : asTable ? (
        <MapTable stocks={shown} sectorOf={sectorOf} fresh={fresh} />
      ) : view === 'bubbles' ? (
        <Bubbles stocks={shown} x={x} y={y} sized={sized} onOpen={setOpen} />
      ) : view === 'matrix' ? (
        <Matrix stocks={shown} sectorOf={sectorOf} marked={marked} onOpen={setOpen} />
      ) : (
        <SectorMap stocks={tiles} height={phone ? 600 : 650} label={`${shown.length} stocks by sector`} marked={marked} onOpen={setOpen} />
      )}

      <p className="pt-2.5 text-[12px] text-muted" data-testid="map-count">
        {shown.length} {shown.length === 1 ? 'stock' : 'stocks'}.{unpriced > 0 && ` ${unpriced} without a price today: ${view === 'bubbles' ? 'only in the table' : 'grey'}.`}{' '}
        {view === 'tiles' && 'Tile size is today’s traded value. StartOva has no market value for every stock, so size never means company size.'}
        {view === 'bubbles' && 'The largest are named.'}
        {view === 'matrix' && 'Every stock has the same size, the strongest first in each sector.'}
        {' '}{phone ? 'Touch a stock to see it.' : 'Press a stock to see it.'}
      </p>
      <p className="text-[12px] text-muted">New to this? <UiLink href="/learning/library" className="text-accent hover:underline">Open the lessons</UiLink></p>
      <StockCard symbol={open} quote={all.find((q) => q.symbol === open)} sector={open ? sectorOf[open] : undefined} onClose={() => setOpen(null)} />
    </>
  );
}

function Matrix({ stocks, sectorOf, marked, onOpen }: { stocks: readonly DhanLiveQuote[]; sectorOf: Readonly<Record<string, string>>; marked: ReadonlySet<string>; onOpen: (symbol: string) => void }) {
  const rows = sectorMoves(stocks, sectorOf);
  const rest = stocks.filter((q) => !sectorOf[q.symbol]);
  const line = (name: string, change: number | null | undefined, list: readonly DhanLiveQuote[]) => (
    <li key={name} className="grid grid-cols-[136px_minmax(0,1fr)] items-center border-b border-border py-1 max-[760px]:grid-cols-1">
      <h2 className="text-[13px] font-semibold text-text">{name} {change !== undefined && <Change value={change} className="font-normal" />}</h2>
      <div className="flex flex-wrap gap-0.5">
        {[...list].sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity)).map((q) => (
          <button key={q.symbol} type="button" onClick={() => onOpen(q.symbol)} aria-label={known(q.changePct) ? `${q.symbol} ${AXES.change.text(q.changePct)}` : `${q.symbol}, no price`} data-marked={marked.has(q.symbol) || undefined}
            className="h-6 w-[76px] truncate px-1 text-[11px] text-fill-on hover:outline hover:outline-2 hover:-outline-offset-2 hover:outline-text focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text data-[marked]:outline data-[marked]:outline-[3px] data-[marked]:-outline-offset-2 data-[marked]:outline-text max-[760px]:h-11"
            style={{ background: known(q.changePct) ? `var(--map-${mapStep(q.changePct)})` : 'var(--map-none)' }}>
            {q.symbol}
          </button>
        ))}
      </div>
    </li>
  );
  return (
    <ul aria-label="Stocks by sector">
      {rows.map((r) => line(r.sector, r.changePct, stocks.filter((q) => sectorOf[q.symbol] === r.sector)))}
      {rest.length > 0 && line(NOT_SORTED, undefined, rest)}
    </ul>
  );
}

function MapTable({ stocks, sectorOf, fresh }: { stocks: readonly DhanLiveQuote[]; sectorOf: Readonly<Record<string, string>>; fresh: ReturnType<typeof useFreshness> }) {
  const columns: DataColumn<DhanLiveQuote>[] = [
    { key: 'name', label: 'Stock', align: 'left', sortBy: (q) => q.symbol, cell: (q) => <StockName symbol={q.symbol} quote={q} sector={sectorOf[q.symbol]} fresh={fresh} /> },
    { key: 'sector', label: 'Sector', align: 'left', hideOnPhone: true, sortBy: (q) => sectorOf[q.symbol], cell: (q) => sectorOf[q.symbol] ?? NOT_SORTED },
    { key: 'price', label: 'Price', sortBy: (q) => q.ltp, cell: (q) => (known(q.ltp) ? fmtPrice(q.ltp) : 'No price') },
    { key: 'change', label: 'Change', sortBy: (q) => q.changePct, cell: (q) => <Change value={q.changePct} /> },
    { key: 'value', label: 'Value, Cr', hideOnPhone: true, sortBy: valueCr, cell: (q) => { const v = valueCr(q); return v === null ? '–' : fmt(v); } },
    { key: 'gap', label: 'Gap at the open', hideOnPhone: true, sortBy: AXES.gap.of, cell: (q) => <Change value={AXES.gap.of(q)} /> },
  ];
  return <DataTable caption="Stocks of the map" columns={columns} rows={stocks} rowKey={(q) => q.symbol} maxHeight="max(420px, calc(100dvh - 262px))" />;
}
