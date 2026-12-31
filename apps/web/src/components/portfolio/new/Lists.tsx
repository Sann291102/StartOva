'use client';

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Change, DataTable, Dialog, Field, KeyValue, SegmentedControl, SelectInput, Skeleton, Tag, TextInput, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { OrderWindow, changeable } from '@/components/account/OrderWindow';
import { Money, RowAction, WhoTag, chartHref, orderChart, useAction } from '@/components/account/parts';
import { OrderLines, OrdersTable, PositionLines, PositionsTable } from '@/components/account/tables';
import { wrongCount } from '@/lib/account/position';
import { ARRIVED_BEFORE, Refused } from '@/lib/account/said';
import { clock, dayKey, isWaiting, nameOf, whoOf } from '@/lib/account/words';
import { fmt, inr } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { fetchTradeHistory, sellHolding, type HoldingDto, type OrderDto } from '@/lib/oms';
import { qk } from '@/lib/query/keys';
import type { Book } from './Portfolio';

/** "1 to 25 of 46" with its buttons. */
export function Pages({ page, size, total, more, onPage }: { page: number; size: number; total: number; /** Said behind the number, for example when older ones are not in the list. */ more?: string; onPage: (page: number) => void }) {
  if (total === 0) return null;
  const last = Math.ceil(total / size);
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 pt-3 text-[12px] text-muted">
      <span role="status">{(page - 1) * size + 1} to {Math.min(total, page * size)} of {total}{more}</span>
      {last > 1 && <><Button variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><Button variant="outline" disabled={page >= last} onClick={() => onPage(page + 1)}>Next</Button></>}
    </div>
  );
}
const pageOf = (text: string | null, total: number, size: number) => Math.min(Math.max(1, Math.floor(Number(text)) || 1), Math.max(1, Math.ceil(total / size)));

// ------------------------------------------------------------------ holdings

/** Settled shares (board "Portfolio-Holdings"). */
export function Holdings({ book }: { book: Book }) {
  const all = book.holdings!;
  const [find, setFind] = useState('');
  const [managed, setManaged] = useState<string | null>(null);
  const text = find.trim().toLowerCase();
  const rows = all.filter((h) => !text || h.symbol.toLowerCase().includes(text) || h.displayName.toLowerCase().includes(text));
  const sum = (of: (h: HoldingDto) => number) => all.reduce((a, h) => a + of(h), 0);
  if (all.length === 0) return <p className="py-6 text-[13px]">No holdings yet. Shares bought with the product Delivery come here on the next trading day. Until then they stand in <UiLink href="/portfolio?view=positions" className="text-accent hover:underline">Positions</UiLink>.</p>;
  return (
    <div className="pt-3">
      <TextInput aria-label="Find a holding" placeholder="Symbol or name" value={find} maxLength={40} onChange={(e) => setFind(e.target.value)} className="mb-2 !w-[260px] max-w-full" />
      <DataTable caption="Holdings" rows={rows} rowKey={(h) => h.id} empty={<span className="text-[13px] text-muted">None of your holdings has this name.</span>} columns={[
        { key: 'name', label: 'Stock', sortBy: (h) => h.displayName, align: 'left', cell: (h) => <UiLink href={chartHref(h.symbol)} className="font-semibold hover:underline">{h.displayName}</UiLink> },
        { key: 'quantity', label: 'Quantity', sortBy: (h) => h.quantity, cell: (h) => h.quantity },
        { key: 'average', label: 'Average', sortBy: (h) => h.avgCost, hideOnPhone: true, cell: (h) => fmt(h.avgCost) },
        { key: 'now', label: 'Now', sortBy: (h) => h.ltp, cell: (h) => (h.priceStatus === 'stale' ? <Tag tone="amber" title="Its value counts at your average">No live price</Tag> : fmt(h.ltp)) },
        { key: 'value', label: 'Value', sortBy: (h) => h.currentValue, hideOnPhone: true, cell: (h) => inr(h.currentValue) },
        { key: 'day', label: 'Day', sortBy: (h) => h.dayChangePct, hideOnPhone: true, cell: (h) => <Change value={h.priceStatus === 'live' ? h.dayChangePct : null} /> },
        { key: 'overall', label: 'Overall', sortBy: (h) => h.overallPnl, cell: (h) => (h.priceStatus === 'stale' ? <span className="text-muted">Not known</span> : <Money value={h.overallPnl} />) },
        { key: 'action', label: <span className="sr-only">Action</span>, cell: (h) => <RowAction name={`Manage ${h.displayName}`} onClick={() => setManaged(h.id)}>Manage</RowAction> },
      ]} />
      <h2 className="pb-1 pt-4 text-[14px] font-semibold">Totals</h2>
      <KeyValue items={[{ label: 'Invested value', value: inr(sum((h) => h.investedValue)) }, { label: 'Current value', value: inr(sum((h) => h.currentValue)) }, { label: 'Overall', value: <Money value={sum((h) => h.overallPnl)} /> }]} />
      <SellHolding key={managed} holding={all.find((h) => h.id === managed) ?? null} onClose={() => setManaged(null)} />
    </div>
  );
}

