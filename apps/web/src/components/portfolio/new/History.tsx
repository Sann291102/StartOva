'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, DataTable, KeyValue, SegmentedControl, SelectInput, Skeleton, TextInput, UiLink, Unavailable } from '@startova/ui';
import { Money, WhoTag, orderChart } from '@/components/account/parts';
import { HISTORY_RANGES, firstDay, type HistoryRange } from '@/lib/account/overview';
import { PRODUCT, moment, whoOf } from '@/lib/account/words';
import { fmt, inr } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { downloadTradeHistoryCsv, fetchTradeHistory, type TradeHistoryFilters } from '@/lib/oms';
import { qk } from '@/lib/query/keys';
import { Pages } from './Lists';

const BY = [['', 'Closed by anyone'], ['you', 'Closed by you'], ['agent', 'Closed by an agent'], ['system', 'Closed by square-off']] as const;
const SIZE = 25;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (text: string | null) => (text && DAY.test(text) ? text : undefined);

/** Every closed trade with its charges, the sums of the whole list and the same list as a file (board "Portfolio-History"). */
export function History() {
  const [params, set] = useAddress();
  const range: HistoryRange = HISTORY_RANGES.find((r) => r.value === params.get('range'))?.value ?? 'month';
  const by = BY.find(([v]) => v === params.get('by'))?.[0] || undefined;
  const search = params.get('find')?.slice(0, 60) || undefined;
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const [typed, setTyped] = useState(search ?? '');
  const [file, setFile] = useState<'idle' | 'busy' | 'failed'>('idle');
  // The list follows what is typed, a moment later.
  useEffect(() => {
    const t = setTimeout(() => { if (typed.trim() !== (search ?? '')) set({ find: typed.trim() || null, page: null }); }, 350);
    return () => clearTimeout(t);
  }, [typed, search, set]);

  const filters: TradeHistoryFilters = { from: range === 'own' ? day(params.get('from')) : firstDay(range), to: range === 'own' ? day(params.get('to')) : undefined, search, closedBy: by };
  const asked = { ...filters, page, pageSize: SIZE };
  const q = useQuery({ queryKey: qk.tradeHistory.list(asked), queryFn: () => fetchTradeHistory(asked) });
  const data = q.data;
  // A page behind the last one, after a filter or from an old link.
  useEffect(() => { if (data && data.rows.length === 0 && data.total > 0 && !q.isPlaceholderData) set({ page: null }); }, [data, q.isPlaceholderData, set]);

  async function download() {
    if (file === 'busy') return;
    setFile('busy');
    try { await downloadTradeHistoryCsv(filters); setFile('idle'); } catch { setFile('failed'); }
  }
  const title = HISTORY_RANGES.find((r) => r.value === range)!.label;
  return (
    <div className="pt-3">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <TextInput aria-label="Find a stock or contract" placeholder="Symbol or name" value={typed} maxLength={60} onChange={(e) => setTyped(e.target.value)} className="!w-[170px]" />
        <SegmentedControl label="How far back" value={range} onChange={(v) => set({ range: v === 'month' ? null : v, page: null })} options={HISTORY_RANGES} />
        {range === 'own' && (['from', 'to'] as const).map((k) => <TextInput key={k} type="date" aria-label={k === 'from' ? 'First day' : 'Last day'} value={params.get(k) ?? ''} onChange={(e) => set({ [k]: e.target.value || null, page: null })} className="!w-auto" />)}
        <SelectInput aria-label="Closed by" value={by ?? ''} onChange={(e) => set({ by: e.target.value || null, page: null })} className="!w-auto">{BY.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</SelectInput>
        <span className="ml-auto flex items-center gap-2">
          {file === 'failed' && <span role="alert" className="text-[13px] text-down-text">The file could not be made. Try again.</span>}
          <Button variant="outline" disabled={file === 'busy' || !data || data.total === 0} onClick={() => void download()}>{file === 'busy' ? 'Making the file…' : 'Download CSV'}</Button>
        </span>
      </div>
      {q.isError && !data ? <Unavailable className="py-6" reason="Your history cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : !data ? <Skeleton className="h-[160px] w-full" /> : (
        <>
          <DataTable caption="Closed trades" rows={data.rows} rowKey={(t) => t.id} empty={<span className="text-[13px] text-muted">{range === 'month' && !by && !search ? 'Nothing was closed this month.' : 'No closed trades like this.'}</span>} columns={[
            { key: 'closed', label: 'Closed', cell: (t) => moment(t.executedAt) },
            { key: 'name', label: 'Contract', align: 'left', cell: (t) => <UiLink href={orderChart(t.orderId, t.symbol, t)} className="font-semibold hover:underline">{t.displayName}</UiLink> },
            // The closing order sold a long position and bought back a short one.
            { key: 'side', label: 'Side', align: 'left', hideOnPhone: true, cell: (t) => (t.side === 'SELL' ? 'Long' : 'Short') },
            { key: 'product', label: 'Product', align: 'left', hideOnPhone: true, cell: (t) => PRODUCT[t.productType] },
            { key: 'quantity', label: 'Quantity', hideOnPhone: true, cell: (t) => t.quantity },
            { key: 'entry', label: 'Entry', hideOnPhone: true, cell: (t) => fmt(t.entryPrice) },
            { key: 'exit', label: 'Exit', hideOnPhone: true, cell: (t) => fmt(t.exitPrice) },
            { key: 'charges', label: 'Charges', hideOnPhone: true, cell: (t) => inr(t.charges, 2) },
            { key: 'result', label: 'Result', cell: (t) => <Money value={t.netPnl} digits={2} /> },
            { key: 'by', label: 'Closed by', align: 'left', cell: (t) => <WhoTag by={whoOf(t)} /> },
          ]} />
          <Pages page={page} size={SIZE} total={data.total} onPage={(n) => set({ page: n === 1 ? null : String(n) })} />
          <h2 className="pb-1 pt-3 text-[14px] font-semibold">{title}</h2>
          <KeyValue items={[{ label: 'Trades', value: data.summary.trades }, { label: 'Won', value: data.summary.won }, { label: 'Lost', value: data.summary.lost }, { label: 'Result before charges', value: <Money value={data.summary.result} digits={2} /> }]} />
          <p className="pt-3 text-[12px] text-muted">Every result is before charges. The charge is that of the closing order.</p>
        </>
      )}
    </div>
  );
}
