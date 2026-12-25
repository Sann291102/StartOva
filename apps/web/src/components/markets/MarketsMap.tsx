'use client';

import { useMemo, useState } from 'react';
import { Button, Change, DataTable, SectorMap, SectorMapKey, SegmentedControl, SelectInput, Skeleton, TextInput, UiLink, Unavailable, mapFill, type DataColumn, type MapSector, type MapStock } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmtPrice, fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { usePhone } from '@/lib/hooks/usePhone';
import { eachOnce, known, onList, sectorMoves, valueCr, type SectorMove } from '@/lib/markets/stocks';
import { counts, sectorTone, stockTone, toneWords, type Moment } from '@/lib/markets/tone';
import { useFreshness } from '@/lib/markets/useFreshness';
import { useMoment } from '@/lib/markets/useMoment';
import { useSectors } from '@/lib/query/useSectors';
import { useWatchlists } from '@/lib/query/useWatchlists';
import { AXES, Bubbles, type Axis } from './Bubbles';
import { NOT_SORTED, SectorList } from './SectorList';
import { StockCard } from './StockCard';
import { StockName } from './StockName';

const axes = (Object.keys(AXES) as Axis[]).map((a) => <option key={a} value={a}>{AXES[a].label}</option>);

/** What a map draws. A stock whose traded value is unknown gets the smallest tile, not none. */
export function mapStocks(quotes: readonly DhanLiveQuote[], sectorOf: Readonly<Record<string, string>>, moment: Moment): MapStock[] {
  const values = quotes.map(valueCr);
  const least = Math.min(...values.filter((v): v is number => known(v) && v > 0), 1);
  return quotes.map((q, i) => {
    const tone = stockTone(q, moment);
    return {
      symbol: q.symbol,
      sector: sectorOf[q.symbol] ?? null,
      changePct: tone.why === 'none' ? null : q.changePct,
      size: Math.max(values[i] ?? 0, least),
      ...(tone.why === 'closed' || tone.why === 'stale' ? { grey: tone.why } : {}),
      detail: [q.displayName, known(q.ltp) && `₹${fmtPrice(q.ltp)}`, toneWords(tone, moment)].filter(Boolean).join(', '),
    };
  });
}

/** The heads of the map: how many stocks, and how the sector moved, in the colour of that move. */
export function mapSectors(moves: readonly SectorMove[], moment: Moment): Record<string, MapSector> {
  return Object.fromEntries(moves.map((m) => {
    const tone = sectorTone(m.changePct, moment);
    const move = m.changePct === null ? '' : `, ${m.changePct > 0 ? '+' : m.changePct < 0 ? '−' : ''}${Math.abs(m.changePct).toFixed(2)}%`;
    return [m.sector, { text: `${m.stocks} ${m.stocks === 1 ? 'stock' : 'stocks'}${move}`, background: mapFill(tone.step, tone.why === 'stale') }];
  }));
}

