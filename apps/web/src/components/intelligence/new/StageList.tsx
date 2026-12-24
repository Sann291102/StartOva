'use client';

import { useMemo } from 'react';
import { Change, DataTable, type DataColumn } from '@startova/ui';
import { QuoteLines } from '@/components/markets/QuoteLines';
import { fmt } from '@/lib/format';
import { marksOf } from '@/lib/intelligence/stage/checks';
import type { StageDay } from '@/lib/intelligence/stage/day';
import { setupOf } from '@/lib/intelligence/stage/filter';
import type { StageStock } from '@/lib/intelligence/stage/model';
import { Marks, Spark } from './Stage';

interface Row { s: StageStock; place: number }
const none = <span className="text-muted">–</span>;
const price = (n: number | null) => (n === null ? none : fmt(n));

/** Board "Intelligence-List": every stock of the stage as one line, each opening its record. */
export function StageList({ day, keep, onOpen, phone }: { day: StageDay; keep: ReadonlySet<string> | null; onOpen: (symbol: string) => void; phone: boolean }) {
  const now = day.moment(day.last);
  const rows: Row[] = useMemo(() => now.order.map((i, n) => ({ s: day.stocks[i]!, place: n + 1 })).filter((r) => !keep || keep.has(r.s.symbol)), [now, day.stocks, keep]);
  const all = Math.max(1, now.order.length);
  const columns: DataColumn<Row>[] = [
    { key: 'place', label: 'Place', width: '62px', align: 'right', sortBy: (r) => -r.place, cell: (r) => <span className="flex h-full items-center gap-2"><span aria-hidden="true" className={`-my-px inline-block h-[31px] w-1.5 shrink-0 ${r.s.pct > 0 ? 'bg-up' : r.s.pct < 0 ? 'bg-down' : 'bg-border2'}`} /><span className="flex-1 text-right font-normal">{r.place}</span></span> },
    { key: 'stock', label: 'Stock', align: 'left', sortBy: (r) => r.s.symbol, cell: (r) => <button type="button" data-testid="stage-list-row" data-symbol={r.s.symbol} title={r.s.name} onClick={() => onOpen(r.s.symbol)} className="font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{r.s.symbol}</button> },
    { key: 'day', label: 'The day', align: 'left', width: '132px', cell: (r) => <Spark stock={r.s} className="h-5 w-[116px]" /> },
    { key: 'move', label: 'Move', sortBy: (r) => r.s.pct, cell: (r) => <Change value={r.s.pct} /> },
    { key: 'usual', label: <span title="Volume so far against the average of the last sessions to the same time">Vs usual</span>, sortBy: (r) => r.s.volumeRatio, cell: (r) => (r.s.volumeRatio == null ? none : `${r.s.volumeRatio.toFixed(1)}x`) },
    { key: 'last', label: 'Last price', sortBy: (r) => r.s.ltp, cell: (r) => price(r.s.ltp) },
    { key: 'before', label: 'Prev close', sortBy: (r) => r.s.previousClose, cell: (r) => price(r.s.previousClose) },
    { key: 'open', label: 'Open', cell: (r) => price(r.s.open) },
    { key: 'low', label: 'Day low', cell: (r) => price(r.s.low) },
    { key: 'high', label: 'Day high', cell: (r) => price(r.s.high) },
    { key: 'setup', label: 'Setup', align: 'left', sortBy: (r) => setupOf(r.s), cell: (r) => r.s.state ?? <span className="text-muted">No setup now</span> },
    {
      key: 'checks', label: 'Checks', align: 'left', sortBy: (r) => (r.s.checks ? r.s.checks.held / r.s.checks.of : null),
      cell: (r) => {
        const marks = marksOf(r.s.marks);
        return r.s.checks && marks ? <span className="flex items-center gap-2.5"><svg width="108" height="8" viewBox="0 0 108 8" aria-hidden="true"><Marks groups={marks} x={0} y={0} colour={r.s.pct < 0 ? 'var(--red)' : 'var(--green)'} /></svg>{r.s.checks.held} of {r.s.checks.of}</span> : null;
      },
    },
    { key: 'sector', label: 'Sector', align: 'left', sortBy: (r) => r.s.sector, cell: (r) => r.s.sector ?? none },
  ];
  const title = keep ? `${rows.length} of ${all} stocks` : `All ${all} stocks, strongest first`;
  return (
    <div data-testid="intel-list" className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-end gap-x-8 gap-y-2 pb-2.5 pt-1.5">
        <div><h2 className="text-[20px] font-bold leading-tight">{title}</h2><p className="pt-1 text-[13px]">{now.up} {day.live ? 'are' : 'finished'} above yesterday’s close, {now.down} below, {now.same} unchanged.</p></div>
        <div className="ml-auto flex h-[34px] w-[min(600px,100%)] gap-[3px] text-center text-[14px] font-bold leading-[34px] text-bg" aria-hidden="true">
          <span className="bg-up" style={{ flex: Math.max(now.up, all * 0.12) }}>{now.up} up</span>{now.same > 0 && <span className="bg-border2" style={{ flex: now.same }} />}<span className="bg-down" style={{ flex: Math.max(now.down, all * 0.12) }}>{now.down} down</span>
        </div>
      </header>
      {phone ? (
        <QuoteLines label={title} rows={rows.map(({ s }) => ({ key: s.symbol, name: s.symbol, under: s.state ? `${s.state}${s.checks ? `, ${s.checks.held} of ${s.checks.of} checks` : ''}` : 'No setup now', price: fmt(s.ltp), changePct: s.pct, onOpen: () => onOpen(s.symbol) }))} />
      ) : (
        <DataTable caption={title} rows={rows} rowKey={(r) => r.s.symbol} columns={columns} onRow={(r) => onOpen(r.s.symbol)} maxHeight="calc(100dvh - 300px)" className="min-h-[320px]" empty="No stock matches. Clear a filter to see more." />
      )}
      <p className="max-w-[760px] pt-3 text-[12px] text-muted">Each row is one line of the stage. The day: its path from yesterday’s close. Ten marks are ten checks in three groups; a filled one holds. It is a count, not a grade. Press a heading to sort.</p>
    </div>
  );
}
