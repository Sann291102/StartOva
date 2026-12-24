'use client';

import { useState, type ReactNode } from 'react';
import { Button, ConfirmAction, DataTable, Skeleton, Tag, UiLink, Unavailable, cn, type DataColumn } from '@startova/ui';
import { Money } from '@/components/home/HomeParts';
import { tradeHref } from '@/components/markets/StockName';
import { fmt, inr } from '@/lib/format';
import { useLiveMarks } from '@/lib/live/useLiveMarks';
import { AGENT_EXIT_REASON_LABELS, cancelOrder, exitAll, exitPosition, parseOptionSymbol, type OrderAttribution, type OrderDto, type OrderStatus, type PositionDto, type TradeDto } from '@/lib/oms';
import { useInvalidateTradingData, useOrders, usePositions, useTrades } from '@/lib/query/usePortfolio';
import { useSessionStore } from '@/lib/store/sessionStore';

export const LISTS = ['Positions', 'Orders', 'Trades'] as const;
export type List = (typeof LISTS)[number];
/** Orders that can still fill. */
const OPEN = new Set<OrderStatus>(['PENDING', 'OPEN', 'TRIGGER_PENDING', 'PARTIALLY_FILLED']);
const STATUS: Record<OrderStatus, string> = { PENDING: 'Waiting', OPEN: 'Waiting', TRIGGER_PENDING: 'Waiting for its trigger', PARTIALLY_FILLED: 'Partly filled', FILLED: 'Filled', CANCELLED: 'Cancelled', REJECTED: 'Rejected', EXPIRED: 'Expired' };

const at = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' });
/** The chart of what was traded; an option opens as that contract. */
export function chartHref(symbol: string): string {
  const o = parseOptionSymbol(symbol);
  return o ? `/trade?${new URLSearchParams({ symbol: o.underlying, strike: String(o.strike), type: o.optionType, expiry: o.expiryIso })}` : tradeHref(symbol);
}

function By({ agent, note }: { agent: string | null; note?: string | null }) {
  return agent ? <Tag tone="accent" title={[agent, note].filter(Boolean).join(', ')}>Agent</Tag> : <Tag>You</Tag>;
}
const byOf = (o: OrderAttribution) => <By agent={o.source === 'AGENT' ? (o.agentName ?? o.agent ?? o.placedByAgent ?? 'Agent') : null} note={o.role === 'EXIT' ? `closed it${o.exitReason ? `: ${AGENT_EXIT_REASON_LABELS[o.exitReason] ?? o.exitReason}` : ''}` : o.role === 'ENTRY' ? 'opened it' : null} />;

type Asked = { what: 'exit'; row: PositionDto } | { what: 'all'; count: number } | { what: 'cancel'; row: OrderDto };