/** Boards "Markets-Map", "Markets-Bubbles", "Markets-Matrix" and "Phone-Map". */
export function MarketsMap() {
  const [params, set] = useAddress();
  const phone = usePhone();
  const fresh = useFreshness();
  const { stocks, status } = usePrices();
  const { sectorOf, industryOf, capOf, loading } = useSectors();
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
  const moment = useMoment(params.get('colours') === 'last');
  const sector = params.get('sector');
  const setSector = (v: string | null) => set({ sector: v }, true);

  const all = useMemo(() => eachOnce(stocks), [stocks]);
  const listed = useMemo(() => {
    if (!list) return all;
    const mine = onList(stocks, new Set(list.items.map((i) => i.symbol)));
    return all.filter((q) => mine.has(q.instrumentId || q.symbol));
  }, [all, stocks, list]);
  // An address with a sector nobody has shows everything, not an empty page.
  const only = sector !== null && listed.some((q) => (sectorOf[q.symbol] ?? NOT_SORTED) === sector) ? sector : null;
  const shown = useMemo(() => (only === null ? listed : listed.filter((q) => (sectorOf[q.symbol] ?? NOT_SORTED) === only)), [listed, sectorOf, only]);
  const moves = useMemo(() => sectorMoves(listed, sectorOf, capOf, (q) => counts(q, moment)), [listed, sectorOf, capOf, moment]);
  const tiles = useMemo(() => mapStocks(shown, sectorOf, moment), [shown, sectorOf, moment]);
  const heads = useMemo(() => mapSectors(moves, moment), [moves, moment]);
  const wanted = find.trim().toUpperCase();
  const marked = useMemo(() => new Set(wanted ? shown.filter((q) => q.symbol.startsWith(wanted) || q.displayName.toUpperCase().includes(wanted)).map((q) => q.symbol) : []), [shown, wanted]);
  const why = shown.map((q) => stockTone(q, moment).why);
  const unpriced = why.filter((w) => w === 'none').length;
  const old = why.filter((w) => w === 'stale').length;
  const unsorted = listed.filter((q) => !sectorOf[q.symbol]).length;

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
        {only && <Button variant="outline" onClick={() => setSector(null)}>All sectors</Button>}
        {!moment.open && <Button variant="outline" onClick={() => set({ colours: moment.lastSession ? null : 'last' }, true)}>{moment.lastSession ? 'Grey while closed' : 'Last session’s colours'}</Button>}
        {table}
        {!asTable && view !== 'tiles' && !phone && <SectorMapKey className="ml-auto" />}
      </div>
      {!asTable && (view === 'tiles' || phone) && <SectorMapKey className="overflow-x-auto pb-3" />}

      {!moment.open && !moment.lastSession && <p role="status" data-testid="map-closed" className="pb-2 text-[13px] text-muted">{moment.preOpen ? 'The exchange is in its pre-open, before trading starts at 09:15.' : 'The market is closed.'} Tiles are grey, with the change of the last session.</p>}
      {moment.stalled && <p role="status" data-testid="map-stalled" className="mb-2 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">No new price has come for more than two minutes. Tiles are grey until prices move again.</p>}
      {shown.length === 0 ? (
        <Unavailable reason={list ? 'None of the stocks on this list are F&O stocks with a price.' : 'The feed sends no stocks right now.'} />
      ) : asTable ? (
        <MapTable stocks={shown} sectorOf={sectorOf} fresh={fresh} moment={moment} />
      ) : view === 'bubbles' ? (
        <Bubbles stocks={shown} x={x} y={y} sized={sized} moment={moment} onOpen={setOpen} />
      ) : view === 'matrix' ? (
        <Matrix stocks={shown} moves={moves} sectorOf={sectorOf} moment={moment} marked={marked} onOpen={setOpen} />
      ) : (
        <SectorMap stocks={tiles} height={phone ? 600 : 650} label={only ? `${only}, ${shown.length} stocks` : `${shown.length} stocks by sector`} marked={marked} onOpen={setOpen} onSector={(s) => setSector(s === only ? null : s)} sectors={heads} />
      )}

      <p className="pt-2.5 text-[12px] text-muted" data-testid="map-count">
        {shown.length} {shown.length === 1 ? 'stock' : 'stocks'}{only ? ` of ${only}` : ` in ${moves.length} ${moves.length === 1 ? 'sector' : 'sectors'}`}.{moment.newest !== null && ` Newest price ${new Date(moment.newest).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' })}.`}{unpriced > 0 && ` ${unpriced} without a price: ${view === 'bubbles' ? 'only in the table' : 'grey'}.`}{old > 0 && ` ${old} with an old price: striped.`}{unsorted > 0 && ` ${unsorted} not classified yet.`}{' '}
        {view === 'tiles' && 'Tile size is the value traded that day, not the size of the company.'}
        {view === 'bubbles' && 'The largest are named.'}
        {view === 'matrix' && 'Every stock has the same size, the strongest first in each sector.'}
        {' '}{phone ? 'Touch a stock to see it.' : 'Press a stock to see it.'}
      </p>
      {!asTable && view === 'tiles' && listed.length > 0 && (
        <section aria-labelledby="map-sectors" className="pt-5">
          <h2 id="map-sectors" className="text-[14px] font-semibold">Every sector and its stocks</h2>
          <p className="pb-2 text-[12px] text-muted">These are all the F&O stocks StartOva has prices for; a sector of NSE also has smaller stocks without F&O. The change of a sector is that of its stocks, weighed by the market value Dhan publishes, so it can differ from the NSE index of a similar name.</p>
          <SectorList moves={moves} stocks={listed} sectorOf={sectorOf} industryOf={industryOf} moment={moment} open={only} onOpen={setSector} onStock={setOpen} />
        </section>
      )}
      <p className="text-[12px] text-muted">New to this? <UiLink href="/learning/library" className="text-accent hover:underline">Open the lessons</UiLink></p>
      <StockCard symbol={open} quote={all.find((q) => q.symbol === open)} sector={open ? sectorOf[open] : undefined} moment={moment} onClose={() => setOpen(null)} />
    </>
  );
}

