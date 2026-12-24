'use client';

import { useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { Button, ConfirmAction, KeyValue, PageHeader, Section, SegmentedControl, Skeleton, Tabs, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { Ask, type Asked } from '@/components/account/Ask';
import type { ManageTab } from '@/components/account/ManagePosition';
import { useAccount, useAction } from '@/components/account/parts';
import { reportCsv } from '@/lib/account/overview';
import { dayKey, isWaiting } from '@/lib/account/words';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePhone } from '@/lib/hooks/usePhone';
import { inr } from '@/lib/format';
import { fetchHoldings, fetchPerformanceOverview, fetchPortfolio, fetchPositions, fetchTradeHistoryCsv, resetWallet, type HoldingDto, type PortfolioSummary, type PositionDto } from '@/lib/oms';
import { useHoldings, usePortfolioSummary } from '@/lib/query/usePortfolio';
import { downloadFile } from '@/lib/settings/export';
import { useSessionStore } from '@/lib/store/sessionStore';
import { Overview } from './Overview';

// Every page fetches the page behind each link of the rail beforehand. A view that is not open comes when it is.
const loading = () => <Skeleton className="mt-3 h-[240px] w-full" />;
const History = dynamic(() => import('./History').then((m) => m.History), { loading });
const Holdings = dynamic(() => import('./Lists').then((m) => m.Holdings), { loading });
const Orders = dynamic(() => import('./Lists').then((m) => m.Orders), { loading });
const Positions = dynamic(() => import('./Lists').then((m) => m.Positions), { loading });
const Performance = dynamic(() => import('./Performance').then((m) => m.Performance), { loading });
const ManagePosition = dynamic(() => import('@/components/account/ManagePosition').then((m) => m.ManagePosition));

const VIEWS = [
  { value: 'overview', label: 'Overview' }, { value: 'holdings', label: 'Holdings' }, { value: 'positions', label: 'Positions' },
  { value: 'orders', label: 'Orders' }, { value: 'history', label: 'Trade history' }, { value: 'performance', label: 'Performance' },
] as const;
type View = (typeof VIEWS)[number]['value'];
const START = 1_000_000;

export interface Book {
  account: ReturnType<typeof useAccount>;
  summary: PortfolioSummary | null;
  holdings: HoldingDto[] | null;
  ask: (a: Asked) => void;
  manage: (p: PositionDto, tab?: ManageTab) => void;
  reset: () => void;
  report: ReactNode;
}

/**
 * The page `/portfolio` (boards "Portfolio-Overview", "-Holdings", "-Positions",
 * "-Orders", "-History", "-Performance", "-Manage-Position", "-New-Account" and
 * "Phone-Portfolio"). The open view stands in the address.
 */
export function Portfolio() {
  const [params, set] = useAddress();
  const path = usePathname();
  const phone = usePhone();
  const status = useSessionStore((s) => s.status);
  const signedIn = status === 'authenticated';
  const view: View = VIEWS.find((v) => v.value === params.get('view'))?.value ?? 'overview';
  const account = useAccount(signedIn);
  const summary = usePortfolioSummary(signedIn);
  const holdings = useHoldings(signedIn);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [managed, setManaged] = useState<{ id: string; tab: ManageTab } | null>(null);
  const [resetting, setResetting] = useState(false);

  const report = <Report />;
  const book: Book = { account, summary: summary.data ?? null, holdings: holdings.data ?? null, ask: setAsked, manage: (p, tab = 'part') => setManaged({ id: p.id, tab }), reset: () => setResetting(true), report };
  // Everything on this page begins with an order, so a person without one has a new account.
  const fresh = !!account.orders.data && account.orders.data.length === 0 && account.open?.length === 0 && holdings.data?.length === 0;
  const failed = [summary, account.positions, account.orders, holdings].filter((q) => q.isError && !q.data);

  let body: ReactNode;
  if (status === 'unauthenticated') body = <div className="py-6"><p className="pb-3">Sign in to see your paper account.</p><UiLink href="/login?next=%2Fportfolio" className={buttonClasses()}>Sign in</UiLink></div>;
  else if (failed.length > 0) body = <Unavailable className="py-8" reason="Your account cannot be loaded right now." onRetry={() => failed.forEach((q) => void q.refetch())} busy={failed.some((q) => q.isFetching)} />;
  else if (!summary.data || !account.orders.data || !account.open || !holdings.data) body = <div className="space-y-3 py-5" role="status" aria-label="Loading your account"><Skeleton className="h-[72px] w-full" /><Skeleton className="h-[240px] w-full" /></div>;
  else if (fresh && view === 'overview') body = <NewAccount value={summary.data.netWorth} />;
  else if (view === 'overview') body = <Overview book={book} phone={phone} />;
  else if (view === 'holdings') body = <Holdings book={book} />;
  else if (view === 'positions') body = <Positions book={book} phone={phone} />;
  else if (view === 'orders') body = <Orders book={book} phone={phone} />;
  else if (view === 'history') body = <History />;
  else body = <Performance />;

  const href = (v: View) => (v === 'overview' ? path : `${path}?view=${v}`);
  return (
    <div className="px-5 pb-10 text-[14px] text-text max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Portfolio" context={phone ? undefined : 'Paper money only. Every figure is worked out by the order engine.'} actions={signedIn && !phone && !fresh && <>{report}<Button variant="danger" onClick={() => setResetting(true)}>Reset balance</Button></>} className="max-[760px]:pb-2" />
      {phone
        ? <SegmentedControl label="View" value={view} onChange={(v) => set({ view: v === 'overview' ? null : v, state: null, by: null, page: null }, true)} options={VIEWS.map((v) => (v.value === 'history' ? { ...v, label: 'History' } : v))} />
        : <Tabs label="Portfolio" current={href(view)} items={VIEWS.map((v) => ({ href: href(v.value), label: v.label }))} />}
      {body}
      <Ask asked={asked} onClose={() => setAsked(null)} />
      {managed && <ManagePosition position={account.open?.find((p) => p.id === managed.id) ?? null} tab={managed.tab} orders={account.orders.data} trades={account.trades.data} onClose={() => setManaged(null)} />}
      <Reset open={resetting} positions={account.open?.length ?? 0} holdings={holdings.data?.length ?? 0} orders={account.orders.data?.filter(isWaiting).length ?? 0} onClose={() => setResetting(false)} />
    </div>
  );
}

function Reset({ open, positions, holdings, orders, onClose }: { open: boolean; positions: number; holdings: number; orders: number; onClose: () => void }) {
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
      onConfirm={() => void run(resetWallet).then((ok) => { if (ok) close(); })}
    />
  );
}

