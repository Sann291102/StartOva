'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { linesFor, type StatementLineSpec } from '@startova/market-data';
import { Button, EvidenceChip, Section, SegmentedControl, SelectInput } from '@startova/ui';
import { saveCsv } from '@/lib/csv';
import { fetchEarningsIntelligence, fetchResearchValuation } from '@/lib/research/api';
import { accountingValue, asOf, compactMoney, defaultScale, formatRatio, percent, periodLabel, scaledAccountingValue } from '@/lib/research/format';
import type { PeriodType, ReconciliationCheck, CompanyStatistics, ResearchHistory, ResearchRatios, ResearchSnapshot, ResearchStatement, StatementType } from '@/lib/research/types';
import { Headlines } from './CompanyNews';
import { Given, Missing, Part, Rows } from './Part';
import { sourceName } from '@/lib/research/read';
import { inUnit } from './SummaryTab';

const VIEWS = [{ value: 'statements', label: 'Statements' }, { value: 'ratios', label: 'Ratios' }, { value: 'earnings', label: 'Earnings' }, { value: 'valuation', label: 'Valuation' }, { value: 'time', label: 'Over time' }] as const;
type View = (typeof VIEWS)[number]['value'];
const STATEMENTS = [{ value: 'income', label: 'Profit and loss' }, { value: 'balance', label: 'Balance sheet' }, { value: 'cash_flow', label: 'Cash flow' }] as const;

/** Board "Research-Financials". */
export function FinancialsTab({ snapshot, view, period, onView, onPeriod }: { snapshot: ResearchSnapshot; view: string | null; period: PeriodType; onView: (v: string | null) => void; onPeriod: (p: PeriodType) => void }) {
  const open: View = VIEWS.find((v) => v.value === view)?.value ?? 'statements';
  const [type, setType] = useState<StatementType>('income');
  const { symbol } = snapshot;
  const section = { income: snapshot.income, balance: snapshot.balance, cash_flow: snapshot.cashFlow }[type];
  const title = STATEMENTS.find((s) => s.value === type)!.label;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <SegmentedControl label="Part" value={open} onChange={(v) => onView(v === 'statements' ? null : v)} options={VIEWS} />
        {open !== 'valuation' && <SegmentedControl label="Reporting period" value={period} onChange={onPeriod} options={[{ value: 'annual', label: 'Annual' }, { value: 'quarterly', label: 'Quarterly' }]} />}
        {open === 'statements' && <SegmentedControl label="Statement" value={type} onChange={setType} options={STATEMENTS} />}
      </div>
      {open === 'statements' && (
        <>
          <Section title={title}>
            <Given section={section}>{(d) => <Statement data={d} type={type} symbol={symbol} />}</Given>
          </Section>
          <div className="mt-5 grid grid-cols-3 gap-8 max-[1100px]:grid-cols-1">
            <PublishedRatios snapshot={snapshot} />
            <Earnings symbol={symbol} period={period} short />
            <Valuation symbol={symbol} />
          </div>
        </>
      )}
      {open === 'ratios' && <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-8 max-[1100px]:grid-cols-1"><PublishedRatios snapshot={snapshot} /><Section title="Worked out from the statements"><Given section={snapshot.ratios}>{(d) => <Computed data={d} />}</Given></Section></div>}
      {open === 'earnings' && <Earnings symbol={symbol} period={period} />}
      {open === 'valuation' && <div className="max-w-[720px]"><Valuation symbol={symbol} /></div>}
      {open === 'time' && <Section title="Over time"><Given section={snapshot.history}>{(d) => <OverTime data={d} />}</Given></Section>}
    </>
  );
}

const PER_SHARE = new Set(['eps_basic', 'eps_diluted', 'basic_shares_outstanding', 'diluted_shares_outstanding']);

