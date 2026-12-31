'use client';

import { useState, type ReactNode } from 'react';
import { Button, KeyValue, SegmentedControl, Skeleton, Tag, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import { Ask, type Asked } from '@/components/account/Ask';
import { ManagePosition, type ManageTab } from '@/components/account/ManagePosition';
import { OrderWindow, changeable } from '@/components/account/OrderWindow';
import { Money, RowAction, positionChart, useAccount } from '@/components/account/parts';
import { NO_POSITIONS, OrderLines, OrdersTable, PositionLines, PositionsTable, Price, Result, TradeLines, TradesTable } from '@/components/account/tables';
import { storyOf } from '@/lib/account/position';
import { dayKey, isWaiting, nameOf, sideOf } from '@/lib/account/words';
import { fmt, inr } from '@/lib/format';
import type { OrderDto, PositionDto } from '@/lib/oms';
import { usePortfolioSummary } from '@/lib/query/usePortfolio';
import { useDisciplineStore } from '@/lib/store/disciplineStore';
import { useSessionStore } from '@/lib/store/sessionStore';

export const LISTS = ['Positions', 'Orders', 'Trades'] as const;
export type List = (typeof LISTS)[number];
type Whose = 'Everyone' | 'You' | 'Agent';
/** Orders the panel draws; Portfolio has them all. */
const MOST = 50;

/**
 * Positions, orders and trades of the paper account under the chart (boards
 * "Trade-Positions" and "Phone-Positions"). A position that is pressed shows what
 * happened to it and what one can do.
 */
export function Blotter({ list, onList, lines }: { list: List; onList: (l: List) => void; /** Short lines for a phone. */ lines?: boolean }) {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const { positions, orders, trades, open } = useAccount(signedIn);
  const [whose, setWhose] = useState<Whose>('Everyone');
  const [picked, setPicked] = useState<string | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [managed, setManaged] = useState<{ id: string; tab: ManageTab } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);

  const today = dayKey(new Date());
  const wanted = (agent: boolean) => whose === 'Everyone' || (whose === 'Agent') === agent;
  const held = open?.filter((p) => wanted(!!p.agent)) ?? [];
  const placed = orders.data?.filter((o) => wanted(o.source === 'AGENT')) ?? [];
  const traded = trades.data?.filter((t) => wanted(t.source === 'AGENT') && dayKey(t.executedAt) === today) ?? [];
  const waiting = placed.filter(isWaiting);
  const chosen = held.find((p) => p.id === picked) ?? null;
  const count: Record<List, ReactNode> = {
    Positions: open && <Tag className="ml-1.5">{held.length}</Tag>,
    Orders: orders.data && (waiting.length > 0 ? <Tag tone="amber" className="ml-1.5">{waiting.length} waiting</Tag> : <Tag className="ml-1.5">{placed.length > MOST ? `${MOST}+` : placed.length}</Tag>),
    Trades: trades.data && <Tag className="ml-1.5">{traded.length}</Tag>,
  };
  const q = { Positions: positions, Orders: orders, Trades: trades }[list];
  const manage = (p: PositionDto, tab: ManageTab) => setManaged({ id: p.id, tab });
  const exit = (p: PositionDto) => setAsked({ what: 'exit', row: p });
  const exitAll = (
    <Button variant="danger" onClick={() => setAsked({ what: 'exits', rows: held, everything: whose === 'Everyone', which: whose === 'Everyone' ? 'all positions' : whose === 'You' ? 'your own positions' : 'the positions of agents' })}>Exit all</Button>
  );
  const cancelWaiting = <Button variant="danger" onClick={() => setAsked({ what: 'cancels', rows: waiting, which: 'the waiting orders' })}>Cancel waiting</Button>;

  let body: ReactNode;
  if (!signedIn) body = <p className="py-3 text-[13px] text-muted">Your positions and orders appear here when you are signed in.</p>;
  else if (q.isError && !q.data) body = <Unavailable reason={`Your ${list.toLowerCase()} cannot be loaded right now.`} onRetry={() => void q.refetch()} busy={q.isFetching} className="py-3" />;
  else if (!q.data) body = <Skeleton className="mt-2 h-[96px] w-full" />;
  else if (list === 'Positions') {
    const none = whose === 'Everyone' ? NO_POSITIONS : whose === 'You' ? 'You opened none of the open positions.' : 'No agent has an open position.';
    body = lines ? <PositionLines rows={held} onExit={exit} onModify={(p) => manage(p, 'part')} empty={none} /> : (
      <>
        <PositionsTable rows={held} maxHeight={330} selected={chosen?.id ?? null} onSelect={(p) => setPicked(p.id === picked ? null : p.id)} empty={none} action={(p) => <RowAction danger name={`Exit ${p.displayName}`} onClick={() => exit(p)}>Exit</RowAction>} />
        {chosen && <Chosen position={chosen} orders={orders.data} trades={trades.data} onExit={() => exit(chosen)} onManage={(tab) => manage(chosen, tab)} />}
      </>
    );
  } else if (list === 'Orders') {
    const rows = placed.slice(0, MOST);
    const empty = whose === 'Everyone' ? 'No orders yet.' : 'None of these.';
    const action = (o: OrderDto) => (
      <>
        <RowAction name={`${changeable(o) ? 'Change' : 'Details of'} the order for ${nameOf(o)}`} onClick={() => setOpened(o.id)}>{changeable(o) ? 'Change' : 'Details'}</RowAction>
        {isWaiting(o) && <RowAction danger name={`Cancel the order for ${nameOf(o)}`} onClick={() => setAsked({ what: 'cancel', row: o })}>Cancel</RowAction>}
      </>
    );
    body = lines ? <OrderLines rows={rows} onOpen={(o) => setOpened(o.id)} empty={empty} /> : <OrdersTable rows={rows} maxHeight={330} action={action} empty={empty} />;
  } else body = lines ? <TradeLines rows={traded} /> : <TradesTable rows={traded} maxHeight={330} />;

  return (
    <section aria-label="Positions, orders and trades" data-testid="trade-blotter" className={cn(!lines && 'rounded-card border border-border')}>
      {signedIn && <Strip open={open} short={lines} />}
      <div className={cn('flex flex-wrap items-center gap-x-5 border-b border-border2', !lines && 'px-3.5')}>
        <div role="group" aria-label="List" className={cn('flex gap-5', lines && 'w-full justify-between')}>
          {LISTS.map((l) => (
            <button key={l} type="button" aria-pressed={l === list} onClick={() => onList(l)} className={cn('-mb-px min-h-[44px] border-b-2 py-[9px] text-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', l === list ? 'border-accent font-semibold text-text' : 'border-transparent text-muted hover:text-text')}>
              {l}{count[l]}
            </button>
          ))}
        </div>
        {signedIn && !lines && (
          <span className="ml-auto flex flex-wrap items-center gap-3 py-1.5">
            <SegmentedControl label="Placed by" value={whose} onChange={setWhose} options={(['Everyone', 'You', 'Agent'] as const).map((value) => ({ value, label: value }))} />
            {list === 'Positions' && held.length > 0 && exitAll}
            {list === 'Orders' && waiting.length > 0 && cancelWaiting}
            <UiLink href="/portfolio" className="text-[12px] text-accent hover:underline">Open portfolio</UiLink>
          </span>
        )}
      </div>
      <div className={cn(!lines && 'px-3.5')}>{body}</div>
      {signedIn && lines && (
        <div className="flex flex-col items-start gap-3 pt-3">
          {list === 'Positions' && held.some((p) => p.productType === 'MIS') && <p className="text-[12px] text-muted">Intraday positions close at 15:15.</p>}
          <span className="flex flex-wrap items-center gap-4">
            {list === 'Positions' && held.length > 1 && exitAll}
            {list === 'Orders' && waiting.length > 1 && cancelWaiting}
            <UiLink href="/portfolio" className="text-[13px] text-accent hover:underline">Open portfolio</UiLink>
          </span>
        </div>
      )}
      <Ask asked={asked} onClose={() => setAsked(null)} />
      <ManagePosition position={open?.find((p) => p.id === managed?.id) ?? null} tab={managed?.tab ?? 'part'} orders={orders.data} trades={trades.data} onClose={() => setManaged(null)} />
      <OrderWindow order={orders.data?.find((o) => o.id === opened) ?? null} onClose={() => setOpened(null)} />
    </section>
  );
}

