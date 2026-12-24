'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, KeyValue, Section, SegmentedControl, Skeleton, UiLink, Unavailable } from '@startova/ui';
import { Money, RowAction, chartHref } from '@/components/account/parts';
import { PositionsTable } from '@/components/account/tables';
import { bestAndWorst, sharesOf } from '@/lib/account/overview';
import { fmt, inr } from '@/lib/format';
import { fetchPortfolioValueSeries, type PortfolioValueRange } from '@/lib/oms';
import { qk } from '@/lib/query/keys';
import { useSectors } from '@/lib/query/useSectors';
import { Lines } from './charts';
import type { Book } from './Portfolio';

const RANGES: ReadonlyArray<{ value: PortfolioValueRange; label: string }> = [{ value: '1W', label: '1W' }, { value: '1M', label: '1M' }, { value: '3M', label: '3M' }, { value: '1Y', label: '1Y' }, { value: 'ALL', label: 'All' }];
/** Parts of the bar. None of them means up or down. */
const COLOURS = ['var(--fill)', 'var(--brand-to)', 'var(--amber)', 'var(--muted)', 'var(--brand-purple-light)', 'var(--border2)'];

function ValueLine({ phone }: { phone: boolean }) {
  const [range, setRange] = useState<PortfolioValueRange>('3M');
  const q = useQuery({ queryKey: qk.performance.valueSeries(range), queryFn: () => fetchPortfolioValueSeries(range) });
  const points = q.data;
  return (
    <Section title="Paper value" divider={false} actions={<SegmentedControl label="How far back" value={range} onChange={setRange} options={RANGES} />}>
      {q.isError && !points ? <Unavailable className="py-8" reason="The line cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : !points ? <Skeleton className="h-[200px] w-full" /> : points.length < 2 ? <p className="py-8 text-[13px] text-muted">The line begins on the second trading day.</p> : (
        <Lines days={points.map((p) => p.dateKey)} lines={[{ name: 'Paper value', color: 'var(--accent)', values: points.map((p) => p.value) }]} label="Paper value" say={(n) => inr(n)} height={phone ? 130 : 200} />
      )}
    </Section>
  );
}

