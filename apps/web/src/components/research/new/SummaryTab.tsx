'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Change, EvidenceChip, KeyValue, Locked, Section, Skeleton, UiLink, Unavailable } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { api } from '@/lib/api';
import { fmt } from '@/lib/format';
import { addDays, exchangeDay } from '@/lib/markets/days';
import { useInstrumentMeta } from '@/lib/hooks/useInstrumentMeta';
import { usePhone } from '@/lib/hooks/usePhone';
import { known, valueCr } from '@/lib/markets/stocks';
import { fetchResearchAnalysis } from '@/lib/research/api';
import { asOf, asOfDate, compactMoney, multiple, percent } from '@/lib/research/format';
import { strikeLabel, useOptionsPositioning } from '@/lib/research/options';
import { ratioOf, readRatios, sourceName } from '@/lib/research/read';
import type { PublishedRatio, ResearchSnapshot } from '@/lib/research/types';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { CompanyNews } from './CompanyNews';
import { Missing } from './Part';
import { PriceChart } from './PriceChart';
import { useKeepResearch } from './useKept';

/** One figure in the unit of its ratio. The figure is always named, so a missing one can never become another. */
export const inUnit = (unit: PublishedRatio['unit'], value: number | undefined, currency = 'INR') =>
  value === undefined ? null : unit === 'percent' ? percent(value) : unit === 'currency' ? compactMoney(value, currency) : multiple(value);

/** Board "Research-Summary". */
export function SummaryTab({ snapshot, quote }: { snapshot: ResearchSnapshot; quote?: DhanLiveQuote }) {
  const { symbol } = snapshot;
  const phone = usePhone();
  const overview = snapshot.overview.available ? snapshot.overview.data : null;
  const stats = overview?.statistics;
  const options = useOptionsPositioning(symbol);
  const positions = options.data?.available ? options.data.data.latest : null;
  const lot = useInstrumentMeta(symbol).meta?.lotSize;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const until = addDays(today, 45);
  const events = useQuery({ queryKey: ['nse', 'events', today, until], queryFn: () => api(`/nse/events?from=${today}&to=${until}`) as Promise<{ events: Array<{ symbol: string | null; purpose: string | null; date: string | null }> | null }>, staleTime: 5 * 60_000, retry: false });
  const next = events.data?.events?.filter((e) => e.symbol === symbol).sort((a, b) => (exchangeDay(a.date) ?? '9').localeCompare(exchangeDay(b.date) ?? '9'))[0];
  const currency = stats?.currency ?? 'INR';
  const money = (n: number | undefined) => (n === undefined ? null : compactMoney(n, currency));
  const ratio = (label: string, ...keys: string[]) => { const r = ratioOf(stats, ...keys); return { label: r?.label ?? label, value: r ? inUnit(r.unit, r.value, currency) : null }; };
  const value = quote ? valueCr(quote) : null;
  const facts: Array<{ label: string; value: React.ReactNode }> = [
    { label: 'Market cap', value: money(stats?.marketCap) },
    ratio('Price to earnings', 'pe'),
    ratio('P/E to sector P/E', 'pe_to_sector_pe'),
    ratio('Price to book', 'pb'),
    ratio('EPS', 'eps'),
    ratio('Book value', 'book_value_per_share'),
    ratio('Return on equity', 'roe'),
    ratio('Return on capital', 'roce'),
    ratio('Debt to equity', 'debt_to_equity'),
    { label: 'Dividend yield', value: stats?.dividendYield === undefined ? null : percent(stats.dividendYield) },
    { label: '52-week high', value: known(stats?.fiftyTwoWeekHigh) ? fmt(stats.fiftyTwoWeekHigh) : null },
    { label: '52-week low', value: known(stats?.fiftyTwoWeekLow) ? fmt(stats.fiftyTwoWeekLow) : null },
    { label: 'Day range', value: known(quote?.low) && known(quote?.high) ? `${fmt(quote.low)} to ${fmt(quote.high)}` : null },
    { label: 'Traded value', value: value === null ? null : `₹${fmt(value)} Cr` },
    { label: 'Put/call ratio', value: positions?.pcrOi == null ? null : positions.pcrOi.toFixed(2) },
    { label: 'Max pain', value: positions?.maxPain == null ? null : strikeLabel(positions.maxPain) },
    { label: 'Lot size', value: lot ?? null },
    { label: 'Industry', value: overview?.profile.industry ?? null },
    { label: 'ISIN', value: overview?.profile.isin ?? null },
  ];
  const read = readRatios(stats?.publishedRatios, stats ? sourceName(stats.provenance.source) : 'the source');
  return (
    <>
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 max-[1000px]:grid-cols-1">
        <PriceChart symbol={symbol} />
        <div className="max-[1000px]:order-last">
          <CompanyNews symbol={symbol} lines={phone ? 3 : 5} />
          <Section title="Next event" className="mt-5">
            {events.isPending ? <Skeleton className="h-6 w-2/3" /> : <p className="text-[14px]">{next ? `${next.purpose ?? 'Company event'}, ${next.date ?? 'day not published'}` : events.data?.events ? 'No meeting announced for the next 45 days.' : 'Not known right now.'}</p>}
            <UiLink href="/calendar" className="mt-2 inline-block text-[12px] text-accent hover:underline">Open calendar</UiLink>
          </Section>
        </div>
      </div>
      <Section title="Key facts" meta={stats ? `From ${sourceName(stats.provenance.source)}, read ${asOf(stats.provenance.fetchedAt)}` : undefined} className="mt-5">
        {!snapshot.overview.available && <p role="status" className="pb-2 text-[13px] text-muted">{snapshot.overview.reason}</p>}
        <KeyValue columnWidth={198} items={facts.map((f) => ({ label: f.label, value: f.value ?? <Missing /> }))} />
      </Section>
      <div className="mt-5 grid grid-cols-2 gap-8 max-[1000px]:grid-cols-1">
        <Section title="Fundamentals read">
          <div className="flex flex-col gap-2 text-[14px]">
            {read.map((line) => <p key={line}>{line}</p>)}
            {read.length === 0 && <p>There are no ratios with an industry figure to compare.</p>}
            {!snapshot.income.available && <p>Statements are not available, so growth and cash flow were not read.</p>}
            <p className="text-[12px] text-muted">Built only from the numbers on this page. Above or below is not good or bad.</p>
          </div>
        </Section>
        <AiSummary symbol={symbol} />
      </div>
      {quote && known(quote.changePct) && <p className="sr-only">Change today <Change value={quote.changePct} /></p>}
    </>
  );
}

