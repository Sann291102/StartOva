'use client';

import { ConfirmAction } from '@startova/ui';
import { Refused } from '@/lib/account/said';
import { nameOf } from '@/lib/account/words';
import { fmt } from '@/lib/format';
import { cancelOrder, exitAll, exitPosition, type OrderDto, type PositionDto } from '@/lib/oms';
import { useAction } from './parts';

/** What the person is asked before something is closed or taken back. */
export type Asked =
  | { what: 'exit'; row: PositionDto }
  /** `everything` when the list is the whole account: the server then closes what is open at that moment. */
  | { what: 'exits'; rows: PositionDto[]; which: string; everything?: boolean }
  | { what: 'cancel'; row: OrderDto }
  | { what: 'cancels'; rows: OrderDto[]; which: string };

const filled = (o: OrderDto) => {
  if (o.status === 'REJECTED') throw new Refused(o.rejectReason ?? 'The order was refused.');
};
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

async function act(asked: Asked): Promise<void> {
  if (asked.what === 'exit') return filled(await exitPosition(asked.row.instrumentId, asked.row.productType));
  if (asked.what === 'cancel') return void (await cancelOrder(asked.row.id));
  const left: string[] = [];
  let why = '';
  if (asked.what === 'exits' && asked.everything) {
    for (const r of await exitAll()) {
      if (!r.error && r.order?.status !== 'REJECTED') continue;
      left.push(asked.rows.find((p) => p.instrumentId === r.instrumentId)?.displayName ?? r.symbol);
      why ||= r.error ?? r.order?.rejectReason ?? '';
    }
  } else {
    // One after the other: one that is refused does not stop the rest.
    const jobs = asked.what === 'exits'
      ? asked.rows.map((p) => ({ name: p.displayName, go: async () => filled(await exitPosition(p.instrumentId, p.productType)) }))
      : asked.rows.map((o) => ({ name: nameOf(o), go: async () => void (await cancelOrder(o.id)) }));
    for (const job of jobs) {
      try {
        await job.go();
      } catch (err) {
        left.push(job.name);
        why ||= err instanceof Error ? err.message : '';
      }
    }
  }
  if (left.length > 0) throw new Refused(`Still ${asked.what === 'exits' ? 'open' : 'waiting'}: ${left.join(', ')}. ${why || 'The server refused it.'}`);
}

/** The window for every action that closes a position or takes an order back. */
export function Ask({ asked, onClose }: { asked: Asked | null; onClose: () => void }) {
  const { busy, error, run, clear } = useAction();
  const close = () => { clear(); onClose(); };
  const words = asked ? wordsOf(asked) : { title: '', effect: '', action: '', stay: '' };
  return <ConfirmAction open={asked !== null} {...words} busy={busy} error={error} onClose={close} onConfirm={() => { if (asked) void run(() => act(asked)).then((ok) => { if (ok) close(); }); }} />;
}

function wordsOf(asked: Asked): { title: string; effect: string; action: string; stay: string } {
  switch (asked.what) {
    case 'exit': {
      const { displayName, quantity, priceStatus, currentPrice } = asked.row;
      return { title: `Exit ${displayName}?`, effect: `All ${Math.abs(quantity)} are ${quantity > 0 ? 'sold' : 'bought back'} on paper at the market price${priceStatus === 'stale' ? '. There is no live price now, so it may be refused' : `, now ${fmt(currentPrice)}`}.`, action: 'Exit position', stay: 'Keep it' };
    }
    case 'exits': {
      const n = many(asked.rows.length, 'position');
      return { title: `Exit ${asked.which}?`, effect: `${n} ${asked.rows.length === 1 ? 'is' : 'are'} closed on paper at the market price: ${asked.rows.map((p) => p.displayName).join(', ')}.`, action: `Exit ${n}`, stay: 'Keep them' };
    }
    case 'cancel': {
      const o = asked.row;
      return { title: 'Cancel this order?', effect: `${o.side === 'BUY' ? 'Buy' : 'Sell'} ${o.quantity} ${nameOf(o)} is taken back. What is already filled stays.`, action: 'Cancel order', stay: 'Keep the order' };
    }
    case 'cancels': {
      const n = many(asked.rows.length, 'order');
      return { title: `Cancel ${asked.which}?`, effect: `${n} ${asked.rows.length === 1 ? 'is' : 'are'} taken back: ${asked.rows.map(nameOf).join(', ')}. What is already filled stays.`, action: `Cancel ${n}`, stay: 'Keep them' };
    }
  }
}
