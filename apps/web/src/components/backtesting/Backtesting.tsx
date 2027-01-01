'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Change, DataTable, Dialog, PageHeader, Section, Skeleton, Tag, UiLink, Unavailable, type DataColumn } from '@startova/ui';
import { Money } from '@/components/account/parts';
import { Lines } from '@/components/portfolio/new/charts';
import { backtests, exitInWords, generatedByInWords, going, num, refusalInWords, thin, type AnalysisFinding, type BacktestAnalysis, type Comparison, type Run, type RunRow, type RunTrade } from '@/lib/backtests';
import { fmt, inr } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePhone } from '@/lib/hooks/usePhone';
import { useSessionStore } from '@/lib/store/sessionStore';
import { RuleForm } from './RuleForm';

const key = (...rest: unknown[]) => ['backtests', ...rest];
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'Asia/Kolkata' });
const size = (t: string) => (t === '1d' ? 'daily candles' : `${t.replace('m', '-minute')} candles`);
const called = (r: RunRow) => `${r.strategyName}, ${r.symbol}`;
const STATE = { QUEUED: 'Waiting', RUNNING: 'Running', COMPLETED: 'Finished', FAILED: 'Did not run', CANCELLED: 'Stopped' } as const;

/** Board "Backtesting": the rule on the right, its result on the left. Every figure is simulated on stored candles. */
export function Backtesting() {
  const [params, set] = useAddress();
  const client = useQueryClient();
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const choices = useQuery({ queryKey: key('choices'), queryFn: backtests.choices, enabled: signedIn, staleTime: 5 * 60_000 });
  const allowance = useQuery({ queryKey: key('allowance'), queryFn: backtests.allowance, enabled: signedIn });
  const list = useQuery({ queryKey: key('list'), queryFn: backtests.list, enabled: signedIn, refetchInterval: (q) => (q.state.data?.rows.some((r) => going(r.status)) ? 2_000 : false) });
  const id = params.get('run') ?? list.data?.rows[0]?.id ?? null;
  const run = useQuery({ queryKey: key('run', id), queryFn: () => backtests.get(id!), enabled: signedIn && !!id, refetchInterval: (q) => (q.state.data && going(q.state.data.status) ? 1_500 : false) });
  const again = () => void client.invalidateQueries({ queryKey: key() });
  const start = useMutation({ mutationFn: backtests.create, onSuccess: (r) => { set({ run: r.id }, true); again(); } });

  return (
    <div className="px-5 pb-10 text-[14px] text-text max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Backtesting" context="Test a rule on past candles." actions={<Tag tone="amber" title="No money and no order. The past is replayed candle by candle.">Simulated</Tag>} />
      <div className="grid gap-8 min-[1100px]:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex min-w-0 flex-col gap-6 max-[1099px]:order-2">
          {!signedIn || list.isPending ? <Skeleton className="h-[420px] w-full" /> : list.isError ? <Unavailable reason="Your tests cannot be loaded right now." onRetry={() => void list.refetch()} busy={list.isFetching} />
            : !id ? <p className="py-8 text-muted">No test yet. Choose a rule and a stock, and press Run the test.</p>
              : run.isError ? <Unavailable reason="This test cannot be loaded." detail="It may belong to another account, or it is gone." onRetry={() => void run.refetch()} busy={run.isFetching} />
                : !run.data ? <Skeleton className="h-[420px] w-full" /> : <Result key={run.data.id} run={run.data} onChange={again} />}
          {!!list.data?.rows.length && <Earlier rows={list.data.rows} total={list.data.total} current={id} onOpen={(r) => set({ run: r }, true)} />}
        </div>
        <aside aria-label="The rule" className="max-[1099px]:order-1">
          {choices.isError ? <Unavailable reason="The rules cannot be read right now." onRetry={() => void choices.refetch()} busy={choices.isFetching} />
            : !choices.data ? <Skeleton className="h-[460px] w-full" /> : <RuleForm choices={choices.data} allowance={allowance.data ?? null} busy={start.isPending} error={start.error?.message ?? null} onRun={(body) => start.mutate(body)} />}
        </aside>
      </div>
    </div>
  );
}

const Figure = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="rounded-card border border-border bg-card px-3.5 py-2.5"><dt className="text-[12px] text-muted">{label}</dt><dd className="pt-0.5 text-[19px] font-bold tabular-nums">{children}</dd></div>;