function Matrix({ stocks, moves, sectorOf, moment, marked, onOpen }: { stocks: readonly DhanLiveQuote[]; moves: readonly SectorMove[]; sectorOf: Readonly<Record<string, string>>; moment: Moment; marked: ReadonlySet<string>; onOpen: (symbol: string) => void }) {
  const there = new Set(stocks.map((q) => sectorOf[q.symbol]));
  const rows = moves.filter((m) => there.has(m.sector));
  const rest = stocks.filter((q) => !sectorOf[q.symbol]);
  const line = (name: string, change: number | null | undefined, list: readonly DhanLiveQuote[]) => (
    <li key={name} className="grid grid-cols-[136px_minmax(0,1fr)] items-center border-b border-border py-1 max-[760px]:grid-cols-1">
      <h2 className="text-[13px] font-semibold text-text">{name} <span className="font-normal text-muted">{list.length}</span> {change !== undefined && <Change value={change} quiet={sectorTone(change, moment).why !== 'live'} className="font-normal" />}</h2>
      <div className="flex flex-wrap gap-0.5">
        {[...list].sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity)).map((q) => {
          const tone = stockTone(q, moment);
          const words = toneWords(tone, moment);
          return (
          <button key={q.symbol} type="button" onClick={() => onOpen(q.symbol)} aria-label={tone.why === 'none' ? `${q.symbol}, no price` : `${q.symbol} ${AXES.change.text(q.changePct!)}${words && `, ${words}`}`} data-marked={marked.has(q.symbol) || undefined}
            className="h-6 w-[76px] truncate px-1 text-[11px] text-fill-on hover:outline hover:outline-2 hover:-outline-offset-2 hover:outline-text focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text data-[marked]:outline data-[marked]:outline-[3px] data-[marked]:-outline-offset-2 data-[marked]:outline-text max-[760px]:h-11"
            style={{ background: mapFill(tone.step, tone.why === 'stale') }}>
            {q.symbol}
          </button>
          );
        })}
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

function MapTable({ stocks, sectorOf, fresh, moment }: { stocks: readonly DhanLiveQuote[]; sectorOf: Readonly<Record<string, string>>; fresh: ReturnType<typeof useFreshness>; moment: Moment }) {
  const columns: DataColumn<DhanLiveQuote>[] = [
    { key: 'name', label: 'Stock', align: 'left', sortBy: (q) => q.symbol, cell: (q) => <StockName symbol={q.symbol} quote={q} sector={sectorOf[q.symbol]} fresh={fresh} /> },
    { key: 'sector', label: 'Sector', align: 'left', hideOnPhone: true, sortBy: (q) => sectorOf[q.symbol], cell: (q) => sectorOf[q.symbol] ?? NOT_SORTED },
    { key: 'price', label: 'Price', sortBy: (q) => q.ltp, cell: (q) => (known(q.ltp) ? fmtPrice(q.ltp) : 'No price') },
    { key: 'change', label: 'Change', sortBy: (q) => q.changePct, cell: (q) => <Change value={q.changePct} quiet={stockTone(q, moment).why !== 'live'} /> },
    { key: 'value', label: 'Value, Cr', hideOnPhone: true, sortBy: valueCr, cell: (q) => { const v = valueCr(q); return v === null ? '–' : fmt(v); } },
    { key: 'gap', label: 'Gap at the open', hideOnPhone: true, sortBy: AXES.gap.of, cell: (q) => <Change value={AXES.gap.of(q)} /> },
  ];
  return <DataTable caption="Stocks of the map" columns={columns} rows={stocks} rowKey={(q) => q.symbol} maxHeight="max(420px, calc(100dvh - 262px))" />;
}
