'use client';

import { useMemo } from 'react';
import { BreadthBar, Change, DataTable, RankedBars, Section, SegmentedControl, Skeleton, Unavailable, type DataColumn, type RankedRow } from '@startova/ui';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { breadthOf } from '@/lib/markets/homeSummary';
import { eachOnce, known, sectorMoves, type SectorMove } from '@/lib/markets/stocks';
import { counts } from '@/lib/markets/tone';
import { useMoment } from '@/lib/markets/useMoment';
import { useSectors } from '@/lib/query/useSectors';

const OF = [{ value: 'sectors', label: 'Sectors' }, { value: 'indices', label: 'Indices' }, { value: 'stocks', label: 'Stocks' }, { value: 'commodities', label: 'Commodities' }] as const;
type Of = (typeof OF)[number]['value'];

/**
 * Board "Markets-Performance", with the one period that has a source: today.
 * Week and month come with the stored daily history (T7-04).
 */
export function MarketsPerformance() {
  const [params, set] = useAddress();
  const { quotes, sectors, stocks, commodities, status } = usePrices();
  const { sectorOf, capOf, loading } = useSectors();
  const moment = useMoment();
  const of: Of = OF.find((o) => o.value === params.get('of'))?.value ?? 'sectors';
  const all = useMemo(() => eachOnce(stocks), [stocks]);
  const moves = useMemo(() => sectorMoves(all, sectorOf, capOf, (q) => counts(q, moment)), [all, sectorOf, capOf, moment]);
  const breadth = breadthOf(all);

  if (status === 'loading') return <Skeleton className="h-[480px] w-full" />;
  if (status === 'unreachable') return <Unavailable reason="Live prices are unavailable right now, so nothing can be compared." />;

  const ranked = (list: ReadonlyArray<{ symbol: string; displayName: string; changePct: number | null }>): RankedRow[] =>
    list.filter((q) => known(q.changePct)).sort((a, b) => b.changePct! - a.changePct!).map((q) => ({ key: q.symbol, label: q.displayName, value: q.changePct }));
  const stockRows = ranked(all.map((q) => ({ ...q, displayName: q.symbol }))).map((r) => ({ ...r, href: `/trade?symbol=${encodeURIComponent(r.key)}` }));
  const bars: Array<[string, RankedRow[]]> = {
    sectors: [['1 day', moves.map((m) => ({ key: m.sector, label: m.sector, value: m.changePct, href: `/markets?cat=stocks&sector=${encodeURIComponent(m.sector)}` }))] as [string, RankedRow[]]],
    indices: [['1 day', ranked([...(quotes ?? []), ...(sectors ?? []).filter((s) => !quotes?.some((q) => q.symbol === s.symbol))])] as [string, RankedRow[]]],
    stocks: [['1 day, rose most', stockRows.filter((r) => r.value! > 0).slice(0, 12)], ['1 day, fell most', stockRows.filter((r) => r.value! < 0).slice(-12).reverse()]] as Array<[string, RankedRow[]]>,
    commodities: [['1 day', ranked(commodities ?? [])] as [string, RankedRow[]]],
  }[of];
  const columns: DataColumn<SectorMove>[] = [
    { key: 'sector', label: 'Sector', align: 'left', sortBy: (m) => m.sector, cell: (m) => <b className="font-semibold">{m.sector}</b> },
    { key: 'stocks', label: 'Stocks', sortBy: (m) => m.stocks, cell: (m) => m.stocks },
    { key: 'day', label: 'Day', sortBy: (m) => m.changePct, cell: (m) => <Change value={m.changePct} /> },
    { key: 'up', label: 'Up', sortBy: (m) => m.up, cell: (m) => m.up },
    { key: 'down', label: 'Down', sortBy: (m) => m.down, cell: (m) => m.down },
  ];
  return (
    <>
      <SegmentedControl label="What to compare" value={of} onChange={(v) => set({ of: v === 'sectors' ? null : v }, true)} options={OF} />
      <p className="py-2 text-[12px] text-muted">
        Today against the close before.{of === 'sectors' && (moves.some((m) => m.basis === 'plain') ? ' A sector is the average of its F&O stocks: weighed by market value, or plain where a value is missing.' : ' A sector is the average of its F&O stocks, weighed by market value.')} Longer periods need a stored daily history, which does not exist yet.
      </p>
      <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-[1000px]:grid-cols-1">
        {bars.map(([title, rows]) => (
          <Section key={title} title={title}>
            {rows.length > 0 ? <RankedBars label={title} rows={rows} /> : <Unavailable reason={of === 'sectors' ? (loading ? 'Loading the sectors…' : 'The stocks are not sorted into sectors yet. The server does it by itself.') : 'The feed sends none of these right now.'} />}
          </Section>
        ))}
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
      {of === 'sectors' && moves.length > 0 && <Section title="Every sector" className="mt-5"><DataTable caption="Sectors today" columns={columns} rows={moves} rowKey={(m) => m.sector} /></Section>}
    </>
  );
}