function SellHolding({ holding: h, onClose }: { holding: HoldingDto | null; onClose: () => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  if (!h) return null;
  const count = typed ?? String(h.quantity);
  const wrong = wrongCount(count, 1, h.quantity);
  const sell = () => { if (!wrong) void run(async () => { if ((await sellHolding(h.instrumentId, Number(count)))?.alreadyPlaced) throw new Refused(ARRIVED_BEFORE); }).then((ok) => { if (ok) onClose(); }); };
  return (
    <Dialog open title={h.displayName} busy={busy} onClose={onClose} actions={
      <>
        <Button disabled={busy || !!wrong} onClick={sell}>{busy ? 'Working…' : `Sell ${wrong ? '' : count} on paper`.replace('  ', ' ')}</Button>
        <UiLink href={chartHref(h.symbol)} className={buttonClasses({ variant: 'outline' })}>See on chart</UiLink>
        <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
      </>
    }>
      <KeyValue items={[{ label: 'You hold', value: h.quantity }, { label: 'Average', value: fmt(h.avgCost) }, { label: 'Now', value: h.priceStatus === 'stale' ? 'No live price' : fmt(h.ltp) }, { label: 'Overall', value: h.priceStatus === 'stale' ? 'Not known' : <Money value={h.overallPnl} /> }]} />
      <Field label="Quantity to sell" error={wrong ?? undefined} hint="Sold at the market price.">{(c) => <TextInput {...c} inputMode="numeric" autoComplete="off" maxLength={9} value={count} onChange={(e) => setTyped(e.target.value)} className="tabular-nums" />}</Field>
      {error && <p role="alert" className="text-[13px] text-down-text">{error}</p>}
    </Dialog>
  );
}

// ----------------------------------------------------------------- positions

/** Open positions and what was closed today (boards "Portfolio-Positions" and "Phone-Positions"). */
export function Positions({ book, phone }: { book: Book; phone: boolean }) {
  const [params, set] = useAddress();
  const closed = params.get('state') === 'closed';
  const open = book.account.open!;
  const intraday = open.filter((p) => p.productType === 'MIS');
  return (
    <div className="pt-3">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <SegmentedControl label="Which positions" value={closed ? 'closed' : 'open'} onChange={(v) => set({ state: v === 'closed' ? 'closed' : null })} options={[{ value: 'open', label: `Open, ${open.length}` }, { value: 'closed', label: 'Closed today' }]} />
        {!closed && intraday.length > 0 && <Button variant="danger" className="ml-auto" onClick={() => book.ask({ what: 'exits', rows: intraday, which: 'all intraday positions' })}>Close all intraday</Button>}
      </div>
      {closed ? <ClosedToday /> : phone ? <PositionLines rows={open} onExit={(p) => book.ask({ what: 'exit', row: p })} onModify={(p) => book.manage(p)} /> : (
        <PositionsTable rows={open} action={(p) => <><RowAction name={`Manage ${p.displayName}`} onClick={() => book.manage(p)}>Manage</RowAction><RowAction danger name={`Exit ${p.displayName}`} onClick={() => book.ask({ what: 'exit', row: p })}>Exit</RowAction></>} />
      )}
      <p className="pt-3 text-[12px] text-muted">{closed ? 'Results are before charges.' : 'Intraday positions are closed at 15:15 by the square-off rule. "Placed by" says whether you or an agent opened it.'}</p>
    </div>
  );
}

function ClosedToday() {
  const day = dayKey(new Date());
  const filters = { from: day, to: day, pageSize: 200 };
  const q = useQuery({ queryKey: qk.tradeHistory.list(filters), queryFn: () => fetchTradeHistory(filters) });
  if (q.isError && !q.data) return <Unavailable className="py-4" reason="What was closed today cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  if (!q.data) return <Skeleton className="h-[96px] w-full" />;
  return (
    <DataTable caption="Closed today" rows={q.data.rows} rowKey={(t) => t.id} empty={<span className="text-[13px] text-muted">Nothing was closed today.</span>} columns={[
      { key: 'name', label: 'Contract', cell: (t) => <UiLink href={orderChart(t.orderId, t.symbol, t)} className="font-semibold hover:underline">{t.displayName}</UiLink> },
      { key: 'time', label: 'Closed', cell: (t) => clock(t.executedAt) },
      { key: 'quantity', label: 'Quantity', cell: (t) => t.quantity },
      { key: 'entry', label: 'Entry', hideOnPhone: true, cell: (t) => fmt(t.entryPrice) },
      { key: 'exit', label: 'Exit', hideOnPhone: true, cell: (t) => fmt(t.exitPrice) },
      { key: 'result', label: 'Result', cell: (t) => <Money value={t.netPnl} /> },
      { key: 'by', label: 'Closed by', align: 'left', cell: (t) => <WhoTag by={whoOf(t)} /> },
    ]} />
  );
}

// -------------------------------------------------------------------- orders

const STATES = [{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'filled', label: 'Filled' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'rejected', label: 'Rejected' }] as const;
type State = (typeof STATES)[number]['value'];
const inState = (o: OrderDto, s: State) => s === 'all' || (s === 'open' ? isWaiting(o) : s === 'filled' ? o.status === 'FILLED' : s === 'rejected' ? o.status === 'REJECTED' : o.status === 'CANCELLED' || o.status === 'EXPIRED');
const BY = [['', 'Placed by anyone'], ['you', 'Placed by you'], ['agent', 'Placed by an agent'], ['system', 'Placed by square-off']] as const;
const SIZE = 25;
/** As many as the server sends. */
const NEWEST = 200;

/** Every order with its state, its reason and its change (board "Portfolio-Orders"). */
export function Orders({ book, phone }: { book: Book; phone: boolean }) {
  const [params, set] = useAddress();
  const [opened, setOpened] = useState<string | null>(null);
  const all = book.account.orders.data!;
  const state = STATES.find((s) => s.value === params.get('state'))?.value ?? 'all';
  const by = BY.find(([v]) => v === params.get('by'))?.[0] ?? '';
  const rows = all.filter((o) => inState(o, state) && (!by || { You: 'you', Agent: 'agent', 'Square-off': 'system', Expiry: 'system' }[whoOf(o).who] === by));
  const page = pageOf(params.get('page'), rows.length, SIZE);
  const shown = rows.slice((page - 1) * SIZE, page * SIZE);
  const waiting = all.filter(isWaiting);
  const none = all.length === 0 ? 'No orders yet.' : 'No orders like this.';
  const word = (o: OrderDto): ReactNode => (changeable(o) ? 'Change' : o.status === 'REJECTED' ? 'Reason' : 'Details');
  return (
    <div className="pt-3">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <SegmentedControl label="State" value={state} onChange={(v) => set({ state: v === 'all' ? null : v, page: null })} options={STATES} />
        <SelectInput aria-label="Placed by" value={by} onChange={(e) => set({ by: e.target.value || null, page: null })} className="!w-auto">{BY.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</SelectInput>
        {waiting.length > 0 && <Button variant="danger" className="ml-auto" onClick={() => book.ask({ what: 'cancels', rows: waiting, which: 'all open orders' })}>Cancel all open</Button>}
      </div>
      {phone ? <OrderLines rows={shown} onOpen={(o) => setOpened(o.id)} empty={none} /> : (
        <OrdersTable rows={shown} empty={none} action={(o) => <RowAction name={`${String(word(o))} of the order for ${nameOf(o)}`} onClick={() => setOpened(o.id)}>{word(o)}</RowAction>} />
      )}
      <Pages page={page} size={SIZE} total={rows.length} more={all.length >= NEWEST ? `. The newest ${NEWEST} orders are listed` : undefined} onPage={(n) => set({ page: n === 1 ? null : String(n) })} />
      <OrderWindow order={all.find((o) => o.id === opened) ?? null} onClose={() => setOpened(null)} />
    </div>
  );
}