/** The lines the company reported, newest period first. A line no period reports is not shown at all. */
export function Statement({ data, type, symbol }: { data: ResearchStatement; type: StatementType; symbol: string }) {
  const { periods } = data.statement;
  const lines = (linesFor(type) as StatementLineSpec[]).filter((l) => periods.some((p) => p.facts[l.metric]));
  const currency = periods[0]?.currency ?? 'INR';
  const largest = Math.max(0, ...periods.flatMap((p) => Object.values(p.facts).filter((f) => !PER_SHARE.has(f.metric)).map((f) => Math.abs(f.value))));
  const scale = defaultScale(currency, largest);
  if (lines.length === 0) return <p className="text-[13px] text-muted">The source sent this statement without any of its standard lines.</p>;
  let derived = false;
  const rows = lines.map((l) => ({
    key: l.metric,
    cells: [
      <span key="l" className={l.total ? 'font-semibold' : l.indent ? 'pl-4' : undefined}>{l.label}</span>,
      ...periods.map((p) => {
        const f = p.facts[l.metric];
        if (!f) return <Missing key={p.periodEnd} />;
        if (f.basis === 'derived') derived = true;
        return <span key={p.periodEnd} title={f.basis === 'derived' ? 'Worked out by StartOva from other reported lines' : `Reported by ${f.provenance.source}`} className={l.total ? 'font-semibold' : undefined}>{scaledAccountingValue(f.value, f.currency, scale, !PER_SHARE.has(l.metric))}{f.basis === 'derived' && <sup className="text-amber"> *</sup>}</span>;
      }),
    ],
  }));
  return (
    <>
      <Rows caption={`${symbol}, ${type.replace('_', ' ')}`} testId="statement" head={[`${currency}${scale.suffix ? ` ${scale.suffix}` : ''}`, ...periods.map(periodLabel)]} rows={rows} />
      <div className="flex flex-wrap items-center gap-3 pt-2.5 text-[12px] text-muted">
        <span>Losses are in brackets. Per-share figures are whole.{derived && ' * is worked out by StartOva from other reported lines.'}</span>
        <Button variant="outline" className="ml-auto" onClick={() => saveCsv(`startova-${symbol}-${type}`, ['Line', ...periods.map(periodLabel)], lines.map((l) => [l.label, ...periods.map((p) => p.facts[l.metric]?.value)]))}>Export</Button>
      </div>
      {data.reconciliation && <Check check={data.reconciliation} />}
    </>
  );
}

/** Assets against liabilities and equity. A difference is shown, never put right. */
export function Check({ check }: { check: ReconciliationCheck }) {
  const words = check.reason ? `Balance-sheet check could not be performed: ${check.reason}.`
    : check.balanced ? `The balance sheet of ${check.periodEnd} adds up.`
    : check.difference === null ? 'The balance-sheet check is not complete.'
    : `The balance sheet of ${check.periodEnd} does not add up: ${accountingValue(check.difference, check.currency)} ${check.currency}${check.differenceBps === null ? '' : `, ${(check.differenceBps / 100).toFixed(2)}% of assets`}. StartOva shows the figures as the source sent them.`;
  return <p role="status" className={!check.reason && !check.balanced ? 'mt-2.5 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber' : 'pt-2.5 text-[12px] text-muted'}>{words}</p>;
}

function PublishedRatios({ snapshot }: { snapshot: ResearchSnapshot }) {
  return (
    <Section title="Published ratios" meta={snapshot.overview.available ? `Figures of ${sourceName(snapshot.overview.data.statistics.provenance.source)}` : undefined}>
      <Given section={snapshot.overview}>{(d) => <PublishedRows symbol={snapshot.symbol} statistics={d.statistics} />}</Given>
    </Section>
  );
}

export function PublishedRows({ symbol, statistics: s }: { symbol: string; statistics: CompanyStatistics }) {
  if (!s.publishedRatios?.length) return <p className="text-[13px] text-muted">The source publishes no ratios for this company.</p>;
  return (
    <>
      <Rows caption="Published ratios" testId="published-ratios" head={['Ratio', symbol, 'Industry']} rows={s.publishedRatios.map((r) => ({ key: r.key, cells: [r.label, inUnit(r.unit, r.value, s.currency), inUnit(r.unit, r.industryValue, s.currency)] }))} />
      <p className="pt-2 text-[12px] text-muted">Read {asOf(s.provenance.fetchedAt)}.</p>
    </>
  );
}

const PARTS = [['valuation', 'Valuation'], ['profitability', 'Profitability'], ['health', 'Financial health'], ['growth', 'Growth']] as const;
export function Computed({ data }: { data: ResearchRatios }) {
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-[1000px]:grid-cols-1">
      {PARTS.map(([key, title]) => {
        const rows = [
          ...data.ratios.filter((r) => r.group === key).map((r) => ({ key: r.key, cells: [<span key="l" title={r.inputs.map((i) => `${i.label}: ${i.value.toLocaleString('en-IN')}`).join('\n')}>{r.label} <span className="text-[12px] text-muted">{r.formula}</span></span>, formatRatio(r.value, r.unit, data.currency ?? undefined)] })),
          ...data.skipped.filter((r) => r.group === key).map((r) => ({ key: r.key, cells: [r.label, <Missing key="r">{r.reason}</Missing>] })),
        ];
        return rows.length > 0 && <div key={key}><h3 className="pb-1 text-[13px] font-semibold">{title}</h3><Rows caption={title} head={['Ratio', 'Value']} rows={rows} /></div>;
      })}
      {data.basisPeriodEnd && <p className="col-span-full text-[12px] text-muted">From the {data.periodType} statements to {data.basisPeriodEnd}.{data.marketInputs?.price !== undefined && ` The price in them is ${data.marketInputs.price.toFixed(2)}, market value divided by shares, so both are of the same moment.`}</p>}
    </div>
  );
}

