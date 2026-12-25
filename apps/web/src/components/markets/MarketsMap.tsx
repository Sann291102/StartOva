'use client';

import { memo, useMemo, useState } from 'react';
import { Button, Change, DataTable, SectorMapKey, SegmentedControl, SelectInput, Skeleton, TextInput, TileMap, UiLink, Unavailable, mapFill, type DataColumn, type MapStock, type TileGroup } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmtPrice, fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { usePhone } from '@/lib/hooks/usePhone';
import { useSampled } from '@/lib/hooks/useSampled';
import { eachOnce, known, onList, sectorMoves, valueCr, type SectorMove } from '@/lib/markets/stocks';
import { counts, newestOf, sectorTone, shutWords, stockTone, toneWords, type Moment } from '@/lib/markets/tone';
import { useFreshness } from '@/lib/markets/useFreshness';
import { useMoment } from '@/lib/markets/useMoment';
import { useCashStocks } from '@/lib/query/useCashStocks';
import { useSectors } from '@/lib/query/useSectors';
import { useWatchlists } from '@/lib/query/useWatchlists';
import { AXES, Bubbles, type Axis } from './Bubbles';
import { NOT_SORTED, SectorList } from './SectorList';
import { StockCard } from './StockCard';
import { StockName } from './StockName';

const axes = (Object.keys(AXES) as Axis[]).map((a) => <option key={a} value={a}>{AXES[a].label}</option>);
/** A phone shows the largest of each sector first, or the page would be fifty screens long. */
const ON_PHONE = 24;
type Names = Readonly<Record<string, string>>;

/** What a map draws. A stock whose traded value is unknown gets the smallest tile, not none. */
export function mapStocks(quotes: readonly DhanLiveQuote[], sectorOf: Names, moment: Moment, sizeOf?: ReadonlyMap<string, number>): MapStock[] {
  return quotes.map((q) => {
    const tone = stockTone(q, moment);
    return {
      symbol: q.symbol,
      sector: sectorOf[q.symbol] ?? null,
      changePct: tone.why === 'none' ? null : q.changePct,
      size: Math.max(sizeOf?.get(q.symbol) ?? valueCr(q) ?? 0, 0.01),
      ...(tone.why === 'stale' ? { old: true } : {}),
      detail: [q.displayName, known(q.ltp) && `₹${fmtPrice(q.ltp)}`, toneWords(tone, q)].filter(Boolean).join(', '),
    };
  });
}

/** Tiles under their sectors, the most traded sector first and what has no sector last. */
export function bySector(tiles: readonly MapStock[], about: Readonly<Record<string, Pick<TileGroup, 'text' | 'background'>>> = {}): TileGroup[] {
  const groups = new Map<string, MapStock[]>();
  for (const t of tiles) {
    const name = t.sector ?? NOT_SORTED;
    const list = groups.get(name);
    if (list) list.push(t);
    else groups.set(name, [t]);
  }
  const size = (g: TileGroup) => (g.name === NOT_SORTED ? -1 : g.stocks.reduce((a, s) => a + s.size, 0));
  return Array.from(groups, ([name, stocks]) => ({ text: `${stocks.length} ${stocks.length === 1 ? 'stock' : 'stocks'}`, ...about[name], name, stocks })).sort((a, b) => size(b) - size(a));
}

/** The heads of the map: how many stocks, and how the sector moved, in the colour of that move. */
export function mapSectors(moves: readonly SectorMove[], moment: Moment): Record<string, Pick<TileGroup, 'text' | 'background'>> {
  return Object.fromEntries(moves.map((m) => {
    const tone = sectorTone(m.changePct, moment);
    const move = m.changePct === null ? '' : `, ${m.changePct > 0 ? '+' : m.changePct < 0 ? '−' : ''}${Math.abs(m.changePct).toFixed(2)}%`;
    return [m.sector, { text: `${m.stocks} ${m.stocks === 1 ? 'stock' : 'stocks'}${move}`, background: tone.step === null ? undefined : mapFill(tone.step, tone.why === 'stale') }];
  }));
}

