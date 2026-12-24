'use client';

import { useState } from 'react';
import { Button, ConfirmAction } from '@startova/ui';
import { isWaiting } from '@/lib/account/words';
import { inr } from '@/lib/format';
import { resetWallet } from '@/lib/oms';
import { useHoldings, useOrders, usePositions } from '@/lib/query/usePortfolio';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useAction } from './parts';

const START = 1_000_000;

/** The window that starts the paper account over. It names what closes (board "Dialogs"). */
export function ResetWindow({ open, positions, holdings, orders, onClose, onDone }: { open: boolean; positions: number; holdings: number; orders: number; onClose: () => void; onDone?: () => void }) {
  const { busy, error, run, clear } = useAction();
  const close = () => { clear(); onClose(); };
  const count = (n: number, one: string, many: string, does: [string, string]) => (n > 0 ? [`${n} ${n === 1 ? one : many} ${does[n === 1 ? 0 : 1]}`] : []);
  const what = [...count(positions, 'position', 'positions', ['closes', 'close']), ...count(holdings, 'holding', 'holdings', ['is cleared', 'are cleared']), ...count(orders, 'waiting order', 'waiting orders', ['is cancelled', 'are cancelled'])];
  return (
    <ConfirmAction
      open={open}
      title="Reset the paper balance?"
      effect={`${what.length > 0 ? `${what.join(', ')}, and the` : 'The'} balance returns to ${inr(START)}. Your history is kept. This cannot be undone.`}
      action={`Reset to ${inr(START)}`}
      stay="Keep my balance"
      busy={busy}
      error={error}
      onClose={close}
      onConfirm={() => void run(resetWallet).then((ok) => { if (ok) { close(); onDone?.(); } })}
    />
  );
}

/** The button with its window, for a page that does not show the account. It opens when the counts are known. */
export function ResetBalance() {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const positions = usePositions(signedIn).data?.filter((p) => p.positionStatus === 'OPEN').length;
  const holdings = useHoldings(signedIn).data?.length;
  const orders = useOrders(undefined, signedIn).data?.filter(isWaiting).length;
  const known = positions !== undefined && holdings !== undefined && orders !== undefined;
  return (
    <>
      <Button variant="danger" disabled={!known} onClick={() => { setDone(false); setOpen(true); }}>Reset balance</Button>
      {done && <span role="status" className="ml-3 text-[13px] text-up-text">The balance is {inr(START)} again.</span>}
      <ResetWindow open={open} positions={positions ?? 0} holdings={holdings ?? 0} orders={orders ?? 0} onClose={() => setOpen(false)} onDone={() => setDone(true)} />
    </>
  );
}