function Result({ run, onChange }: { run: Run; onChange: () => void }) {
  const phone = usePhone();
  const done = run.status === 'COMPLETED';
  const equity = useQuery({ queryKey: key('equity', run.id), queryFn: () => backtests.equity(run.id), enabled: done, staleTime: Infinity });
  const trades = useQuery({ queryKey: key('trades', run.id), queryFn: () => backtests.trades(run.id), enabled: done, staleTime: Infinity });
  const analysis = useQuery({ queryKey: key('analysis', run.id), queryFn: () => backtests.analysis(run.id), enabled: done, staleTime: Infinity });
  const stop = useMutation({ mutationFn: () => backtests.cancel(run.id), onSettled: onChange });
  const m = run.metrics;
  const n = run.totalTrades ?? 0;
  const values = (equity.data?.rows ?? []).map((p) => Number(p.portfolioValue));
  const shown = thin(values, 400);
  const free = run.configuration.feeRate === 0 && run.configuration.slippageRate === 0;
  const about = `${called(run)}, ${size(run.timeframe)}, ${day(run.firstBarAt ?? run.startAt)} to ${day(run.lastBarAt ?? run.endAt)}`;
  const title = <span data-testid="backtest-about" className="text-[13px] font-normal text-muted">{about}</span>;

  if (!done) {
    return (
      <Section title="Result" meta={title} divider={false}>
        {going(run.status)
          ? <div role="status" className="flex flex-wrap items-center gap-3 py-8"><Skeleton className="h-2 w-40" /><span>{run.status === 'QUEUED' ? 'Waiting for its turn.' : 'The past is being replayed, candle by candle.'}</span><Button variant="outline" disabled={stop.isPending} onClick={() => stop.mutate()}>Stop the test</Button></div>
          : <Unavailable className="py-8" reason={run.status === 'CANCELLED' ? 'You stopped this test.' : 'This test did not run.'} detail={run.status === 'FAILED' ? run.failureReason : undefined} />}
      </Section>
    );
  }
  const columns: DataColumn<RunTrade>[] = [
    { key: 'in', label: 'Entered', sortBy: (t) => t.entryTime, cell: (t) => day(t.entryTime) },
    { key: 'out', label: 'Left', align: 'left', sortBy: (t) => t.exitTime, cell: (t) => day(t.exitTime) },
    { key: 'side', label: 'Side', align: 'left', hideOnPhone: true, cell: (t) => (t.side === 'BUY' ? 'Bought first' : 'Sold first') },
    { key: 'at', label: 'From, to', hideOnPhone: true, cell: (t) => `${fmt(Number(t.entryPrice))}, ${fmt(Number(t.exitPrice))}` },
    { key: 'qty', label: 'Quantity', hideOnPhone: true, sortBy: (t) => t.entryQuantity, cell: (t) => t.entryQuantity.toLocaleString('en-IN') },
    { key: 'held', label: 'Held', sortBy: (t) => t.barsHeld, cell: (t) => (run.timeframe === '1d' ? `${t.barsHeld} ${t.barsHeld === 1 ? 'session' : 'sessions'}` : `${Math.round(t.holdingSeconds / 60)} min`) },
    { key: 'why', label: 'Why it ended', align: 'left', hideOnPhone: true, cell: (t) => <span className="text-muted">{exitInWords(t.exitReason)}</span> },
    { key: 'result', label: 'Result', sortBy: (t) => Number(t.netPnl), cell: (t) => <Money value={Number(t.netPnl)} /> },
  ];
  const refused = Object.entries(m?.refusalReasons ?? {});
  return (
    <>
      <Section title="Result" meta={title} divider={false}>
        <dl className="grid grid-cols-6 gap-2.5 max-[1300px]:grid-cols-3 max-[760px]:grid-cols-2" data-testid="backtest-figures">
          <Figure label="Trades">{n}</Figure>
          <Figure label="Won">{m && n > 0 ? `${m.winningTrades} of ${n}` : '–'}</Figure>
          <Figure label="Average win">{m?.averageWin == null ? '–' : inr(m.averageWin)}</Figure>
          <Figure label="Average loss">{m?.averageLoss == null ? '–' : inr(m.averageLoss)}</Figure>
          <Figure label="Largest fall">{n > 0 && num(run.maxDrawdownPct) !== null ? `−${fmt(num(run.maxDrawdownPct)!)}%` : '–'}</Figure>
          <Figure label={free ? 'Before costs' : 'After costs'}><Change value={num(run.totalReturnPct)} /></Figure>
        </dl>
        <p className="pt-2 text-[12px] text-muted">Simulated with paper money of {inr(num(run.initialCapital) ?? 0)}. {free ? 'Without charges, so a real result would be lower.' : m ? `Charges ${inr(m.totalFees)} and slippage ${inr(m.totalSlippage)} are taken off.` : ''} {n > 0 && n < 20 && `${n} ${n === 1 ? 'trade is' : 'trades are'} too few to say how the rule does.`}</p>
      </Section>
      {n === 0 ? (
        <p role="status">The rule never came together in these {run.barCount.toLocaleString('en-IN')} candles, so there was no trade. {refused.length === 0 && 'That is a result too.'}</p>
      ) : (
        <Section title="Paper money over time">
          {equity.isError ? <Unavailable reason="The line cannot be loaded right now." onRetry={() => void equity.refetch()} busy={equity.isFetching} /> : !equity.data ? <Skeleton className="h-[200px] w-full" />
            : <Lines days={shown.map((i) => equity.data.rows[i]!.at.slice(0, 10))} lines={[{ name: 'Paper money', color: 'var(--accent)', values: shown.map((i) => values[i]!) }]} label="Paper money over time" say={(v) => inr(v)} height={phone ? 140 : 210} />}
        </Section>
      )}
      {n > 0 && (
        <Section title="Trades" meta={trades.data && trades.data.total > trades.data.rows.length ? `the first ${trades.data.rows.length} of ${trades.data.total}` : undefined}>
          {trades.isError ? <Unavailable reason="The trades cannot be loaded right now." onRetry={() => void trades.refetch()} busy={trades.isFetching} /> : !trades.data ? <Skeleton className="h-[160px] w-full" /> : <DataTable caption="Simulated trades" columns={columns} rows={trades.data.rows} rowKey={(t) => t.id} maxHeight={420} />}
        </Section>
      )}
      {refused.length > 0 && <Section title="Signals without a trade"><ul className="text-[13px]">{refused.map(([why, times]) => <li key={why} className="flex justify-between gap-4 border-b border-border py-1.5"><span>{refusalInWords(why)}</span><span className="tabular-nums text-muted">{times}</span></li>)}</ul></Section>}
      <Analysis analysis={analysis} />
    </>
  );
}

