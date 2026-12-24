'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Change, DataTable, Dialog, KeyValue, Section, SegmentedControl, Skeleton, Tag, Unavailable } from '@startova/ui';
import { Money } from '@/components/account/parts';
import { against } from '@/lib/account/overview';
import { signed } from '@/lib/account/position';
import { shortDay } from '@/lib/account/words';
import { inr } from '@/lib/format';
import { useCandles } from '@/lib/hooks/useCandles';
import { fetchDailyPnl, fetchDiary, fetchMonthlyReturns, fetchPerformanceOverview, fetchPortfolioValueSeries, type MonthlyReturnsRange, type PortfolioValueRange } from '@/lib/oms';
import { qk } from '@/lib/query/keys';
import { Bars, Lines } from './charts';
import { Pages } from './Lists';

type Range = Extract<PortfolioValueRange, '1M' | '3M' | '6M' | '1Y' | 'ALL'>;
const RANGES: ReadonlyArray<{ value: Range; label: string }> = [{ value: '1M', label: '1M' }, { value: '3M', label: '3M' }, { value: '6M', label: '6M' }, { value: '1Y', label: '1Y' }, { value: 'ALL', label: 'All' }];
const MONTHS: Record<Range, MonthlyReturnsRange> = { '1M': '3M', '3M': '3M', '6M': '6M', '1Y': '1Y', ALL: '1Y' };
const INDEX = 'NIFTY';
/** A little more than a year, so that the index reaches back to the first day of every range. */
const INDEX_DAYS = 400;
const percent = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;
const month = (key: string) => new Date(`${key.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

const MEANING = [
  ['Net result', 'What the account is worth now, less what it started with. All charges are taken off.'],
  ['Won', 'The share of closed trades that made money.'],
  ['Average win and loss', 'The mean of the trades that made money, and of those that lost. Before charges.'],
  ['Expectancy', 'What one closed trade brought on average, wins and losses together. Before charges.'],
  ['Largest fall', 'How far the account fell from an earlier high, at the worst day end.'],
  ['Longest losing run', 'The most losing trades one after the other.'],
] as const;

/** The account over time against NIFTY 50, the result of each day, what all trades add up to, and the diary (board "Portfolio-Performance"). */
export function Performance() {
  const [range, setRange] = useState<Range>('3M');
  const [explain, setExplain] = useState(false);
  const values = useQuery({ queryKey: qk.performance.valueSeries(range), queryFn: () => fetchPortfolioValueSeries(range) });
  const daily = useQuery({ queryKey: qk.performance.dailyPnl(range), queryFn: () => fetchDailyPnl(range) });
  const total = useQuery({ queryKey: qk.performance.overview(), queryFn: fetchPerformanceOverview });
  const months = useQuery({ queryKey: qk.performance.monthlyReturns(MONTHS[range]), queryFn: () => fetchMonthlyReturns(MONTHS[range]) });
  const nifty = useCandles(INDEX, '1d', INDEX_DAYS);
  const both = useMemo(() => against(values.data ?? [], nifty.candles), [values.data, nifty.candles]);
  const f = total.data;

  const few = <p className="py-6 text-[13px] text-muted">It begins on the second trading day.</p>;
  return (
    <div className="pt-3">
      <SegmentedControl label="How far back" value={range} onChange={setRange} options={RANGES} />
      <div className="grid gap-x-8 gap-y-6 pt-4 min-[1000px]:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Against NIFTY 50" meta="Change since the first day" divider={false}>
            {values.isError && !values.data ? <Unavailable className="py-6" reason="The line cannot be loaded right now." onRetry={() => void values.refetch()} busy={values.isFetching} /> : !values.data ? <Skeleton className="h-[220px] w-full" /> : both.days.length < 2 ? few : (
              <>
                <p className="flex flex-wrap gap-x-4 pb-1.5 text-[12px]">
                  <span className="text-accent">Your paper account</span>
                  {both.index ? <span className="text-muted">NIFTY 50</span> : nifty.status !== 'loading' && <span className="text-muted">{nifty.candles ? 'The history of NIFTY 50 does not reach back to the first day, so it is not drawn.' : 'The history of NIFTY 50 cannot be loaded right now.'}</span>}
                </p>
                <Lines days={both.days} label="Your account against NIFTY 50" zero height={220} say={percent} lines={[...(both.index ? [{ name: 'NIFTY 50', color: 'var(--muted)', values: both.index }] : []), { name: 'Your account', color: 'var(--accent)', values: both.account }]} />
              </>
            )}
          </Section>
          <Section title="Daily result" meta="After charges">
            {daily.isError && !daily.data ? <Unavailable className="py-6" reason="The days cannot be loaded right now." onRetry={() => void daily.refetch()} busy={daily.isFetching} /> : !daily.data ? <Skeleton className="h-[130px] w-full" /> : daily.data.length === 0 ? few : <Bars days={daily.data.map((d) => d.dateKey)} values={daily.data.map((d) => d.change)} label="Daily result" say={(n) => signed(n)} />}
          </Section>
          <Diary />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Lifetime summary" divider={false} actions={<button type="button" onClick={() => setExplain(true)} className="min-h-[24px] rounded-tag text-[12px] text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">What these mean</button>}>
            {total.isError && !f ? <Unavailable reason="The summary cannot be loaded right now." onRetry={() => void total.refetch()} busy={total.isFetching} /> : !f ? <Skeleton className="h-[250px] w-full" /> : (
              <KeyValue items={[
                { label: 'Net result', value: <><Money value={f.overallPnl} />, {percent(f.overallReturnPct)}</> },
                { label: 'Closed trades', value: f.totalTrades },
                { label: 'Won', value: f.totalTrades > 0 ? `${Math.round((f.winCount / f.totalTrades) * 100)}%, ${f.winCount} of ${f.totalTrades}` : 'None yet' },
                { label: 'Average win', value: f.averageWin === null ? 'None yet' : inr(f.averageWin) },
                { label: 'Average loss', value: f.averageLoss === null ? 'None yet' : inr(f.averageLoss) },
                { label: 'Expectancy', value: f.expectancy === null ? 'None yet' : `${signed(f.expectancy)} a trade` },
                { label: 'Largest fall', value: percent(f.largestFallPct) },
                { label: 'Longest losing run', value: f.longestLosingRun },
              ]} />
            )}
          </Section>
          <Section title="Monthly returns">
            {months.isError && !months.data ? <Unavailable reason="The months cannot be loaded right now." onRetry={() => void months.refetch()} busy={months.isFetching} /> : !months.data ? <Skeleton className="h-[120px] w-full" /> : (
              <DataTable caption="Monthly returns" rows={[...months.data].reverse()} rowKey={(m) => m.month} empty={<span className="text-[13px] text-muted">None yet.</span>} columns={[
                { key: 'month', label: 'Month', cell: (m) => month(m.month) },
                { key: 'money', label: 'Result', cell: (m) => <Money value={m.pnl} /> },
                { key: 'return', label: 'Return', cell: (m) => <Change value={m.returnPct} /> },
              ]} />
            )}
          </Section>
        </div>
      </div>
      <Dialog open={explain} title="What these mean" onClose={() => setExplain(false)} actions={<Button variant="outline" onClick={() => setExplain(false)}>Close</Button>}>
        <dl className="flex flex-col gap-2.5 text-[13px]">{MEANING.map(([word, text]) => <div key={word}><dt className="font-semibold">{word}</dt><dd className="text-muted">{text}</dd></div>)}</dl>
      </Dialog>
    </div>
  );
}

const SIZE = 10;
function Diary() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: qk.performance.diary(page, SIZE), queryFn: () => fetchDiary(page, SIZE) });
  const mover = (m: { symbol: string; pnl: number } | null) => (m ? <>{m.symbol} <Money value={m.pnl} /></> : <span className="text-muted">–</span>);
  return (
    <Section title="Day by day">
      {q.isError && !q.data ? <Unavailable reason="The days cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : !q.data ? <Skeleton className="h-[160px] w-full" /> : (
        <>
          <DataTable caption="The account day by day" rows={q.data.rows} rowKey={(d) => d.dateKey} empty={<span className="text-[13px] text-muted">The first day appears after your first trade.</span>} columns={[
            { key: 'day', label: 'Day', cell: (d) => shortDay(d.dateKey, true) },
            { key: 'opening', label: 'Opened at', hideOnPhone: true, cell: (d) => inr(d.openingValue) },
            { key: 'closing', label: 'Closed at', cell: (d) => <>{d.source === 'derived' && <Tag className="mr-1.5" title="The close of this day was not recorded. It is worked out from closed trades; open positions are not in it.">Estimated</Tag>}{inr(d.closingValue)}</> },
            { key: 'return', label: 'Change', cell: (d) => <Change value={d.dailyReturnPct} /> },
            { key: 'realized', label: 'Closed trades', hideOnPhone: true, cell: (d) => <Money value={d.realizedPnl} /> },
            { key: 'trades', label: 'Won, lost', hideOnPhone: true, cell: (d) => (d.tradesCount > 0 ? `${d.winCount}, ${d.lossCount}` : <span className="text-muted">–</span>) },
            { key: 'charges', label: 'Charges', hideOnPhone: true, cell: (d) => inr(d.charges) },
            { key: 'best', label: 'Best', hideOnPhone: true, cell: (d) => mover(d.bestPerformer && d.bestPerformer.pnl > 0 ? d.bestPerformer : null) },
            { key: 'worst', label: 'Worst', hideOnPhone: true, cell: (d) => mover(d.worstPerformer && d.worstPerformer.pnl < 0 ? d.worstPerformer : null) },
          ]} />
          <Pages page={page} size={SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}
    </Section>
  );
}
