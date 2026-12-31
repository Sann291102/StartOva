'use client';

import type { ReactNode } from 'react';
import { Button, DataTable, Tag, UiLink, buttonClasses, cn, type DataColumn } from '@startova/ui';
import { PRODUCT, STATUS, TYPE, clockSeconds, moment, nameOf, openerOf, priceOf, sideOf, whoOf } from '@/lib/account/words';
import { fmt, inr } from '@/lib/format';
import type { OrderAttribution, OrderDto, PositionDto, TradeDto } from '@/lib/oms';
import { Money, WhoTag, orderChart, positionChart } from './parts';

/** The lists of the paper account. Trade and Portfolio draw the same rows with their own last column. */

const Side = ({ quantity }: { quantity: number }) => <span className={quantity > 0 ? 'text-up-text' : 'text-down-text'}>{sideOf(quantity)}</span>;
/** Without a live price the server sends the average in its place. That is no price, so it is not shown as one. */
export const Price = ({ p }: { p: PositionDto }) => (p.priceStatus === 'stale' ? <Tag tone="amber">No live price</Tag> : <>{fmt(p.currentPrice)}</>);
export const Result = ({ p }: { p: PositionDto }) => (p.priceStatus === 'stale' ? <span className="text-muted">Not known</span> : <Money value={p.unrealizedPnl} />);
const quiet = (text: string) => <span className="text-[13px] text-muted">{text}</span>;
export const NO_POSITIONS = 'No open positions. A filled order appears here at once.';

export function PositionsTable({ rows, action, selected, onSelect, maxHeight, empty = NO_POSITIONS }: { rows: readonly PositionDto[]; action: (p: PositionDto) => ReactNode; /** Rows can be chosen; the product then stands under the name. */ onSelect?: (p: PositionDto) => void; selected?: string | null; maxHeight?: number; empty?: string }) {
  const columns: DataColumn<PositionDto>[] = [
    {
      key: 'name', label: 'Contract', cell: (p) => (onSelect ? (
        <button type="button" aria-pressed={selected === p.id} onClick={() => onSelect(p)} className={cn('-ml-px block min-h-[44px] w-full border-l-[3px] py-1 pl-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', selected === p.id ? 'border-accent' : 'border-transparent')}>
          <b className="block font-semibold">{p.displayName}</b><span className="text-[12px] text-muted">{PRODUCT[p.productType]}</span>
        </button>
      ) : <UiLink href={positionChart(p)} className="font-semibold hover:underline">{p.displayName}</UiLink>),
    },
    { key: 'side', label: 'Side', align: 'left', cell: (p) => <Side quantity={p.quantity} /> },
    { key: 'quantity', label: 'Quantity', cell: (p) => Math.abs(p.quantity) },
    { key: 'average', label: 'Average', cell: (p) => fmt(p.avgPrice) },
    { key: 'now', label: 'Now', cell: (p) => <Price p={p} /> },
    { key: 'result', label: 'Result', cell: (p) => <Result p={p} /> },
    ...(onSelect ? [] : [{ key: 'product', label: 'Product', align: 'left' as const, cell: (p: PositionDto) => PRODUCT[p.productType] }]),
    { key: 'by', label: 'Placed by', align: 'left', cell: (p) => <WhoTag by={openerOf(p)} /> },
    { key: 'action', label: <span className="sr-only">Action</span>, cell: action },
  ];
  return <DataTable caption="Open positions" rows={rows} rowKey={(p) => p.id} columns={columns} selectedKey={selected} maxHeight={maxHeight} empty={quiet(empty)} />;
}

/** The same positions as lines with their buttons, for a phone (board "Phone-Positions"). */
export function PositionLines({ rows, onExit, onModify, empty = NO_POSITIONS }: { rows: readonly PositionDto[]; onExit: (p: PositionDto) => void; onModify: (p: PositionDto) => void; empty?: string }) {
  if (rows.length === 0) return <p className="py-3 text-[13px] text-muted">{empty}</p>;
  return (
    <ul aria-label="Positions">
      {rows.map((p) => (
        <li key={p.id} className="border-b border-border py-2.5 text-[13px]">
          <div className="flex items-start justify-between gap-3 border-b border-border pb-2.5">
            <span className="min-w-0"><b className="block truncate text-[14px] font-semibold">{p.displayName}</b><span className="text-[12px] text-muted">{sideOf(p.quantity)} {Math.abs(p.quantity)}, by {p.agent ? 'an agent' : 'you'}, {PRODUCT[p.productType].toLowerCase()}</span></span>
            <span className="shrink-0 text-right"><b className="font-semibold"><Result p={p} /></b><span className="block text-[12px] text-muted">{fmt(p.avgPrice)}{p.priceStatus === 'stale' ? ', no live price' : ` to ${fmt(p.currentPrice)}`}</span></span>
          </div>
          <div className="flex gap-2 pt-2.5">
            <Button variant="danger" aria-label={`Exit ${p.displayName}`} onClick={() => onExit(p)}>Exit</Button>
            <Button variant="outline" aria-label={`Modify ${p.displayName}`} onClick={() => onModify(p)}>Modify</Button>
            <UiLink href={positionChart(p)} className={buttonClasses({ variant: 'outline' })}>Chart</UiLink>
          </div>
        </li>
      ))}
    </ul>
  );
}