/** The figures, the value line, what is open, where the money is and starting over (boards "Portfolio-Overview" and "Phone-Portfolio"). */
export function Overview({ book, phone }: { book: Book; phone: boolean }) {
  const s = book.summary!;
  const open = book.account.open!;
  const holdings = book.holdings!;
  const { sectorOf } = useSectors();
  const shares = sharesOf(open, holdings, sectorOf);
  const moves = bestAndWorst(open, holdings);

  if (phone) {
    return (
      <div className="flex flex-col gap-4 pt-3">
        <div><span className="text-[13px] text-muted">Paper value</span><p className="text-[28px] font-bold leading-tight tabular-nums">{inr(s.netWorth)}</p><Money value={s.dailyPnl} /> today</div>
        <ValueLine phone />
        <KeyValue items={[
          { label: 'Available', value: inr(s.availableBalance) }, { label: 'Invested', value: inr(s.investedAmount) }, { label: 'Margin used', value: inr(s.marginUsed) },
          { label: 'Overall', value: <Money value={s.overallPnl} /> }, { label: 'Charges paid', value: inr(s.lifetimeCharges) }, { label: 'Charges today', value: inr(s.todaysCharges) },
        ]} />
        <section aria-label="Open positions">
          <h2 className="pb-1 text-[14px] font-semibold">Positions, {open.length}</h2>
          {open.length === 0 && <p className="text-[13px] text-muted">None open now.</p>}
          <ul>
            {open.map((p) => (
              <li key={p.id} className="border-b border-border">
                <button type="button" aria-label={`Manage ${p.displayName}`} onClick={() => book.manage(p)} className="flex min-h-[56px] w-full items-center justify-between gap-3 text-left text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
                  <span className="min-w-0"><b className="block truncate text-[14px] font-semibold">{p.displayName}</b><span className="text-[12px] text-muted">{p.quantity > 0 ? 'Long' : 'Short'} {Math.abs(p.quantity)}, by {p.agent ? 'an agent' : 'you'}</span></span>
                  <span className="shrink-0 text-right"><Money value={p.unrealizedPnl} /><span className="block text-[12px] text-muted">{fmt(p.currentPrice)}{p.priceStatus === 'stale' && ', old'}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        {shares.length > 0 && <Where shares={shares} />}
        <div className="flex flex-wrap items-center gap-2">{book.report}<Button variant="danger" onClick={book.reset}>Reset balance</Button></div>
      </div>
    );
  }

  const figures = [
    ['Paper value', inr(s.netWorth)], ['Available', inr(s.availableBalance)], ['Invested', inr(s.investedAmount)], ['Today', <Money key="t" value={s.dailyPnl} />, 'After charges'],
    ['Overall', <Money key="o" value={s.overallPnl} />, 'After charges'], ['Margin used', inr(s.marginUsed)], ['Charges paid', inr(s.lifetimeCharges)], ['Charges today', inr(s.todaysCharges)],
  ] as const;
  return (
    <div>
      <dl aria-label="Your paper account" className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-x-4 gap-y-4 border-b border-border py-3.5">
        {figures.map(([label, value, note]) => <div key={label} title={note}><dt className="text-[12px] text-muted">{label}</dt><dd className="text-[20px] font-bold leading-7 tabular-nums">{value}</dd></div>)}
      </dl>
      <div className="grid gap-x-8 gap-y-6 pt-4 min-[1000px]:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex min-w-0 flex-col gap-5">
          <ValueLine phone={false} />
          <Section title="Positions open now" actions={<UiLink href="/portfolio?view=positions" className="text-[12px] text-accent hover:underline">All positions</UiLink>}>
            <PositionsTable rows={open.slice(0, 6)} action={(p) => <RowAction name={`Manage ${p.displayName}`} onClick={() => book.manage(p)}>Manage</RowAction>} />
          </Section>
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Where shares={shares} />
          <Section title="Best and worst today">
            {moves.length === 0 ? <p className="text-[13px] text-muted">Nothing with a live price is held.</p> : (
              <ul>{moves.map((m) => <li key={m.key} className="flex min-h-[30px] items-center gap-3 border-b border-border text-[13px]"><UiLink href={chartHref(m.symbol)} className="min-w-0 flex-1 truncate font-semibold hover:underline">{m.name}</UiLink><span className="tabular-nums">{fmt(m.price)}</span><span className="min-w-[72px] text-right"><Money value={m.today} /></span></li>)}</ul>
            )}
          </Section>
          <Section title="Start over">
            <p className="pb-2.5 text-[13px]">Returns the balance to ₹10,00,000. Positions close and waiting orders are cancelled. Your history is kept.</p>
            <Button variant="danger" className="w-full" onClick={book.reset}>Reset balance</Button>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Where({ shares }: { shares: ReturnType<typeof sharesOf> }) {
  const pct = (n: number) => (n < 1 ? 'under 1%' : n > 99 && n < 100 ? 'over 99%' : `${Math.round(n)}%`);
  return (
    <Section title="Where the money is" divider={false}>
      {shares.length === 0 ? <p className="text-[13px] text-muted">Nothing is held now. All of it is cash.</p> : (
        <>
          <div aria-hidden="true" className="flex h-[22px] gap-0.5">{shares.map((s, i) => <span key={s.name} style={{ width: `${s.pct}%`, background: COLOURS[i] }} className="min-w-[3px]" />)}</div>
          <table className="mt-2 w-full text-[13px]">
            <caption className="sr-only">What is held now by sector</caption>
            <thead className="text-[12px] text-muted"><tr className="border-b border-border2"><th scope="col" className="py-1.5 text-left font-medium">Sector</th><th scope="col" className="text-right font-medium">Value</th><th scope="col" className="text-right font-medium">Share</th></tr></thead>
            <tbody>{shares.map((s, i) => <tr key={s.name} className="h-row border-b border-border tabular-nums"><th scope="row" className="text-left font-normal"><span aria-hidden="true" className="mr-2 inline-block h-3 w-3 align-[-1px]" style={{ background: COLOURS[i] }} />{s.name}</th><td className="text-right">{inr(s.value)}</td><td className="text-right">{pct(s.pct)}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </Section>
  );
}
