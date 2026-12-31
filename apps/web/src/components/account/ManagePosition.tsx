'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Dialog, Field, KeyValue, SegmentedControl, SelectInput, Skeleton, TextInput } from '@startova/ui';
import { FrictionPrompt } from '@/components/discipline/FrictionPrompt';
import { marginAfter, partOf, signed, storyOf, wrongCount } from '@/lib/account/position';
import { ARRIVED_BEFORE, Refused, said } from '@/lib/account/said';
import { PRODUCT, moment, openerOf, sideOf } from '@/lib/account/words';
import { DisciplineBreachError, placeOrderWithDiscipline, type PlaceOrderWithOverride } from '@/lib/discipline';
import { fmt, inr } from '@/lib/format';
import { convertPosition, exitPosition, placeOrder, previewConvertPosition, type OrderDto, type PositionDto, type ProductType, type TradeDto } from '@/lib/oms';
import { useDisciplineStore } from '@/lib/store/disciplineStore';
import { OwnExits } from './OwnExits';
import { useAction } from './parts';
import { Price, Result } from './tables';

export type ManageTab = 'part' | 'all' | 'add' | 'reverse' | 'product' | 'exits';
const TABS: ReadonlyArray<{ value: ManageTab; label: string }> = [
  { value: 'part', label: 'Close part' }, { value: 'all', label: 'Close all' }, { value: 'add', label: 'Add' },
  { value: 'reverse', label: 'Reverse' }, { value: 'product', label: 'Change product' }, { value: 'exits', label: 'My own exits' },
];
const accepted = (o: OrderDto) => {
  if (o.status === 'REJECTED') throw new Refused(o.rejectReason ?? 'The order was refused.');
  if (o.alreadyPlaced) throw new Refused(ARRIVED_BEFORE);
};

/**
 * Everything one can do with an open position (board "Portfolio-Manage-Position").
 * Closing never asks for a reason. Adding and turning around are new trades: they
 * need the person's rules, and going past one asks why.
 */
export function ManagePosition({ position, tab, orders, trades, onClose }: { position: PositionDto | null; tab: ManageTab; orders: readonly OrderDto[] | undefined; trades: readonly TradeDto[] | undefined; onClose: () => void }) {
  // It closes by itself when the position is gone, whoever closed it.
  return position && <Manage key={position.id} position={position} first={tab} orders={orders} trades={trades} onClose={onClose} />;
}

