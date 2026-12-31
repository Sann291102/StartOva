'use client';

import { useState } from 'react';
import { Button, Dialog, Field, KeyValue, TextInput, UiLink, buttonClasses } from '@startova/ui';
import { wrongCount } from '@/lib/account/position';
import { PRODUCT, STATUS, TYPE, isWaiting, moment, nameOf, whoOf } from '@/lib/account/words';
import { fmt, inr } from '@/lib/format';
import { cancelOrder, modifyOrder, type OrderDto } from '@/lib/oms';
import { Money, orderChart, useAction } from './parts';

/** An order that waits for a price can be changed; a partly filled one can only be cancelled. */
export const changeable = (o: OrderDto) => isWaiting(o) && o.status !== 'PARTIALLY_FILLED' && o.type !== 'MARKET';

/** Everything known about one order, and its change while it waits (board "Portfolio-Orders"). */
export function OrderWindow({ order, onClose }: { order: OrderDto | null; onClose: () => void }) {
  return order && <Window key={order.id} order={order} onClose={onClose} />;
}

function Window({ order: o, onClose }: { order: OrderDto; onClose: () => void }) {
  const [quantity, setQuantity] = useState(String(o.quantity));
  const [price, setPrice] = useState(o.price ? String(Number(o.price)) : '');
  const [trigger, setTrigger] = useState(o.triggerPrice ? String(Number(o.triggerPrice)) : '');
  const { busy, error, run } = useAction();
  const by = whoOf(o);
  const edit = changeable(o);
  const [hasPrice, hasTrigger] = [o.type === 'LIMIT' || o.type === 'SL', o.type === 'SL' || o.type === 'SL_M'];
  const wrong = wrongCount(quantity, o.instrument?.lotSize ?? 1);
  const bad = (on: boolean, text: string) => on && !(Number(text) > 0);
  const ready = !wrong && !bad(hasPrice, price) && !bad(hasTrigger, trigger);

  const save = () => run(() => modifyOrder(o.id, { ...(Number(quantity) !== o.quantity ? { quantity: Number(quantity) } : {}), ...(hasPrice ? { price: Number(price) } : {}), ...(hasTrigger ? { triggerPrice: Number(trigger) } : {}) })).then((ok) => { if (ok) onClose(); });
  const number = (label: string, value: string, set: (v: string) => void, on: boolean) => on && (
    <Field label={label} error={bad(on, value) ? 'Type a price.' : undefined}>{(c) => <TextInput {...c} inputMode="decimal" autoComplete="off" maxLength={14} value={value} onChange={(e) => set(e.target.value)} className="tabular-nums" />}</Field>
  );
  const items = [
    { label: 'State', value: STATUS[o.status] },
    { label: 'Order', value: `${o.side === 'BUY' ? 'Buy' : 'Sell'}, ${TYPE[o.type].toLowerCase()}, ${PRODUCT[o.productType].toLowerCase()}` },
    { label: 'Placed', value: moment(o.placedAt) },
    { label: 'Placed by', value: by.note && by.who === 'Agent' ? by.note : by.who },
    { label: 'Filled', value: `${o.filledQuantity} of ${o.quantity}` },
    ...(o.price && !edit ? [{ label: 'Limit price', value: fmt(Number(o.price)) }] : []),
    ...(o.triggerPrice && !edit ? [{ label: 'Stop price', value: fmt(Number(o.triggerPrice)) }] : []),
    ...(o.entryPrice != null ? [{ label: 'Entry', value: fmt(o.entryPrice) }] : []),
    ...(o.exitPrice != null ? [{ label: 'Exit', value: fmt(o.exitPrice) }] : []),
    ...(o.investedValue != null ? [{ label: 'Value at entry', value: inr(o.investedValue) }] : []),
    ...(o.realizedPnl != null ? [{ label: 'Result before charges', value: <Money value={o.realizedPnl} digits={2} /> }] : []),
    ...(o.filledQuantity > 0 ? [{ label: 'Charges', value: inr(Number(o.charges), 2) }] : []),
    ...(o.strategyName ? [{ label: 'Strategy', value: o.strategyName }] : []),
  ];
  return (
    <Dialog open title={nameOf(o)} onClose={onClose} busy={busy} actions={
      <>
        {edit && <Button disabled={busy || !ready} onClick={() => void save()}>{busy ? 'Working…' : 'Save the change'}</Button>}
        {isWaiting(o) && <Button variant="danger" disabled={busy} onClick={() => void run(() => cancelOrder(o.id)).then((ok) => { if (ok) onClose(); })}>Cancel order</Button>}
        {o.instrument && <UiLink href={orderChart(o.id, o.instrument.symbol, o)} className={buttonClasses({ variant: 'outline' })}>See on chart</UiLink>}
        <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
      </>
    }>
      {o.rejectReason && <p className="rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">{o.rejectReason}</p>}
      <KeyValue items={items} />
      {edit && (
        <div className="grid gap-3 min-[420px]:grid-cols-2">
          <Field label="Quantity" error={wrong ?? undefined}>{(c) => <TextInput {...c} inputMode="numeric" autoComplete="off" maxLength={9} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="tabular-nums" />}</Field>
          {number('Limit price', price, setPrice, hasPrice)}
          {number('Stop price', trigger, setTrigger, hasTrigger)}
        </div>
      )}
      {error && <p role="alert" className="text-[13px] text-down-text">{error}</p>}
    </Dialog>
  );
}
