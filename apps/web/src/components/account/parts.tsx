'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Tag, cn } from '@startova/ui';
import { chartHref, orderChart, positionChart } from '@/lib/account/chart-href';
import { said } from '@/lib/account/said';
import type { Who } from '@/lib/account/words';
import { inr } from '@/lib/format';
import { useLiveMarks } from '@/lib/live/useLiveMarks';
import { useInvalidateTradingData, useOrders, usePositions, useTrades } from '@/lib/query/usePortfolio';
import { useDisciplineStore } from '@/lib/store/disciplineStore';

export { chartHref, orderChart, positionChart };

/** Signed rupees with direction in colour and sign. */
export function Money({ value, digits = 0 }: { value: number; digits?: 0 | 2 }) {
  return <span className={cn('tabular-nums', value > 0 ? 'text-up-text' : value < 0 ? 'text-down-text' : 'text-text')}>{value > 0 ? '+' : value < 0 ? '−' : ''}{inr(value, digits)}</span>;
}

/** You, Agent, Square-off or Expiry, with what is known about it on hover. */
export function WhoTag({ by }: { by: { who: Who; note: string | null } }) {
  return <Tag tone={by.who === 'Agent' ? 'accent' : 'plain'} title={by.note ?? undefined}>{by.who}</Tag>;
}

/** A small action in a row of a table. `name` says it in full to a screen reader. */
export function RowAction({ children, name, onClick, danger, disabled }: { children: ReactNode; name: string; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" aria-label={name} disabled={disabled} onClick={onClick} className={cn('min-h-[24px] rounded-tag px-1 text-[12px] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-55 max-[760px]:min-h-[44px]', danger ? 'text-down-text' : 'text-accent')}>
      {children}
    </button>
  );
}

/** Open positions at the live price, every order and every trade, each asked for once for the whole page. */
export function useAccount(signedIn: boolean) {
  const positions = usePositions(signedIn);
  const orders = useOrders(undefined, signedIn);
  const trades = useTrades(signedIn);
  const marked = useLiveMarks(positions.data ?? null, signedIn);
  const open = useMemo(() => marked?.filter((p) => p.positionStatus === 'OPEN') ?? null, [marked]);
  return { positions, orders, trades, open };
}

/** How long an action waits for the lists it changed. */
const LISTS_MS = 4_000;

/**
 * One action at a time: a second press while the first is on its way does nothing.
 * It ends when the lists are read again, so the next press sees what this one did.
 */
export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = useInvalidateTradingData();
  /** True when it worked. */
  async function run(job: () => Promise<unknown>): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(null);
    let worked = true;
    try {
      await job();
    } catch (err) {
      worked = false;
      setError(said(err));
    }
    void useDisciplineStore.getState().refresh();
    await Promise.race([reload(), new Promise((r) => setTimeout(r, LISTS_MS))]);
    running.current = false;
    setBusy(false);
    return worked;
  }
  return { busy, error, run, clear: () => setError(null) };
}