/** Boards "Markets-Map", "Markets-Bubbles", "Markets-Matrix" and "Phone-Map", with every NSE share or only those in F&O. */
export function MarketsMap() {
  const [params] = useAddress();
  const { stocks, status } = usePrices();
  const sectors = useSectors();
  const { data: lists, isPending } = useWatchlists();
  const list = lists?.lists.find((l) => l.id === params.get('list'));
  const fo = params.get('stocks') === 'fo';
  const { cash, loading, failed } = useCashStocks(!fo && !list);
  const fresh = useFreshness();
  const feed = useMoment();
  const now = useMemo(() => ({ stocks, status, feed, fresh }), [stocks, status, feed, fresh]);
  const sampled = useSampled(now, fo || list ? 1_000 : 2_000);
  // The first prices are drawn at once.
  const at = sampled.stocks === null || sampled.status !== status ? now : sampled;

  // Drawn once everything that places a tile is there, so that no tile jumps.
  if (status === 'loading' || sectors.loading || isPending || loading) return <Skeleton className="h-[760px] w-full" />;
  if (status === 'unreachable') return <Unavailable reason="Live prices are unavailable right now, so there is no map to draw." detail="It comes back by itself when the prices do." />;
  return <MapBody stocks={at.stocks} cash={cash} failed={failed} feed={at.feed} fresh={at.fresh} sectorOf={sectors.sectorOf} industryOf={sectors.industryOf} capOf={sectors.capOf} lists={lists?.lists} />;
}