/** The account in one line. Every figure is the server's; the open result moves with the live price. */
function Strip({ open, short }: { open: PositionDto[] | null; short?: boolean }) {
  const { data } = usePortfolioSummary(true);
  const session = useDisciplineStore((s) => s.today?.session ?? null);
  const wait = <Skeleton className="h-5 w-16" />;
  const all: Array<{ label: string; value: ReactNode; note?: string; phone?: boolean }> = [
    { label: 'Open result', phone: true, value: open ? <Money value={open.reduce((a, p) => a + p.unrealizedPnl, 0)} /> : wait },
    { label: 'Closed today', note: 'Before charges', value: data ? <Money value={data.todaysRealizedPnl} /> : wait },
    { label: 'Today in all', phone: true, note: data && `After charges of ${inr(data.todaysCharges, 2)}`, value: data ? <Money value={data.dailyPnl} /> : wait },
    { label: 'Margin used', value: data ? inr(data.marginUsed) : wait },
    { label: 'Available', value: data ? inr(data.availableBalance) : wait },
    { label: 'Your orders today', phone: true, value: session ? `${session.budget.tradesTaken} of ${session.maxTrades}` : 'No limit set' },
  ];
  return (
    <dl aria-label="Your paper account today" className={cn('grid gap-3', short ? 'grid-cols-3 pb-2' : 'grid-cols-[repeat(auto-fit,minmax(110px,1fr))] border-b border-border px-3.5 py-3')}>
      {all.filter((f) => !short || f.phone).map((f) => (
        <div key={f.label} title={f.note}>
          <dt className="text-[12px] text-muted">{f.label}</dt>
          <dd className="text-[15px] font-bold tabular-nums">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Chosen({ position: p, orders, trades, onExit, onManage }: { position: PositionDto; orders: OrderDto[] | undefined; trades: Parameters<typeof storyOf>[2]; onExit: () => void; onManage: (tab: ManageTab) => void }) {
  const { events, charges } = storyOf(p, orders, trades);
  const paid = p.avgPrice * Math.abs(p.quantity);
  const title = (text: string) => <h3 className="pb-1.5 text-[14px] font-semibold">{text}</h3>;
  return (
    <div data-testid="chosen-position" className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-x-7 gap-y-4 border-t border-border2 py-3.5">
      <div>
        {title(`${p.displayName}, ${sideOf(p.quantity).toLowerCase()} ${Math.abs(p.quantity)}`)}
        <KeyValue items={[
          { label: 'Average', value: fmt(p.avgPrice) },
          { label: 'Now', value: <Price p={p} /> },
          { label: 'Result', value: p.priceStatus === 'stale' ? <Result p={p} /> : <><Money value={p.unrealizedPnl} />{paid > 0 && `, ${p.unrealizedPnl > 0 ? '+' : p.unrealizedPnl < 0 ? '−' : ''}${Math.abs((p.unrealizedPnl / paid) * 100).toFixed(2)}%`}</> },
          { label: 'Margin used', value: inr(p.marginUsed) },
          { label: 'Charges so far', value: charges === null ? 'Not in the list' : inr(charges, 2) },
        ]} />
      </div>
      <div>
        {title('What happened')}
        {events.length === 0 ? <p className="text-[13px] text-muted">It is older than the list of trades.</p> : (
          <ol className="flex flex-col gap-2 border-l-2 border-border2 pl-3 text-[13px]">
            {events.map((e) => <li key={e.id}><time className="block text-[12px] text-muted">{e.at}</time>{e.text}</li>)}
          </ol>
        )}
      </div>
      <div>
        {title('What you can do')}
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" onClick={onExit}>Exit</Button>
          <Button variant="outline" onClick={() => onManage('part')}>Modify</Button>
          <Button variant="outline" onClick={() => onManage('add')}>Add quantity</Button>
          <Button variant="outline" onClick={() => onManage('exits')}>My own exits</Button>
          <UiLink href={positionChart(p)} className={buttonClasses({ variant: 'outline' })}>See on chart</UiLink>
        </div>
      </div>
    </div>
  );
}