function Manage({ position: p, first, orders, trades, onClose }: { position: PositionDto; first: ManageTab; orders: readonly OrderDto[] | undefined; trades: readonly TradeDto[] | undefined; onClose: () => void }) {
  const held = Math.abs(p.quantity);
  const long = p.quantity > 0;
  const part = partOf(p);
  const [tab, setTab] = useState<ManageTab>(first === 'part' && part === null ? 'all' : first);
  const [count, setCount] = useState(String(first === 'add' ? p.lotSize : (part ?? held)));
  const [type, setType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [limit, setLimit] = useState('');
  const others = (Object.keys(PRODUCT) as ProductType[]).filter((x) => x !== p.productType);
  const [to, setTo] = useState<ProductType>(others[0]!);
  const { busy, error, run, clear } = useAction();
  /** A new trade that one of the person's limits stopped: the reason they type belongs to it. */
  const [stopped, setStopped] = useState<PlaceOrderWithOverride | null>(null);
  const breach = useDisciplineStore((s) => s.breach);
  useEffect(() => { if (!breach) setStopped(null); }, [breach]);
  const asking = useRef(false);
  asking.current = stopped !== null;
  useEffect(() => () => { if (asking.current) useDisciplineStore.getState().closeBreach(); }, []);

  const preview = useQuery({ queryKey: ['portfolio', 'convert', p.instrumentId, p.productType, to, p.quantity], queryFn: () => previewConvertPosition(p.instrumentId, p.productType, to), enabled: tab === 'product', retry: false });
  const { opened } = storyOf(p, orders, trades);

  const wrong = tab === 'part' ? wrongCount(count, p.lotSize, held) : tab === 'add' ? wrongCount(count, p.lotSize) : null;
  const price = Number(limit);
  const wrongPrice = tab === 'part' && type === 'LIMIT' && !(price > 0) ? 'Type your price.' : null;
  const n = wrong ? 0 : Number(count);
  const after = tab === 'part' ? (wrong ? null : marginAfter(p, 'close', n)) : tab === 'all' ? 0 : tab === 'add' ? (wrong ? null : marginAfter(p, 'add', n)) : tab === 'reverse' ? marginAfter(p, 'reverse', held) : tab === 'product' ? (preview.data?.projectedMargin ?? null) : p.marginUsed;
  const current = tab === 'product' ? (preview.data?.currentMargin ?? p.marginUsed) : p.marginUsed;
  const go = (t: ManageTab) => { setTab(t); clear(); if (t === 'part') setCount(String(part ?? held)); if (t === 'add') setCount(String(p.lotSize)); };

  /** A trade that opens something. True when it was placed. */
  async function trade(request: PlaceOrderWithOverride) {
    const ok = await run(async () => {
      try {
        accepted(await placeOrderWithDiscipline(request));
      } catch (err) {
        if (!(err instanceof DisciplineBreachError)) throw err;
        setStopped(request);
        useDisciplineStore.getState().openBreach(err);
        throw new Refused('One of your limits is reached. Say why, or leave it.');
      }
    });
    if (ok) onClose();
  }
  async function press() {
    if (wrong || wrongPrice || busy) return;
    const [close, more] = long ? (['SELL', 'BUY'] as const) : (['BUY', 'SELL'] as const);
    if (tab === 'add' || tab === 'reverse') {
      // The window with the person's rules opens on the page; this one makes room for it.
      if (useDisciplineStore.getState().askForRules()) return onClose();
      return trade({ symbol: p.symbol, side: tab === 'add' ? more : close, type: 'MARKET', quantity: tab === 'add' ? n : held * 2, productType: p.productType, ...(tab === 'reverse' ? { expectedPosition: p.quantity } : {}) });
    }
    const ok = await run(async () => {
      if (tab === 'product') await convertPosition(p.instrumentId, p.productType, to);
      else if (tab === 'part' && type === 'LIMIT') accepted(await placeOrder({ symbol: p.symbol, side: close, type: 'LIMIT', quantity: n, price, productType: p.productType, reduceOnly: true }));
      else accepted(await exitPosition(p.instrumentId, p.productType, tab === 'part' ? n : undefined));
    });
    if (ok) onClose();
  }

  const verb = long ? 'Sell' : 'Buy back';
  const stale = p.priceStatus === 'stale';
  const now = `the market price${stale ? ' (there is no live price now, so it may be refused)' : `, now ${fmt(p.currentPrice)}`}`;
  const button = { part: `${verb} ${n || ''} on paper`.replace('  ', ' '), all: `${verb} all ${held} on paper`, add: `${long ? 'Buy' : 'Sell'} ${n || ''} more on paper`.replace('  ', ' '), reverse: `Turn to ${long ? 'short' : 'long'} ${held}`, product: `Change to ${PRODUCT[to].toLowerCase()}`, exits: '' }[tab];
  const countField = (label: string) => (
    <Field label={label} error={wrong ?? undefined} hint={p.lotSize > 1 ? `1 lot is ${p.lotSize}.` : undefined}>
      {(c) => <TextInput {...c} inputMode="numeric" autoComplete="off" maxLength={9} value={count} onChange={(e) => setCount(e.target.value)} className="tabular-nums" />}
    </Field>
  );
  const body: Record<Exclude<ManageTab, 'exits'>, ReactNode> = {
    part: (
      <div className="grid gap-3.5 min-[620px]:grid-cols-2">
        {countField('Quantity to close')}
        <Field label="Order type">{(c) => <SelectInput {...c} value={type} onChange={(e) => setType(e.target.value as 'MARKET' | 'LIMIT')}><option value="MARKET">Market</option><option value="LIMIT">Limit</option></SelectInput>}</Field>
        {type === 'LIMIT' && <Field label="Your price" error={wrongPrice ?? undefined} hint="Waits until the market reaches it, or until the next close of the market.">{(c) => <TextInput {...c} inputMode="decimal" autoComplete="off" maxLength={14} value={limit} onChange={(e) => setLimit(e.target.value)} className="tabular-nums" />}</Field>}
      </div>
    ),
    all: <p>All {held} are {long ? 'sold' : 'bought back'} on paper at {now}. Orders that wait to close it end with it.</p>,
    add: <>{countField('Quantity to add')}<p>{long ? 'Bought' : 'Sold'} on paper at {now}{n > 0 && !stale && <>, about {inr(n * p.currentPrice)}</>}. This is a new trade and counts for your limits.</p></>,
    reverse: <p>One order {long ? 'sells' : 'buys'} {held * 2}: it closes your {held} {sideOf(p.quantity).toLowerCase()} and opens {held} {long ? 'short' : 'long'}, at {now}. This is a new trade and counts for your limits. Your own exits end with the old position.</p>,
    product: (
      <>
        <Field label="New product">{(c) => <SelectInput {...c} value={to} onChange={(e) => { clear(); setTo(e.target.value as ProductType); }}>{others.map((x) => <option key={x} value={x}>{PRODUCT[x]}</option>)}</SelectInput>}</Field>
        {preview.isError ? <p role="alert" className="text-down-text">{said(preview.error)}</p> : <p className="text-muted">Quantity and average stay as they are. Orders that wait to close it are cancelled.</p>}
      </>
    ),
  };

  return (
    <Dialog open onClose={onClose} busy={busy} className="w-[min(calc(100vw-24px),760px)]" title={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="text-[19px]">{p.displayName}</span><span className="text-[13px] font-normal text-muted">{sideOf(p.quantity)}, {held}, {PRODUCT[p.productType].toLowerCase()}</span><Button variant="outline" className="ml-auto !font-normal" disabled={busy} onClick={onClose}>Close</Button></span>}>
      <div className="grid gap-x-8 min-[620px]:grid-cols-2">
        <KeyValue items={[
          { label: 'Average', value: fmt(p.avgPrice) },
          { label: 'Now', value: <Price p={p} /> },
          { label: 'Result', value: <Result p={p} /> },
          ...(p.agent ? [{ label: 'Agent', value: openerOf(p).note }] : []),
          { label: 'Opened', value: opened ? `${moment(opened.at)}, by ${opened.who === 'You' ? 'you' : 'an agent'}` : 'Older than the list' },
        ]} />
        <KeyValue className="content-start" items={[
          { label: 'Margin now', value: inr(current) },
          { label: tab === 'product' ? 'Margin after' : 'Margin after, about', value: tab === 'product' && preview.isFetching ? <Skeleton className="h-4 w-16" /> : after === null ? '–' : inr(after) },
          { label: 'Change', value: after === null ? '–' : signed(Math.round(after) - Math.round(current)) },
        ]} />
      </div>
      <SegmentedControl label="What to do" value={tab} onChange={go} options={TABS.map((t) => ({ ...t, disabled: busy || (t.value === 'part' && part === null) }))} className="self-start" />
      {tab === 'exits' ? (p.agent ? <p className="text-[13px]">An agent manages this position and closes it by its own rules. You can still close it here yourself.</p> : <OwnExits position={p} orders={orders} />) : (
        <form className="flex flex-col gap-3.5 text-[13px]" onSubmit={(e) => { e.preventDefault(); void press(); }}>
          {body[tab]}
          {part === null && tab === 'all' && p.lotSize > 1 && <p className="text-muted">You hold one lot, so no part of it can be closed alone.</p>}
          {error && <p role="alert" className="text-down-text">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !!wrong || !!wrongPrice || (tab === 'product' && !preview.data)}>{busy ? 'Working…' : button}</Button>
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          </div>
        </form>
      )}
      {stopped && <FrictionPrompt onConfirm={async (reason) => { accepted(await placeOrderWithDiscipline({ ...stopped, ...reason })); await run(async () => undefined); onClose(); }} />}
    </Dialog>
  );
}