function Analysis({ analysis }: { analysis: { data?: BacktestAnalysis; isError: boolean; isFetching: boolean; refetch: () => unknown } }) {
  if (analysis.isError) return <Unavailable reason="The reading of this test cannot be loaded right now." onRetry={() => void analysis.refetch()} busy={analysis.isFetching} />;
  if (!analysis.data) return <Skeleton className="h-[160px] w-full" />;
  const { output, generatedBy } = analysis.data;
  const block = (title: string, rows: AnalysisFinding[]) => rows.length > 0 && (
    <Section title={title}>
      <ul className="text-[13px]">{rows.map((f) => <li key={f.statement} className="border-b border-border py-1.5">{f.statement}</li>)}</ul>
    </Section>
  );
  return (
    <div data-testid="backtest-analysis">
      <Section title="Reading of this test" meta={<span data-testid="backtest-generated-by">{generatedByInWords(generatedBy)}</span>}>
        {output.caveats.length > 0 && <ul className="text-[13px] text-muted">{output.caveats.map((c) => <li key={c} className="py-1">{c}</li>)}</ul>}
      </Section>
      {block('What held up', output.strengths)}
      {block('What did not', output.weaknesses)}
      {block('How trades ended', output.failurePatterns)}
    </div>
  );
}

function Earlier({ rows, total, current, onOpen }: { rows: RunRow[]; total: number; current: string | null; onOpen: (id: string) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const compare = useMutation({ mutationFn: () => backtests.compare(picked) });
  const pick = (r: string) => setPicked((p) => (p.includes(r) ? p.filter((x) => x !== r) : p.length < 6 ? [...p, r] : p));
  const columns: DataColumn<RunRow>[] = [
    { key: 'name', label: 'Test', cell: (r) => <button type="button" aria-current={r.id === current || undefined} onClick={() => onOpen(r.id)} className="text-left font-semibold hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent aria-[current]:text-accent">{called(r)}</button> },
    { key: 'days', label: 'Days', align: 'left', hideOnPhone: true, cell: (r) => `${day(r.startAt)} to ${day(r.endAt)}, ${size(r.timeframe)}` },
    { key: 'trades', label: 'Trades', hideOnPhone: true, cell: (r) => (r.status === 'COMPLETED' ? r.totalTrades : '–') },
    { key: 'fall', label: 'Largest fall', hideOnPhone: true, cell: (r) => (r.totalTrades ? `−${fmt(num(r.maxDrawdownPct) ?? 0)}%` : '–') },
    { key: 'result', label: 'Result', cell: (r) => (r.status === 'COMPLETED' ? <Change value={num(r.totalReturnPct)} /> : STATE[r.status]) },
    { key: 'pick', label: <span className="sr-only">Compare</span>, cell: (r) => r.status === 'COMPLETED' && <input type="checkbox" aria-label={`Compare ${called(r)} of ${day(r.createdAt)}`} checked={picked.includes(r.id)} onChange={() => pick(r.id)} className="h-4 w-4 accent-[var(--fill)]" /> },
  ];
  return (
    <Section title="Your tests" meta={total > rows.length ? `the newest ${rows.length} of ${total}` : undefined} actions={<Button variant="outline" size="sm" disabled={picked.length < 2 || compare.isPending} onClick={() => compare.mutate()}>Compare {picked.length > 1 ? picked.length : ''}</Button>}>
      <DataTable caption="Your tests" columns={columns} rows={rows} rowKey={(r) => r.id} maxHeight={360} />
      {compare.isError && <p role="alert" className="pt-2 text-[13px] text-down-text">{compare.error.message}</p>}
      {compare.data && <Side data={compare.data} onClose={() => compare.reset()} />}
    </Section>
  );
}

const UNLIKE: Record<string, string> = { initialCapital: 'the money', timeframe: 'the candle size', period: 'the days', symbol: 'the stock', engineVersion: 'the version of the test', dataVersion: 'the stored candles' };
function Side({ data, onClose }: { data: Comparison; onClose: () => void }) {
  const unlike = data.incompatibilities.map((k) => UNLIKE[k] ?? k);
  const rows: Array<[string, (r: Comparison['rows'][number]) => React.ReactNode]> = [
    ['Stock', (r) => r.symbol], ['Days', (r) => `${day(r.startAt)} to ${day(r.endAt)}`], ['Trades', (r) => r.totalTrades ?? 0], ['Won', (r) => (r.metrics && r.totalTrades ? `${r.metrics.winningTrades} of ${r.totalTrades}` : '–')],
    ['Largest fall', (r) => (r.totalTrades ? `−${fmt(num(r.maxDrawdownPct) ?? 0)}%` : '–')], ['Charges and slippage', (r) => (r.metrics ? inr(r.metrics.totalFees + r.metrics.totalSlippage) : '–')], ['Result', (r) => <Change value={num(r.totalReturnPct)} />],
  ];
  return (
    <Dialog open title={`${data.rows.length} tests side by side`} onClose={onClose} className="!w-[min(calc(100vw-24px),820px)]" actions={<Button variant="outline" onClick={onClose}>Close</Button>}>
      {unlike.length > 0 && <p className="text-[13px] text-amber">These tests differ in {unlike.join(', ').replace(/, ([^,]*)$/, ' and $1')}, so their results do not compare one to one.</p>}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tests side by side">
        <table className="w-full text-[13px] tabular-nums">
          <thead><tr><th scope="col" className="sr-only">Figure</th>{data.rows.map((r) => <th key={r.id} scope="col" className="border-b border-border2 px-2 py-1.5 text-right font-semibold">{r.strategyName}</th>)}</tr></thead>
          <tbody>{rows.map(([label, of]) => <tr key={label}><th scope="row" className="border-b border-border py-1.5 pr-2 text-left font-normal text-muted">{label}</th>{data.rows.map((r) => <td key={r.id} className="border-b border-border px-2 py-1.5 text-right">{of(r)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <p className="text-[12px] text-muted">Past results do not say what happens next. <UiLink href="/learning/strategies" className="text-accent hover:underline">Read the strategies</UiLink>.</p>
    </Dialog>
  );
}