/** Written only when the person asks, with every figure the model was given. */
function AiSummary({ symbol }: { symbol: string }) {
  const [asked, setAsked] = useState(0);
  const ask = useWorkspaceStore((s) => s.askAssistant);
  const { keep, status } = useKeepResearch();
  const q = useQuery({ queryKey: ['research', 'analysis', symbol, asked], queryFn: () => fetchResearchAnalysis(symbol, 'annual'), enabled: asked > 0, retry: false, staleTime: Infinity, refetchOnWindowFocus: false });
  const tara = <Button variant="outline" onClick={() => ask(`What do the key figures of ${symbol} mean?`)}>Ask Tara about this</Button>;
  const again = (words: string) => <div className="flex flex-wrap gap-2"><Button disabled={q.isFetching} onClick={() => setAsked(asked + 1)}>{q.isFetching ? 'Writing…' : words}</Button>{tara}</div>;
  const answer = q.data;
  return (
    <Section title="AI research" meta="A summary, not a rating">
      <div className="flex flex-col gap-3 text-[14px]" aria-live="polite">
        {answer?.available ? (
          <>
            <p className="flex flex-wrap items-center gap-2 text-[12px] text-muted"><EvidenceChip kind="ai" />Written by {answer.data.provider} / {answer.data.model} · {asOf(answer.data.generatedAt)}</p>
            {answer.data.sections.map((s) => <div key={s.heading}><h3 className="text-[13px] font-semibold">{s.heading}</h3><p className="leading-6">{s.body}</p></div>)}
            <details className="text-[13px]"><summary className="cursor-pointer text-accent">Every figure it used, {answer.data.evidence.length}</summary>
              <ul className="mt-2 flex flex-col gap-1 text-muted">{answer.data.evidence.map((e, i) => <li key={i}><b className="text-text">{e.label}</b> {e.detail}{e.sourceTimestamp && `, ${asOfDate(e.sourceTimestamp)}`}</li>)}</ul>
            </details>
            <p className="text-[12px] text-muted">{answer.data.disclaimer}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={() => void keep({ symbol, kind: 'ai-summary', title: `Summary, ${asOfDate(answer.data.generatedAt)}`, body: answer.data.sections.map((s) => `${s.heading}\n${s.body}`).join('\n\n') })}>Save summary</Button>
              {tara}
              <span role="status" className="text-[12px] text-muted">{status}</span>
            </div>
          </>
        ) : answer?.entitlementRequired ? (
          <Locked reason={answer.reason} href="/intelligence/plans" />
        ) : (
          <>
            <p>A plain summary of the figures above, with the list of every figure it used. It gives no score, rating, price target or recommendation.</p>
            {answer && <p role="status" className="text-muted">{answer.reason}</p>}
            {q.isError && <Unavailable reason="The summary could not be written." detail={q.error.message} />}
            {again(answer || q.isError ? 'Try again' : 'Generate summary')}
          </>
        )}
      </div>
    </Section>
  );
}
