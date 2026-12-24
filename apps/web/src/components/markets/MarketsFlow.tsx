'use client';

import { useQuery } from '@tanstack/react-query';
import { DataTable, Section, Skeleton, Unavailable, type DataColumn } from '@startova/ui';
import { api } from '@/lib/api';
import { fmt } from '@/lib/format';
import { known } from '@/lib/markets/stocks';

interface FlowRow { category: 'FII' | 'DII'; date: string; buy: number | null; sell: number | null; net: number | null }
const WHO = { FII: 'Foreign institutions', DII: 'Domestic institutions' };
const signed = (n: number | null) => (known(n) ? <span className={n > 0 ? 'text-up-text' : n < 0 ? 'text-down-text' : 'text-muted'}>{n > 0 ? '+' : n < 0 ? '−' : ''}{fmt(Math.abs(n))}</span> : 'Not known');

/** Board "Markets-Flow". The exchange publishes one session at a time; earlier ones need a stored history. */
export function MarketsFlow() {
  const flow = useQuery({ queryKey: ['nse', 'fii-dii'], queryFn: () => api('/nse/fii-dii') as Promise<{ session: string | null; rows: FlowRow[]; fetchedAt: string }>, staleTime: 5 * 60_000 });
  if (flow.isPending) return <Skeleton className="h-[260px] w-full" />;
  if (flow.isError) return <Unavailable reason="The exchange’s figures cannot be reached right now." detail="Nothing is estimated in their place." onRetry={() => void flow.refetch()} busy={flow.isFetching} />;
  const { rows, session, fetchedAt } = flow.data;
  if (rows.length === 0) return <Unavailable reason="The exchange has published no figures for the last session yet." onRetry={() => void flow.refetch()} busy={flow.isFetching} />;
  const widest = Math.max(1, ...rows.map((r) => Math.abs(r.net ?? 0)));
  const columns: DataColumn<FlowRow>[] = [
    { key: 'who', label: 'Who', cell: (r) => WHO[r.category] },
    { key: 'buy', label: 'Bought, Cr', cell: (r) => (known(r.buy) ? fmt(r.buy) : 'Not known') },
    { key: 'sell', label: 'Sold, Cr', cell: (r) => (known(r.sell) ? fmt(r.sell) : 'Not known') },
    { key: 'net', label: 'Net, Cr', cell: (r) => signed(r.net) },
  ];
  return (
    <div className="grid grid-cols-2 gap-8 max-[1000px]:grid-cols-1">
      <Section title="Net buying and selling, cash market" meta={`₹ crore, session of ${session ?? 'an unnamed day'}`} divider={false}>
        <ul className="flex flex-col gap-3 pt-2" aria-label="Net buying and selling">
          {rows.map((r) => (
            <li key={r.category} className="text-[13px]">
              <span className="flex justify-between pb-1"><span className="flex items-center gap-2"><span aria-hidden="true" className={`h-3 w-3 ${r.category === 'FII' ? 'bg-fill' : 'bg-[var(--brand-to)]'}`} />{WHO[r.category]}</span><b className="tabular-nums">{signed(r.net)}</b></span>
              <span aria-hidden="true" className="relative block h-9">
                <span className="absolute inset-y-0 left-1/2 w-px bg-border2" />
                {known(r.net) && r.net !== 0 && <span className={`absolute inset-y-1 ${r.category === 'FII' ? 'bg-fill' : 'bg-[var(--brand-to)]'} ${r.net > 0 ? 'left-1/2' : 'right-1/2'}`} style={{ width: `${(Math.abs(r.net) / widest) * 48}%` }} />}
              </span>
            </li>
          ))}
        </ul>
        <p className="flex justify-between text-[12px] text-muted"><span>Sold more</span><span>Bought more</span></p>
      </Section>
      <Section title="Table" divider={false}>
        <DataTable caption={`Institutions, session of ${session ?? 'an unnamed day'}`} columns={columns} rows={rows} rowKey={(r) => r.category} />
        <p className="pt-2.5 text-[12px] text-muted">From the website of NSE, read {new Date(fetchedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}. It publishes one session at a time. Earlier sessions are not here, because StartOva does not store them.</p>
      </Section>
    </div>
  );
}
