'use client';

import { useEffect, useState } from 'react';
import { Button, Field, TextInput } from '@startova/ui';
import { exitChanges, levelNote, levelOf, ownExits, readLevel, type ExitChange, type ExitKind } from '@/lib/account/position';
import { Refused } from '@/lib/account/said';
import { cancelOrder, modifyOrder, placeOrder, type OrderDto, type PositionDto } from '@/lib/oms';
import { useAction } from './parts';

const LABEL: Record<ExitKind, string> = { stop: 'Your own stop', exit: 'Your own exit' };
const text = (n: number | null) => (n === null ? '' : String(n));

/** Closing never asks for a reason and needs no money, so these go straight to the order engine. */
async function send(p: PositionDto, c: ExitChange): Promise<void> {
  const quantity = Math.abs(p.quantity);
  if (c.do === 'cancel') return void (await cancelOrder(c.id));
  const price = c.kind === 'stop' ? { triggerPrice: c.level } : { price: c.level };
  if (c.do === 'change') return void (await modifyOrder(c.id, { quantity, ...price }));
  const o = await placeOrder({ symbol: p.symbol, side: p.quantity > 0 ? 'SELL' : 'BUY', type: c.kind === 'stop' ? 'SL_M' : 'LIMIT', quantity, productType: p.productType, reduceOnly: true, ...price });
  if (o.status === 'REJECTED') throw new Refused(o.rejectReason ?? 'The order was refused.');
}

/**
 * A stop and an exit the person types for a position (boards "Trade-Positions" and
 * "Portfolio-Manage-Position"). They are waiting orders that close it. StartOva
 * never fills them in and never suggests a level.
 */
export function OwnExits({ position: p, orders }: { position: PositionDto; orders: readonly OrderDto[] | undefined }) {
  const now = ownExits(p, orders);
  const saved = { stop: text(levelOf(now.stop)), exit: text(levelOf(now.exit)) };
  /** Null while the field shows what is saved. */
  const [typed, setTyped] = useState<Record<ExitKind, string | null>>({ stop: null, exit: null });
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  // Another position starts with its own.
  useEffect(() => { setTyped({ stop: null, exit: null }); }, [p.id]);
  useEffect(() => { setDone(false); }, [p.id, p.quantity]);

  const shown = { stop: typed.stop ?? saved.stop, exit: typed.exit ?? saved.exit };
  const read = { stop: readLevel('stop', shown.stop, p), exit: readLevel('exit', shown.exit, p) };
  // What is saved already is not refused again because the price has come close to it.
  const wrong = (kind: ExitKind) => (typed[kind] === null ? null : read[kind].wrong);
  const want = { stop: typed.stop === null ? levelOf(now.stop) : read.stop.level, exit: typed.exit === null ? levelOf(now.exit) : read.exit.level };
  const changes = orders ? exitChanges(p, now, want) : [];
  const covered = [now.stop, now.exit].filter((o): o is OrderDto => !!o && o.quantity < Math.abs(p.quantity));

  async function save() {
    setDone(false);
    const ok = await run(async () => { for (const c of changes) await send(p, c); });
    if (!ok) return;
    setTyped({ stop: null, exit: null });
    setDone(true);
  }
  const field = (kind: ExitKind) => {
    const level = want[kind];
    return (
      <Field label={LABEL[kind]} error={wrong(kind) ?? undefined} hint={level ? levelNote(p, level) : 'None. Type a price to set one.'}>
        {(c) => <TextInput {...c} inputMode="decimal" autoComplete="off" maxLength={14} disabled={busy || !orders} value={shown[kind]} onChange={(e) => { setDone(false); setTyped({ ...typed, [kind]: e.target.value }); }} className="tabular-nums" />}
      </Field>
    );
  };
  return (
    <form aria-label="Your own stop and exit" className="flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); if (!done && changes.length > 0 && !wrong('stop') && !wrong('exit')) void save(); }}>
      {field('stop')}
      {field('exit')}
      {covered.length > 0 && <p className="text-[12px] text-amber">It covers {covered[0]!.quantity} of the {Math.abs(p.quantity)} you hold. Save to cover all.</p>}
      {now.more > 0 && <p className="text-[12px] text-muted">{now.more === 1 ? 'One more order is' : `${now.more} more orders are`} waiting to close it. See Orders.</p>}
      <Button type="submit" disabled={busy || done || changes.length === 0 || !!wrong('stop') || !!wrong('exit')}>{busy ? 'Saving…' : 'Save my exits'}</Button>
      {error && <p role="alert" className="text-[13px] text-down-text">{error}</p>}
      {done && <p role="status" className="text-[13px] text-up-text">Saved.</p>}
      <p className="text-[12px] text-muted">They wait until the next close of the market, 15:30, and end with the position. StartOva never fills these in and never suggests a level.</p>
    </form>
  );
}