/** Drawn again when its sampled prices change, not with every tick of the feed. */
const MapBody = memo(function MapBody({ stocks, cash, failed, feed, fresh, sectorOf, industryOf, capOf, lists }: {
  stocks: DhanLiveQuote[] | null;
  cash: DhanLiveQuote[];
  failed: boolean;
  feed: Moment;
  fresh: ReturnType<typeof useFreshness>;
  sectorOf: Names;
  industryOf: Names;
  capOf: Readonly<Record<string, number>>;
  lists: NonNullable<ReturnType<typeof useWatchlists>['data']>['lists'] | undefined;
}) {
  const [params, set] = useAddress();
  const phone = usePhone();
  const [open, setOpen] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [x, setX] = useState<Axis>('change');
  const [y, setY] = useState<Axis>('range');
  const [sized, setSized] = useState(true);

  const view = params.get('view') === 'bubbles' ? 'bubbles' : params.get('view') === 'matrix' ? 'matrix' : 'tiles';
  const list = lists?.find((l) => l.id === params.get('list'));
  const fo = params.get('stocks') === 'fo';
  const asTable = params.get('table') === '1';
  const sector = params.get('sector');
  const setSector = (v: string | null) => set({ sector: v }, true);

  const all = useMemo(() => eachOnce([...(stocks ?? []), ...cash]), [stocks, cash]);
  // The newest day is that of all stocks drawn: a page with none of F&O has one too.
  const moment = useMemo<Moment>(() => ({ ...feed, session: newestOf(all).session ?? feed.session }), [feed, all]);
  // Colours follow every price, places only once a minute: a tile that moves while it is read is no use.
  const placed = useSampled(all, 60_000);
  const sizeOf = useMemo(() => new Map(placed.map((q) => [q.symbol, valueCr(q) ?? 0])), [placed]);
  const listed = useMemo(() => {
    if (!list) return all;
    const mine = onList(stocks, new Set(list.items.map((i) => i.symbol)));
    return all.filter((q) => mine.has(q.instrumentId || q.symbol));
  }, [all, stocks, list]);
  const nameOf = (q: DhanLiveQuote) => sectorOf[q.symbol] ?? NOT_SORTED;
  // An address with a sector nobody has shows everything, not an empty page.
  const only = sector !== null && listed.some((q) => nameOf(q) === sector) ? sector : null;
  const shown = useMemo(() => (only === null ? listed : listed.filter((q) => (sectorOf[q.symbol] ?? NOT_SORTED) === only)), [listed, sectorOf, only]);
  const moves = useMemo(() => sectorMoves(listed, sectorOf, capOf, (q) => counts(q, moment)), [listed, sectorOf, capOf, moment]);
  // One sector alone is drawn by its industries.
  const groups = useMemo(() => {
    const parts = only === null ? sectorOf : industryOf;
    return bySector(mapStocks(shown, parts, moment, sizeOf), mapSectors(only === null ? moves : sectorMoves(shown, industryOf, capOf, (q) => counts(q, moment)), moment));
  }, [shown, moves, moment, only, sectorOf, industryOf, capOf, sizeOf]);
  const wanted = find.trim().toUpperCase();
  const marked = useMemo(() => new Set(wanted ? shown.filter((q) => q.symbol.startsWith(wanted) || q.displayName.toUpperCase().includes(wanted)).map((q) => q.symbol) : []), [shown, wanted]);
  const why = useMemo(() => shown.map((q) => stockTone(q, moment).why), [shown, moment]);
  const unpriced = why.filter((w) => w === 'none').length;
  const old = why.filter((w) => w === 'stale').length;
  const unsorted = listed.filter((q) => !sectorOf[q.symbol]).length;
  const shut = shutWords(moment);
  const which = list ? list.id : fo ? 'fo' : 'all';

  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5 pb-3">
        <SegmentedControl label="Which stocks" value={which} onChange={(v) => set({ list: v === 'all' || v === 'fo' ? null : v, stocks: v === 'fo' ? 'fo' : null, sector: null }, true)} options={[{ value: 'all', label: 'All NSE stocks' }, { value: 'fo', label: 'F&O stocks' }, ...(lists ?? []).filter((l) => l.items.length > 0).map((l) => ({ value: l.id, label: l.name }))]} />
        <SegmentedControl label="Picture" value={view} onChange={(v) => set({ view: v === 'tiles' ? null : v, table: null }, true)} options={[{ value: 'tiles', label: 'Tiles' }, { value: 'bubbles', label: 'Bubbles' }, { value: 'matrix', label: 'Matrix' }]} />
        <SelectInput aria-label="Sector" value={only ?? ''} onChange={(e) => setSector(e.target.value || null)} className="!w-[210px]">
          <option value="">All sectors</option>
          {moves.map((m) => m.sector).sort().map((s) => <option key={s} value={s}>{s}</option>)}
          {unsorted > 0 && <option value={NOT_SORTED}>{NOT_SORTED}</option>}
        </SelectInput>
        {view === 'bubbles' && !asTable && (
          <>
            <label className="flex items-center gap-2 text-[13px] text-muted">Across <SelectInput value={x} onChange={(e) => setX(e.target.value as Axis)} className="!w-auto">{axes}</SelectInput></label>
            <label className="flex items-center gap-2 text-[13px] text-muted">Up <SelectInput value={y} onChange={(e) => setY(e.target.value as Axis)} className="!w-auto">{axes}</SelectInput></label>
            <label className="flex items-center gap-2 text-[13px] text-muted">Size <SelectInput value={sized ? 'value' : 'same'} onChange={(e) => setSized(e.target.value === 'value')} className="!w-auto"><option value="value">Traded value</option><option value="same">All the same</option></SelectInput></label>
          </>
        )}
        {!asTable && !phone && <TextInput type="search" aria-label="Find on map" placeholder="Find on map" value={find} maxLength={40} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { const first = Array.from(marked)[0]; if (e.key === 'Enter' && first) setOpen(first); }} className="!w-[170px]" />}
        <Button variant="outline" onClick={() => set({ table: asTable ? null : '1' }, true)}>{asTable ? 'Show the picture' : 'Show as table'}</Button>
      </div>
      {!asTable && <SectorMapKey className="overflow-x-auto pb-3" />}

      {shut && <p role="status" data-testid="map-closed" className="pb-2 text-[13px] text-muted">{shut}</p>}
      {moment.stalled && <p role="status" data-testid="map-stalled" className="mb-2 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">No new price has come for more than two minutes. Tiles are striped until prices move again.</p>}
      {failed && <p role="status" data-testid="map-only-fo" className="mb-2 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">The stocks outside F&O cannot be read right now. These are the F&O stocks.</p>}
      {shown.length === 0 ? (
        <Unavailable reason={list ? 'None of the stocks on this list are F&O stocks with a price.' : 'The feed sends no stocks right now.'} />
      ) : asTable ? (
        <MapTable stocks={shown} sectorOf={sectorOf} industryOf={industryOf} fresh={fresh} />
      ) : view === 'bubbles' ? (
        <Bubbles stocks={shown} x={x} y={y} sized={sized} moment={moment} marked={marked} onOpen={setOpen} />
      ) : view === 'matrix' ? (
        <Matrix stocks={shown} moves={moves} sectorOf={sectorOf} moment={moment} marked={marked} onOpen={setOpen} />
      ) : (
        <TileMap groups={groups} label={only ? `${only}, ${shown.length} stocks` : `${shown.length} stocks by sector`} marked={marked} most={phone ? ON_PHONE : undefined} onOpen={setOpen} onGroup={only === null ? setSector : undefined} />
      )}

      <p className="pt-2.5 text-[12px] text-muted" data-testid="map-count">
        {shown.length} {shown.length === 1 ? 'stock' : 'stocks'}{only ? ` of ${only}` : ` in ${moves.length} ${moves.length === 1 ? 'sector' : 'sectors'}`}.{moment.newest !== null && ` Newest price ${new Date(moment.newest).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' })}.`}{unpriced > 0 && ` ${unpriced} without a price${view === 'bubbles' ? ', only in the list and the table' : ''}.`}{old > 0 && ` ${old} not traded in this session: striped, with the change of their last one.`}{unsorted > 0 && ` ${unsorted} not classified yet.`}{' '}
        {view === 'tiles' && 'A larger tile means more value traded that day, not a larger company.'}
        {view === 'matrix' && 'Every stock has the same size, the strongest first in each sector.'}
        {' '}{phone ? 'Touch a stock to see it.' : 'Press a stock to see it.'} The change of a sector is that of its stocks, weighed by the market value Dhan publishes, so it can differ from the NSE index of a similar name.
      </p>
      {!asTable && view === 'bubbles' && listed.length > 0 && (
        <section aria-labelledby="map-sectors" className="pt-5">
          <h2 id="map-sectors" className="pb-1 text-[14px] font-semibold">Every stock of the picture, by sector</h2>
          <SectorList moves={moves} stocks={listed} sectorOf={sectorOf} industryOf={industryOf} moment={moment} open={only} onOpen={setSector} onStock={setOpen} />
        </section>
      )}
      <p className="text-[12px] text-muted">New to this? <UiLink href="/learning/library" className="text-accent hover:underline">Open the lessons</UiLink></p>
      <StockCard symbol={open} quote={open ? all.find((q) => q.symbol === open) : undefined} sector={open ? sectorOf[open] : undefined} onClose={() => setOpen(null)} />
    </>
  );
});