function Earnings({ symbol, period, short }: { symbol: string; period: PeriodType; short?: boolean }) {
  const q = useQuery({ queryKey: ['research', 'earnings', symbol, period], queryFn: () => fetchEarningsIntelligence(symbol, period), staleTime: 10 * 60_000, retry: 1 });
  return (
    <Section title="Earnings">
      <Part query={q} what="The earnings">
        {(d) => (
          <div className="flex flex-col gap-3 text-[13px]">
            {d.history.length ? <Rows caption="Earnings by period" head={short ? ['Period', 'EPS', 'Growth'] : ['Period', 'Revenue', 'Revenue growth', 'EPS', 'EPS growth']} rows={d.history.slice(0, short ? 6 : 12).map((h) => {
              const eps = [h.eps?.toFixed(2) ?? <Missing key="e" />, h.epsGrowthPct === undefined ? <Missing key="g" /> : percent(h.epsGrowthPct)];
              return { key: h.periodEnd, cells: [periodLabel(h), ...(short ? [] : [h.revenue !== undefined && h.currency ? compactMoney(h.revenue, h.currency) : <Missing key="r" />, h.revenueGrowthPct === undefined ? <Missing key="rg" /> : percent(h.revenueGrowthPct)]), ...eps] };
            })} /> : <p className="text-muted">No reported periods are there.</p>}
            <div><h3 className="font-semibold">Upcoming</h3>{d.upcoming.length ? d.upcoming.slice(0, 4).map((e, i) => <p key={i}>{e.purpose ?? 'Company event'}, {e.date ?? 'day not published'}</p>) : <p className="text-muted">{d.calendarRead === false ? 'Not known right now.' : 'No meeting about results is announced.'}</p>}</div>
            {!short && <div><h3 className="font-semibold">Recent earnings articles</h3>{d.recentEarningsNews.length ? <Headlines label="Earnings articles" items={d.recentEarningsNews} /> : <p className="text-muted">None right now.</p>}</div>}
            {!short && d.unavailableDetails.length > 0 && <Gaps list={d.unavailableDetails} />}
          </div>
        )}
      </Part>
    </Section>
  );
}

const Gaps = ({ list }: { list: readonly string[] }) => <ul className="list-disc pl-4 text-[12px] text-muted">{list.map((t) => <li key={t}>{t}</li>)}</ul>;

function Valuation({ symbol }: { symbol: string }) {
  const q = useQuery({ queryKey: ['research', 'valuation', symbol, 'annual'], queryFn: () => fetchResearchValuation(symbol, 'annual'), staleTime: 10 * 60_000, retry: 1 });
  return (
    <Section title="Valuation">
      <Part query={q} what="The valuation">
        {(d) => (
          <>
            {d.metrics.length ? <Rows caption="Valuation" head={['Measure', 'Value', 'From']} rows={d.metrics.map((m) => ({ key: m.key, cells: [<span key="l" title={m.detail}>{m.label.replace(/^Vendor /, '')}</span>, formatRatio(m.value, m.unit, d.currency ?? undefined), m.source === 'provider' ? 'The source' : <EvidenceChip key="c" kind="calculated" />] }))} /> : <p className="text-[13px] text-muted">There are no figures to value this company with.</p>}
            <p className="pt-2 text-[12px] text-muted">No fair value and no price target.</p>
          </>
        )}
      </Part>
    </Section>
  );
}

function OverTime({ data }: { data: ResearchHistory }) {
  const [metric, setMetric] = useState('');
  const s = data.series.find((x) => x.metric === metric) ?? data.series[0];
  if (!s) return <p className="text-[13px] text-muted">There are not two periods to compare.</p>;
  const text = (v: number) => (s.unit === 'percent' ? percent(v, 1) : s.unit === 'ratio' ? v.toFixed(2) : compactMoney(v, s.currency ?? 'INR'));
  const widest = Math.max(...s.points.map((p) => Math.abs(p.value)), 1e-9);
  const below = s.points.some((p) => p.value < 0);
  return (
    <div className="flex max-w-[820px] flex-col gap-3">
      <SelectInput aria-label="Figure" value={s.metric} onChange={(e) => setMetric(e.target.value)} className="!w-[260px]">{data.series.map((x) => <option key={x.metric} value={x.metric}>{x.label}</option>)}</SelectInput>
      <ul aria-label={`${s.label} by period`}>
        {s.points.map((p) => (
          <li key={p.periodEnd} className="grid min-h-[34px] grid-cols-[90px_minmax(0,1fr)_110px] items-center gap-3 border-b border-border text-[13px]">
            <span>{periodLabel(p)}</span>
            <span aria-hidden="true" className="relative block h-3">{below && <span className="absolute -inset-y-2 left-1/2 w-px bg-border2" />}<span className={`absolute inset-y-0 ${p.value < 0 ? 'right-1/2 bg-down' : below ? 'left-1/2 bg-fill' : 'left-0 bg-fill'}`} style={{ width: `${(Math.abs(p.value) / widest) * (below ? 48 : 100)}%` }} /></span>
            <b className="text-right font-semibold tabular-nums">{text(p.value)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