/** Positions, orders and trades of the paper account under the chart (board "Trade-Chart"). */
export function Blotter({ list, onList, lines }: { list: List; onList: (l: List) => void; /** Short lines for a phone. */ lines?: boolean }) {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const positions = usePositions(signedIn);
  const orders = useOrders(undefined, signedIn);
  const trades = useTrades(signedIn);
  const marked = useLiveMarks(positions.data ?? null, signedIn);
  const reload = useInvalidateTradingData();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = marked?.filter((p) => p.positionStatus === 'OPEN') ?? null;
  const counts: Record<List, number | undefined> = { Positions: open?.length, Orders: orders.data?.filter((o) => OPEN.has(o.status)).length, Trades: trades.data?.length };
  const q = { Positions: positions, Orders: orders, Trades: trades }[list];

  async function act() {
    if (!asked || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (asked.what === 'exit') {
        const o = await exitPosition(asked.row.instrumentId, asked.row.productType);
        if (o.status === 'REJECTED') throw new Error(o.rejectReason ?? 'The order was refused.');
      } else if (asked.what === 'all') {
        const left = (await exitAll()).filter((r) => r.error || r.order?.status === 'REJECTED');
        if (left.length > 0) throw new Error(`Still open: ${left.map((r) => r.symbol).join(', ')}. ${left[0]!.error ?? left[0]!.order?.rejectReason ?? 'The order was refused.'}`);
      }
      else await cancelOrder(asked.row.id);
      setAsked(null);
    } catch (err) {
      const said = err instanceof Error ? err.message : 'It did not work. Try again.';
      setError(/^reduce-only/.test(said) ? 'It is closed already, or smaller than it was. The list is being read again.' : said);
    } finally {
      setBusy(false);
      reload();
    }
  }

  const action = (label: string, name: string, onClick: () => void) => <button type="button" aria-label={name} onClick={onClick} className="min-h-[24px] rounded-tag px-1 text-[12px] text-down-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">{label}</button>;
  const nameOf = (r: { instrument?: { displayName: string; symbol: string }; instrumentId: string }) => (r.instrument ? <UiLink href={chartHref(r.instrument.symbol)} className="font-semibold hover:underline">{r.instrument.displayName}</UiLink> : <b>{r.instrumentId}</b>);
  const table = <R,>(caption: string, rows: readonly R[], key: (r: R) => string, columns: DataColumn<R>[], none: string) => <DataTable caption={caption} rows={rows} rowKey={key} columns={columns} maxHeight={330} empty={<span className="text-[13px] text-muted">{none}</span>} />;

  let body: ReactNode;
  if (!signedIn) body = <p className="py-3 text-[13px] text-muted">Your positions and orders appear here when you are signed in.</p>;
  else if (q.isError && !q.data) body = <Unavailable reason={`Your ${list.toLowerCase()} cannot be loaded right now.`} onRetry={() => void q.refetch()} busy={q.isFetching} className="py-3" />;
  else if (!q.data) body = <Skeleton className="mt-2 h-[96px] w-full" />;
  else if (list === 'Positions') {
    body = lines ? (
      <ul aria-label="Positions">
        {open!.map((p) => (
          <li key={p.id} className="flex min-h-[52px] items-center justify-between gap-3 border-b border-border text-[13px]">
            <span className="min-w-0"><UiLink href={chartHref(p.symbol)} className="block truncate text-[14px] font-semibold">{p.displayName}</UiLink><span className="text-[12px] text-muted">{p.quantity > 0 ? 'Long' : 'Short'} {Math.abs(p.quantity)}, by {p.agent ? 'an agent' : 'you'}</span></span>
            <span className="flex items-center gap-2 text-right"><span><Money value={p.unrealizedPnl} /><span className="block text-[12px]">{fmt(p.currentPrice)}{p.priceStatus === 'stale' && ', old'}</span></span>{action('Exit', `Exit ${p.displayName}`, () => { setError(null); setAsked({ what: 'exit', row: p }); })}</span>
          </li>
        ))}
        {open!.length === 0 && <li className="py-3 text-[13px] text-muted">No open positions. A filled order appears here at once.</li>}
      </ul>
    ) : table('Open positions', open!, (p) => p.id, [
      { key: 'name', label: 'Contract', cell: (p) => <UiLink href={chartHref(p.symbol)} className="font-semibold hover:underline">{p.displayName}</UiLink> },
      { key: 'quantity', label: 'Quantity', cell: (p) => <span title={p.quantity > 0 ? 'Long' : 'Short'}>{p.quantity > 0 ? '' : '−'}{Math.abs(p.quantity)}</span> },
      { key: 'average', label: 'Average', cell: (p) => fmt(p.avgPrice) },
      { key: 'now', label: 'Now', cell: (p) => <>{fmt(p.currentPrice)}{p.priceStatus === 'stale' && <Tag tone="amber" className="ml-1.5" title="The last price that is known, not a live one">Old</Tag>}</> },
      { key: 'result', label: 'Result', cell: (p) => <Money value={p.unrealizedPnl} /> },
      { key: 'by', label: 'Placed by', align: 'left', cell: (p) => <By agent={p.agent?.name ?? null} note={p.agent && p.agent.quantity < Math.abs(p.quantity) ? `${p.agent.quantity} of ${Math.abs(p.quantity)}` : p.agent?.status} /> },
      { key: 'action', label: 'Action', cell: (p) => action('Exit', `Exit ${p.displayName}`, () => { setError(null); setAsked({ what: 'exit', row: p }); }) },
    ], 'No open positions. A filled order appears here at once.');
  } else if (list === 'Orders') {
    body = table('Orders', orders.data!.slice(0, 50), (o) => o.id, [
      { key: 'name', label: 'Contract', cell: nameOf },
      { key: 'side', label: 'Side', align: 'left', cell: (o) => (o.side === 'BUY' ? 'Buy' : 'Sell') },
      { key: 'quantity', label: 'Filled', cell: (o) => `${o.filledQuantity} of ${o.quantity}` },
      { key: 'price', label: 'Price', cell: (o) => (o.avgFillPrice ? fmt(Number(o.avgFillPrice)) : o.price ? fmt(Number(o.price)) : 'Market') },
      { key: 'status', label: 'State', align: 'left', cell: (o) => <span title={o.rejectReason ?? undefined}>{STATUS[o.status]}{o.rejectReason && <span className="text-muted">, {o.rejectReason}</span>}</span> },
      { key: 'by', label: 'Placed by', align: 'left', cell: byOf },
      { key: 'action', label: 'Action', cell: (o) => (OPEN.has(o.status) ? action('Cancel', `Cancel the order for ${o.instrument?.displayName ?? o.instrumentId}`, () => { setError(null); setAsked({ what: 'cancel', row: o }); }) : null) },
    ], 'No orders yet.');
  } else {
    body = table<TradeDto>('Trades', trades.data!.slice(0, 50), (t) => t.id, [
      { key: 'name', label: 'Contract', cell: nameOf },
      { key: 'side', label: 'Side', align: 'left', cell: (t) => (t.side === 'BUY' ? 'Buy' : 'Sell') },
      { key: 'quantity', label: 'Quantity', cell: (t) => t.quantity },
      { key: 'price', label: 'Price', cell: (t) => fmt(Number(t.fillPrice)) },
      { key: 'time', label: 'Time', cell: (t) => at(t.executedAt) },
      { key: 'charges', label: 'Charges', cell: (t) => inr(Number(t.charges), 2) },
      { key: 'result', label: 'Result', cell: (t) => (t.realizedPnl === null ? <span className="text-muted">Opened</span> : <Money value={Number(t.realizedPnl)} digits={2} />) },
      { key: 'by', label: 'Placed by', align: 'left', cell: byOf },
    ], 'No trades today.');
  }

  return (
    <section aria-label="Positions, orders and trades" data-testid="trade-blotter">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-border2">
        <div role="group" aria-label="List" className="flex gap-5">
          {LISTS.map((l) => (
            <button key={l} type="button" aria-pressed={l === list} onClick={() => onList(l)} className={cn('-mb-px border-b-2 py-[9px] text-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', l === list ? 'border-accent font-semibold text-text' : 'border-transparent text-muted hover:text-text')}>
              {l}{counts[l] !== undefined && `, ${counts[l]}`}
            </button>
          ))}
        </div>
        <span className="ml-auto flex items-center gap-4">
          {list === 'Positions' && (open?.length ?? 0) > 1 && <Button variant="danger" size="sm" onClick={() => { setError(null); setAsked({ what: 'all', count: open!.length }); }}>Exit all</Button>}
          <UiLink href="/portfolio" className="text-[12px] text-accent hover:underline">Open portfolio</UiLink>
        </span>
      </div>
      {body}
      <ConfirmAction
        open={asked !== null}
        title={asked?.what === 'exit' ? `Exit ${asked.row.displayName}?` : asked?.what === 'all' ? 'Exit all positions?' : 'Cancel this order?'}
        effect={asked?.what === 'exit' ? `All ${Math.abs(asked.row.quantity)} are ${asked.row.quantity > 0 ? 'sold' : 'bought back'} on paper at the market price, ${asked.row.priceStatus === 'stale' ? 'last known' : 'now'} ${fmt(asked.row.currentPrice)}.` : asked?.what === 'all' ? `${asked.count} positions are closed on paper at the market price.` : asked ? `${asked.row.side === 'BUY' ? 'Buy' : 'Sell'} ${asked.row.quantity} ${asked.row.instrument?.displayName ?? ''} is taken back. What is already filled stays.` : ''}
        action={asked?.what === 'exit' ? 'Exit position' : asked?.what === 'all' ? `Exit ${asked.count} positions` : 'Cancel order'}
        stay={asked?.what === 'cancel' ? 'Keep the order' : asked?.what === 'all' ? 'Keep them' : 'Keep it'}
        busy={busy}
        error={error}
        onConfirm={() => void act()}
        onClose={() => setAsked(null)}
      />
    </section>
  );
}