/** One file with the figures of the account, what is held and every closed trade, read again at the press. */
function Report() {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  async function make() {
    if (state === 'busy') return;
    setState('busy');
    try {
      const [summary, figures, positions, holdings, trades] = await Promise.all([fetchPortfolio(), fetchPerformanceOverview(), fetchPositions(), fetchHoldings(), fetchTradeHistoryCsv({})]);
      const now = new Date();
      downloadFile(`startova-paper-account-${dayKey(now)}.csv`, `\uFEFF${reportCsv(now, summary, figures, positions, holdings, trades)}`, 'text/csv;charset=utf-8');
      setState('idle');
    } catch {
      setState('failed');
    }
  }
  return (
    <>
      {state === 'failed' && <span role="alert" className="text-[13px] text-down-text">The report could not be made. Try again.</span>}
      <Button variant="outline" disabled={state === 'busy'} onClick={() => void make()}>{state === 'busy' ? 'Making the report…' : 'Download report'}</Button>
    </>
  );
}

const STEPS = [['Choose how orders open', '/settings/trading'], ['Set your own daily limits', '/discipline'], ['Read the first lesson', '/learning'], ['Place a paper order', '/trade']] as const;
const AFTER = [['Your first order', 'The position, its result and the margin it uses'], ['Closing it', 'The trade, its charges and the result'], ['A few days', 'Your value line, against NIFTY 50']] as const;

function NewAccount({ value }: { value: number }) {
  return (
    <div className="grid gap-x-8 gap-y-6 pt-5 min-[1000px]:grid-cols-[minmax(0,1fr)_330px]" data-testid="new-account">
      <div className="flex flex-col gap-6">
        <div>
          <p className="text-[13px] text-muted">Paper value</p>
          <p className="text-[32px] font-bold leading-tight tabular-nums">{inr(value)}</p>
          <p className="py-3">Your paper account is ready. Nothing has been bought yet.</p>
          <div className="flex flex-wrap gap-2"><UiLink href="/trade" className={buttonClasses()}>Open Trade</UiLink><UiLink href="/learning/lessons/risk-basics" className={buttonClasses({ variant: 'outline' })}>Learn position size</UiLink></div>
        </div>
        <Section title="What you will see here"><KeyValue items={AFTER.map(([label, text]) => ({ label, value: <span className="font-normal">{text}</span> }))} /></Section>
      </div>
      <Section title="First steps">
        <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-[13px]">{STEPS.map(([label, href]) => <li key={href}><UiLink href={href} className="text-accent hover:underline">{label}</UiLink></li>)}</ol>
      </Section>
    </div>
  );
}
