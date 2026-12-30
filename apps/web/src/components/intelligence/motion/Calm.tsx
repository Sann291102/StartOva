'use client';

import { useMemo, useState } from 'react';
import { DataTable, Skeleton, TextInput, Unavailable, type DataColumn } from '@startova/ui';
import { fmt } from '@/lib/format';
import { useCalm } from '@/lib/intelligence/motion/api';
import { sample, thirds, type CalmStock } from '@/lib/intelligence/motion/model';
import { Part, Symbol } from './parts';

const PARTS = [['Calm', 'var(--muted)'], ['In the middle', 'var(--live)'], ['Restless', 'var(--amber)']] as const;
const ROWS = 6;
const rupees = (s: CalmStock) => `₹${((s.close * s.dayPct) / 100).toLocaleString('en-IN', { maximumFractionDigits: s.close < 500 ? 1 : 0 })}`;

/** Board "Markets-Waves": how far each stock moves on a normal day, drawn as calm or rough water. */
export function Calm({ phone, onOpen }: { phone: boolean; onOpen: (s: string) => void }) {
  const q = useCalm(true);
  const [text, setText] = useState('');
  const data = q.data?.status === 'ok' ? q.data : null;
  const parts = useMemo(() => thirds(data?.stocks ?? []), [data]);
  const most = Math.max(...(data?.stocks.map((s) => s.dayPct) ?? []), 1);
  const found = useMemo(() => {
    const want = text.trim().toUpperCase();
    return [...(data?.stocks ?? [])].filter((s) => !want || s.symbol.includes(want) || s.name.toUpperCase().includes(want));
  }, [data, text]);

  if (q.isPending) return <Skeleton className="h-[420px] w-full" />;
  if (q.isError) return <Unavailable className="py-6" reason="The normal day of the stocks cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  if (!data) return <p className="py-6 text-[14px]">The market is not shown here at the moment.</p>;
  if (data.stocks.length === 0) {
    return (
      <div className="max-w-[72ch] py-10 text-[14px]" data-testid="calm-empty" data-enabled={data.enabled}>
        <p className="font-semibold">Not enough days yet</p>
        <p className="pt-1 text-muted">A stock needs {data.days} days of prices before its normal day is known. {data.enabled ? `They are collected after the market closes${data.short.length ? `; ${data.short.length} stocks have some of them` : ''}.` : 'The collection of daily prices is switched off on this server.'}</p>
      </div>
    );
  }
  const columns: DataColumn<CalmStock>[] = [
    { key: 'stock', label: 'Stock', align: 'left', sortBy: (s) => s.symbol, cell: (s) => <Symbol symbol={s.symbol} name={s.name} onOpen={onOpen} /> },
    { key: 'day', label: 'Normal day', sortBy: (s) => s.dayPct, cell: (s) => `${s.dayPct.toFixed(2)}%` },
    { key: 'rupees', label: 'A share', sortBy: (s) => (s.close * s.dayPct) / 100, cell: rupees },
    { key: 'close', label: 'Last close', hideOnPhone: true, sortBy: (s) => s.close, cell: (s) => fmt(s.close) },
    { key: 'sector', label: 'Sector', align: 'left', hideOnPhone: true, sortBy: (s) => s.sector, cell: (s) => s.sector ?? <span className="text-muted">–</span> },
  ];
  return (
    <div data-testid="motion-calm" data-stocks={data.stocks.length}>
      <p className="max-w-[100ch] text-[13px] text-muted">The height of a wave is how far apart the low and the high of a normal day are: the average of the last {data.days} trading days{data.day && `, until ${new Date(`${data.day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}`}. Nothing here says which way. Each part holds a third of the {data.stocks.length} stocks.</p>
      <div className="grid gap-x-8 gap-y-5 pt-4 min-[900px]:grid-cols-3">
        {PARTS.map(([title, colour], i) => {
          const part = parts[i]!;
          if (part.length === 0) return null;
          return (
            <Part key={title} title={title} side={`${part[0]!.dayPct.toFixed(1)}% to ${part[part.length - 1]!.dayPct.toFixed(1)}%`}>
              <ul>
                {sample(part, phone ? 4 : ROWS).map((s) => (
                  <li key={s.symbol} data-testid="calm-wave" className="grid min-h-[62px] grid-cols-[112px_minmax(0,1fr)_96px] items-center gap-3 border-b border-border">
                    <Symbol symbol={s.symbol} name={s.name} onOpen={onOpen} className="truncate" /><Wave size={s.dayPct / most} pct={s.dayPct} colour={colour} />
                    <span className="text-right"><b className="tabular-nums">{s.dayPct.toFixed(1)}%</b><span className="block text-[12px] text-muted">{rupees(s)} a share</span></span>
                  </li>
                ))}
              </ul>
            </Part>
          );
        })}
      </div>
      <div className="grid gap-x-8 gap-y-5 pt-6 min-[1000px]:grid-cols-[minmax(0,1fr)_340px]">
        <Part title="Every stock, calm first" side={<TextInput aria-label="Find a stock" placeholder="Find a stock" value={text} onChange={(e) => setText(e.target.value)} className="!w-[170px]" />}>
          <DataTable caption="Normal day of every stock" rows={found} rowKey={(s) => s.symbol} columns={columns} maxHeight="420px" empty="No stock matches." />
        </Part>
        <div className="flex flex-col gap-5">
          <Part title="Why it matters"><p>The same amount of money moves your account several times as much in a restless stock as in a calm one. Look at the wave before you decide the size of a paper trade.</p></Part>
          {data.short.length > 0 && <Part title="Not in the list"><p>{data.short.length} {data.short.length === 1 ? 'stock has' : 'stocks have'} fewer than {data.days} stored days: {data.short.slice(0, 8).map((s) => s.symbol).join(', ')}{data.short.length > 8 ? ' and others' : ''}.</p></Part>}
        </div>
      </div>
    </div>
  );
}

/** Higher and quicker for a stock that moves more. It stands still with less motion asked for. */
function Wave({ size, pct, colour }: { size: number; pct: number; colour: string }) {
  const high = 2 + size * 22;
  let d = 'M-60 26';
  for (let x = 0; x < 420; x += 60) d += `q15 ${-high * 2} 30 0t30 0`;
  return (
    <svg viewBox="0 0 300 52" preserveAspectRatio="none" aria-hidden="true" className="h-[52px] w-full overflow-hidden">
      <path className="motion-sea" d={d} fill="none" stroke={colour} strokeWidth="2.2" vectorEffect="non-scaling-stroke" style={{ animationDuration: `${(7 / Math.sqrt(Math.max(0.4, pct))).toFixed(1)}s` }} />
    </svg>
  );
}