const tone: Partial<Record<OrderDto['status'], string>> = { FILLED: 'text-up-text', REJECTED: 'text-down-text', CANCELLED: 'text-muted', EXPIRED: 'text-muted' };
const orderName = (r: OrderAttribution & { id: string; orderId?: string; instrument?: { displayName: string; symbol: string }; instrumentId: string }) => (r.instrument ? <UiLink href={orderChart(r.orderId ?? r.id, r.instrument.symbol, r)} className="font-semibold hover:underline">{r.instrument.displayName}</UiLink> : <b>{nameOf(r)}</b>);

export function OrdersTable({ rows, action, maxHeight, empty }: { rows: readonly OrderDto[]; action: (o: OrderDto) => ReactNode; maxHeight?: number; empty: string }) {
  return (
    <DataTable caption="Orders" rows={rows} rowKey={(o) => o.id} maxHeight={maxHeight} empty={quiet(empty)} columns={[
      { key: 'time', label: 'Time', cell: (o) => moment(o.placedAt) },
      { key: 'name', label: 'Contract', align: 'left', cell: orderName },
      { key: 'side', label: 'Side', align: 'left', cell: (o) => (o.side === 'BUY' ? 'Buy' : 'Sell') },
      { key: 'type', label: 'Type', align: 'left', cell: (o) => TYPE[o.type] },
      { key: 'quantity', label: 'Quantity', cell: (o) => (o.filledQuantity > 0 && o.filledQuantity < o.quantity ? `${o.filledQuantity} of ${o.quantity}` : o.quantity) },
      { key: 'price', label: 'Price', cell: (o) => { const n = priceOf(o); return n === null ? <span className="text-muted">–</span> : fmt(n); } },
      { key: 'status', label: 'State', align: 'left', cell: (o) => <span className={tone[o.status]} title={o.rejectReason ?? undefined}>{STATUS[o.status]}{o.status === 'REJECTED' && /margin/i.test(o.rejectReason ?? '') && ', margin'}</span> },
      { key: 'by', label: 'Placed by', align: 'left', cell: (o) => <WhoTag by={whoOf(o)} /> },
      { key: 'action', label: <span className="sr-only">Action</span>, cell: action },
    ]} />
  );
}

export function TradesTable({ rows, maxHeight }: { rows: readonly TradeDto[]; maxHeight?: number }) {
  return (
    <DataTable caption="Trades" rows={rows} rowKey={(t) => t.id} maxHeight={maxHeight} empty={quiet('No trades today.')} columns={[
      { key: 'time', label: 'Time', cell: (t) => clockSeconds(t.executedAt) },
      { key: 'name', label: 'Contract', align: 'left', cell: orderName },
      { key: 'side', label: 'Side', align: 'left', cell: (t) => (t.side === 'BUY' ? 'Buy' : 'Sell') },
      { key: 'quantity', label: 'Quantity', cell: (t) => t.quantity },
      { key: 'price', label: 'Price', cell: (t) => fmt(Number(t.fillPrice)) },
      { key: 'charges', label: 'Charges', cell: (t) => inr(Number(t.charges), 2) },
      { key: 'result', label: 'Result', cell: (t) => (t.realizedPnl === null ? <span className="text-muted">Opened</span> : <Money value={Number(t.realizedPnl)} digits={2} />) },
      { key: 'by', label: 'Placed by', align: 'left', cell: (t) => <WhoTag by={whoOf(t)} /> },
    ]} />
  );
}

/** Orders and trades as lines, for a phone. */
export function OrderLines({ rows, onOpen, empty }: { rows: readonly OrderDto[]; onOpen: (o: OrderDto) => void; empty: string }) {
  if (rows.length === 0) return <p className="py-3 text-[13px] text-muted">{empty}</p>;
  return (
    <ul aria-label="Orders">
      {rows.map((o) => {
        const price = priceOf(o);
        return (
          <li key={o.id} className="border-b border-border">
            <button type="button" onClick={() => onOpen(o)} className="flex min-h-[56px] w-full items-center justify-between gap-3 text-left text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
              <span className="min-w-0"><b className="block truncate text-[14px] font-semibold">{nameOf(o)}</b><span className="text-[12px] text-muted">{o.side === 'BUY' ? 'Buy' : 'Sell'} {o.quantity}, {TYPE[o.type].toLowerCase()}, by {whoOf(o).who === 'You' ? 'you' : whoOf(o).who === 'Agent' ? 'an agent' : 'square-off'}</span></span>
              <span className="shrink-0 text-right"><span className={tone[o.status]}>{STATUS[o.status]}</span><span className="block text-[12px] text-muted">{moment(o.placedAt)}{price !== null && `, ${fmt(price)}`}</span></span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
export function TradeLines({ rows }: { rows: readonly TradeDto[] }) {
  if (rows.length === 0) return <p className="py-3 text-[13px] text-muted">No trades today.</p>;
  return (
    <ul aria-label="Trades">
      {rows.map((t) => (
        <li key={t.id} className="flex min-h-[52px] items-center justify-between gap-3 border-b border-border text-[13px]">
          <span className="min-w-0"><b className="block truncate text-[14px] font-semibold">{nameOf(t)}</b><span className="text-[12px] text-muted">{t.side === 'BUY' ? 'Bought' : 'Sold'} {t.quantity} at {fmt(Number(t.fillPrice))}</span></span>
          <span className="shrink-0 text-right">{t.realizedPnl === null ? <span className="text-muted">Opened</span> : <Money value={Number(t.realizedPnl)} />}<span className="block text-[12px] text-muted">{clockSeconds(t.executedAt)}</span></span>
        </li>
      ))}
    </ul>
  );
}