/** Every stock as a tile of one size, so that sectors can be compared by eye. */
const Matrix = memo(function Matrix({ stocks, moves, sectorOf, moment, marked, onOpen }: { stocks: readonly DhanLiveQuote[]; moves: readonly SectorMove[]; sectorOf: Names; moment: Moment; marked: ReadonlySet<string>; onOpen: (symbol: string) => void }) {
  const groups = new Map<string, DhanLiveQuote[]>();
  for (const q of stocks) {
    const name = sectorOf[q.symbol] ?? NOT_SORTED;
    const list = groups.get(name);
    if (list) list.push(q);
    else groups.set(name, [q]);
  }
  const names = [...moves.map((m) => m.sector).filter((s) => groups.has(s)), ...(groups.has(NOT_SORTED) ? [NOT_SORTED] : [])];
  return (
    <ul aria-label="Stocks by sector">
      {names.map((name) => {
        const list = groups.get(name)!;
        const change = moves.find((m) => m.sector === name)?.changePct;
        return (
          <li key={name} className="grid grid-cols-[136px_minmax(0,1fr)] items-start border-b border-border py-1.5 max-[760px]:grid-cols-1" style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${20 + Math.ceil(list.length / 13) * 40}px` }}>
            <h2 className="pt-1 text-[13px] font-semibold text-text">{name} <span className="font-normal text-muted">{list.length}</span> {change !== undefined && <Change value={change} className="block font-normal" />}</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-0.5">
              {[...list].sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity)).map((q) => {
                const tone = stockTone(q, moment);
                const move = tone.why === 'none' ? 'no price' : `${q.changePct! > 0 ? '+' : q.changePct! < 0 ? '−' : ''}${Math.abs(q.changePct!).toFixed(2)}%`;
                const said = [`${q.symbol} ${move}`, q.displayName, known(q.ltp) && `₹${fmtPrice(q.ltp)}`, toneWords(tone, q)].filter(Boolean).join(', ');
                return (
                  <button key={q.symbol} type="button" onClick={() => onOpen(q.symbol)} aria-label={said} title={said} data-marked={marked.has(q.symbol) || undefined}
                    className={`flex min-h-[38px] flex-col items-center justify-center px-0.5 leading-[1.2] tabular-nums ${tone.step === null ? 'border border-dashed border-border2 text-text' : 'text-fill-on'} text-[11px] hover:outline hover:outline-2 hover:-outline-offset-2 hover:outline-text focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text data-[marked]:outline data-[marked]:outline-[3px] data-[marked]:-outline-offset-2 data-[marked]:outline-text max-[760px]:min-h-[44px]`}
                    style={{ background: mapFill(tone.step, tone.why === 'stale') }}>
                    <b className={q.symbol.length > 12 ? 'text-[10px]' : undefined}>{q.symbol}</b>
                    <span>{move}</span>
                  </button>
                );
              })}
            </div>
          </li>
        );
      })}
    </ul>
  );
});

function MapTable({ stocks, sectorOf, industryOf, fresh }: { stocks: readonly DhanLiveQuote[]; sectorOf: Names; industryOf: Names; fresh: ReturnType<typeof useFreshness> }) {
  const columns: DataColumn<DhanLiveQuote>[] = [
    { key: 'name', label: 'Stock', align: 'left', sortBy: (q) => q.symbol, cell: (q) => <StockName symbol={q.symbol} quote={q} sector={sectorOf[q.symbol]} fresh={fresh} /> },
    { key: 'company', label: 'Company', align: 'left', hideOnPhone: true, sortBy: (q) => q.displayName, cell: (q) => q.displayName },
    { key: 'sector', label: 'Sector', align: 'left', hideOnPhone: true, sortBy: (q) => sectorOf[q.symbol], cell: (q) => sectorOf[q.symbol] ?? NOT_SORTED },
    { key: 'industry', label: 'Industry', align: 'left', hideOnPhone: true, sortBy: (q) => industryOf[q.symbol], cell: (q) => industryOf[q.symbol] ?? '–' },
    { key: 'price', label: 'Price', sortBy: (q) => q.ltp, cell: (q) => (known(q.ltp) ? fmtPrice(q.ltp) : 'No price') },
    { key: 'change', label: 'Change', sortBy: (q) => q.changePct, cell: (q) => <Change value={q.changePct} /> },
    { key: 'value', label: 'Value, Cr', hideOnPhone: true, sortBy: valueCr, cell: (q) => { const v = valueCr(q); return v === null ? '–' : fmt(v); } },
    { key: 'gap', label: 'Gap at the open', hideOnPhone: true, sortBy: AXES.gap.of, cell: (q) => <Change value={AXES.gap.of(q)} /> },
  ];
  return <DataTable caption="Stocks of the map" columns={columns} rows={stocks} rowKey={(q) => q.symbol} maxHeight="max(420px, calc(100dvh - 262px))" />;
}
