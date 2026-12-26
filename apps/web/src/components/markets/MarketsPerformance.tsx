'use client';

import { useMemo } from 'react';
import { BreadthBar, Change, DataTable, RankedBars, Section, SegmentedControl, Skeleton, Unavailable, cn, type DataColumn, type RankedRow } from '@startova/ui';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { breadthOf } from '@/lib/markets/homeSummary';
import { PERIODS, moveSince, sectorSince, type Period } from '@/lib/markets/daily';
import { eachOnce, known, sectorMoves, type SectorMove } from '@/lib/markets/stocks';
import { useDaily } from '@/lib/query/useDaily';
import { counts } from '@/lib/markets/tone';
import { useMoment } from '@/lib/markets/useMoment';
import { useSectors } from '@/lib/query/useSectors';

const OF = [{ value: 'sectors', label: 'Sectors' }, { value: 'indices', label: 'Indices' }, { value: 'stocks', label: 'Stocks' }, { value: 'commodities', label: 'Commodities' }] as const;
type Of = (typeof OF)[number]['value'];

/**
 * Board "Markets-Performance": today, and from the stored daily candles a week and longer. A period without a source is
 * not shown.
 */
export function MarketsPerformance() {
  const [params, set] = useAddress();
  const { quotes, sectors, stocks, commodities, status } = usePrices();
  const { names, has, day } = useDaily();
  const { sectorOf, capOf, loading } = useSectors();
  const moment = useMoment();
  const of: Of = OF.find((o) => o.value === params.get('of'))?.value ?? 'sectors';
  const all = useMemo(() => eachOnce(stocks), [stocks]);
  const moves = useMemo(() => sectorMoves(all, sectorOf, capOf, (q) => counts(q, moment)), [all, sectorOf, capOf, moment]);
  const breadth = breadthOf(all);
  const since = useMemo(() => Object.fromEntries(PERIODS.map((p) => [p.key, sectorSince(all, sectorOf, names, p.key, capOf)])) as Record<Period, Map<string, number>>, [all, sectorOf, names, capOf]);
  const table = params.get('as') === 'table';

  if (status === 'loading') return <Skeleton className="h-[480px] w-full" />;
  if (status === 'unreachable') return <Unavailable reason="Live prices are unavailable right now, so nothing can be compared." />;

  const ranked = (list: ReadonlyArray<{ symbol: string; displayName: string; changePct: number | null }>): RankedRow[] =>
    list.filter((q) => known(q.changePct)).sort((a, b) => b.changePct! - a.changePct!).map((q) => ({ key: q.symbol, label: q.displayName, value: q.changePct }));
  const stockRows = ranked(all.map((q) => ({ ...q, displayName: q.symbol }))).map((r) => ({ ...r, href: `/trade?symbol=${encodeURIComponent(r.key)}` }));
  const indices = [...(quotes ?? []), ...(sectors ?? []).filter((s) => !quotes?.some((q) => q.symbol === s.symbol))];
  /** A week and a month, where the history has them: the same rows with another figure. */
  const longer: Array<[string, RankedRow[]]> = !has ? [] : PERIODS.slice(0, 2).flatMap(({ key, title }): Array<[string, RankedRow[]]> => {
    if (of === 'sectors') return [[title, moves.filter((m) => since[key].has(m.sector)).map((m) => ({ key: m.sector, label: m.sector, value: since[key].get(m.sector)!, href: `/markets?cat=stocks&sector=${encodeURIComponent(m.sector)}` })).sort((a, b) => b.value - a.value)]];
    const list = ranked((of === 'indices' ? indices : of === 'stocks' ? all.map((q) => ({ ...q, displayName: q.symbol })) : []).map((q) => ({ symbol: q.symbol, displayName: q.displayName, changePct: moveSince(q.ltp, names[q.symbol], key) })));
    if (of !== 'stocks') return list.length > 0 ? [[title, list]] : [];
    const linked = list.map((r) => ({ ...r, href: `/trade?symbol=${encodeURIComponent(r.key)}` }));
    return linked.length === 0 ? [] : [[`${title}, rose most`, linked.filter((r) => r.value! > 0).slice(0, 12)], [`${title}, fell most`, linked.filter((r) => r.value! < 0).slice(-12).reverse()]];
  });
  const bars: Array<[string, RankedRow[]]> = [...{
    sectors: [['1 day', moves.map((m) => ({ key: m.sector, label: m.sector, value: m.changePct, href: `/markets?cat=stocks&sector=${encodeURIComponent(m.sector)}` }))] as [string, RankedRow[]]],
    indices: [['1 day', ranked(indices)] as [string, RankedRow[]]],
    stocks: [['1 day, rose most', stockRows.filter((r) => r.value! > 0).slice(0, 12)], ['1 day, fell most', stockRows.filter((r) => r.value! < 0).slice(-12).reverse()]] as Array<[string, RankedRow[]]>,
    commodities: [['1 day', ranked(commodities ?? [])] as [string, RankedRow[]]],
  }[of], ...longer];
  const columns: DataColumn<SectorMove>[] = [
    { key: 'sector', label: 'Sector', align: 'left', sortBy: (m) => m.sector, cell: (m) => <b className="font-semibold">{m.sector}</b> },
    { key: 'stocks', label: 'Stocks', sortBy: (m) => m.stocks, cell: (m) => m.stocks },
    { key: 'day', label: 'Day', sortBy: (m) => m.changePct, cell: (m) => <Change value={m.changePct} /> },
    ...(has ? PERIODS.map((p): DataColumn<SectorMove> => ({ key: p.key, label: p.label, hideOnPhone: p.key !== 'w1', sortBy: (m) => since[p.key].get(m.sector) ?? null, cell: (m) => <Change value={since[p.key].get(m.sector) ?? null} /> })) : []),
    { key: 'up', label: 'Up', sortBy: (m) => m.up, cell: (m) => m.up },
    { key: 'down', label: 'Down', sortBy: (m) => m.down, cell: (m) => m.down },
  ];
  return (
    <>
      <div className="flex flex-wrap gap-2.5">
        <SegmentedControl label="What to compare" value={of} onChange={(v) => set({ of: v === 'sectors' ? null : v }, true)} options={OF} />
        {of === 'sectors' && <SegmentedControl label="Show as" value={table ? 'table' : 'bars'} onChange={(v) => set({ as: v === 'table' ? 'table' : null })} options={[{ value: 'bars', label: 'Bars' }, { value: 'table', label: 'Table' }]} />}
      </div>
      <p className="py-2 text-[12px] text-muted">
        Today against the close before.{of === 'sectors' && (moves.some((m) => m.basis === 'plain') ? ' A sector is the average of its F&O stocks: weighed by market value, or plain where a value is missing.' : ' A sector is the average of its F&O stocks, weighed by market value.')}{day ? ` Longer periods compare the price now with the close of that day, from daily candles up to ${new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' })}.` : ' Longer periods appear when the server has collected the daily candles.'}{day && of === 'commodities' && ' There are none for commodities.'}
      </p>
      <div className={cn('grid gap-x-8 gap-y-5 max-[1000px]:grid-cols-1', has && of !== 'commodities' && !table ? 'grid-cols-3 max-[1300px]:grid-cols-2' : 'grid-cols-2')}>
        {!(table && of === 'sectors') && bars.map(([title, rows]) => (
          <Section key={title} title={title}>
            {rows.length > 0 ? <RankedBars label={title} rows={rows} /> : <Unavailable reason={of === 'sectors' ? (loading ? 'Loading the sectors…' : 'The stocks are not sorted into sectors yet. The server does it by itself.') : 'The feed sends none of these right now.'} />}
          </Section>
        ))}
      </div>
      <div className={cn('grid gap-x-8 gap-y-5 pt-5 max-[1000px]:grid-cols-1', of === 'sectors' && moves.length > 0 ? 'grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)]' : 'grid-cols-2')}>
        {of === 'sectors' && moves.length > 0 && <Section title={has ? 'Every period' : 'Every sector'}><DataTable caption={has ? 'Sectors by period' : 'Sectors today'} columns={columns} rows={moves} rowKey={(m) => m.sector} /></Section>}
        <Section title="How many stocks rose">
          {breadth ? <BreadthBar up={breadth.up} unchanged={breadth.unchanged} down={breadth.down} group={`${breadth.counted} F&O stocks`} /> : <Unavailable reason="No stock has a price today." />}
          <ul className="mt-4" aria-label="Stocks that rose, by sector">
            {moves.map((m) => (
              <li key={m.sector} className="grid min-h-[30px] grid-cols-[minmax(0,130px)_1fr_70px] items-center gap-3 text-[13px]">
                <span className="truncate">{m.sector}</span>
                <span aria-hidden="true" className="flex h-2 gap-0.5">{m.up > 0 && <span className="bg-up" style={{ flex: m.up }} />}{m.unchanged > 0 && <span className="bg-flat" style={{ flex: m.unchanged }} />}{m.down > 0 && <span className="bg-down" style={{ flex: m.down }} />}</span>
                <span className="text-right tabular-nums text-muted">{m.up} of {m.stocks}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </>
  );
}
