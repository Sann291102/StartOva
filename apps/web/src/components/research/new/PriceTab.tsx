'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Change, KeyValue, Locked, Section, SegmentedControl, Skeleton, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { fetchDhanCandles, type DhanCandle } from '@/lib/dhanLiveFeed';
import { fmt } from '@/lib/format';
import { useEvidence, useIntelligenceAccess, type EvidenceSide } from '@/lib/intelligence/api';
import { sourceName } from '@/lib/research/read';
import { useTechnicals, type EvidenceItem } from '@/lib/research/technicals';
import { Missing, Rows } from './Part';

const VIEWS = [{ value: 'technicals', label: 'Technicals' }, { value: 'structure', label: 'Structure' }, { value: 'history', label: 'History' }] as const;
type View = (typeof VIEWS)[number]['value'];

export function valueText(i: EvidenceItem): string | null {
  if (i.value === null) return null;
  if (i.unit === 'percent') return `${i.value.toFixed(1)}%`;
  if (i.unit === 'ratio') return `${i.value.toFixed(2)} times`;
  if (i.unit === 'index') return i.value.toFixed(1);
  return i.unit === 'price' ? fmt(i.value) : Math.round(i.value).toLocaleString('en-IN');
}
const dayText = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : 'an unknown day');

/** Board "Research-Price": measures of the price, its structure, and what it did over time. */
export function PriceTab({ symbol, exchange, view, onView }: { symbol: string; exchange?: string; view: string | null; onView: (v: string | null) => void }) {
  const open: View = VIEWS.find((v) => v.value === view)?.value ?? 'technicals';
  return (
    <>
      <SegmentedControl label="Part" value={open} onChange={(v) => onView(v === 'technicals' ? null : v)} options={VIEWS} className="mb-3" />
      {open === 'technicals' && <Technicals symbol={symbol} exchange={exchange} />}
      <div className="mt-5 grid grid-cols-2 gap-8 max-[1000px]:grid-cols-1">
        {open !== 'history' && <Structure symbol={symbol} />}
        {open !== 'structure' && <History symbol={symbol} />}
      </div>
    </>
  );
}

function Technicals({ symbol, exchange }: { symbol: string; exchange?: string }) {
  const q = useTechnicals(symbol, { exchange });
  if (q.isPending) return <Skeleton className="h-[320px] w-full" />;
  if (q.isError) return <Unavailable reason="The measures cannot be loaded right now." detail={q.error.message} onRetry={() => void q.refetch()} busy={q.isFetching} />;
  const r = q.data;
  if (r.status === 'unavailable') return <Unavailable reason={r.reason ?? 'The daily candles could not be read.'} />;
  const line = (i: EvidenceItem) => (
    <details key={i.id} data-testid={`evidence-${i.id}`} className="border-b border-border text-[13px]">
      <summary className="grid min-h-[30px] cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <span>{i.label}</span>
        <b className="font-semibold tabular-nums">{valueText(i) ?? <Missing>Not known</Missing>}</b>
        <span className="col-span-2 text-[12px] text-muted">{i.kind === 'unavailable' ? i.reason : i.reading}</span>
      </summary>
      <p className="pb-2 text-[12px] text-muted">How: {i.method}</p>
    </details>
  );
  return (
    <div data-testid="technicals-report">
      <div className="grid grid-cols-3 gap-8 max-[1100px]:grid-cols-1">
        <Section title="Technicals" meta="Daily, closed candles">{r.indicators.map(line)}</Section>
        <div>
          <Section title="Classic floor pivots" meta={r.floorPivots.basedOn ? `Session of ${dayText(r.floorPivots.basedOn)}` : undefined} data-testid="floor-pivots">
            {r.floorPivots.values ? <Rows caption="Classic floor pivots" head={['Level', 'Price']} rows={(['r2', 'r1', 'pivot', 's1', 's2'] as const).map((k) => ({ key: k, cells: [k === 'pivot' ? 'Pivot' : k.toUpperCase(), fmt(r.floorPivots.values![k])] }))} /> : <p className="text-[13px] text-muted">There is not enough history.</p>}
            <p className="pt-2 text-[12px] text-muted">{r.floorPivots.method}</p>
          </Section>
          <Section title="What the price did" className="mt-5">{r.observations.map(line)}</Section>
        </div>
        <div>
          <Section title="Support and resistance" meta="Prices turned at two or more times" data-testid="support-resistance">
            {r.supportResistance.kind === 'unavailable' ? <p className="text-[13px] text-muted">{r.supportResistance.reason}</p> : r.supportResistance.levels.length === 0 ? <p className="text-[13px] text-muted">No price was turned at twice or more in this history.</p> : (
              <Rows caption="Support and resistance" head={['Price', 'Touches', 'Last touched', 'Last close']} rows={r.supportResistance.levels.map((l) => ({ key: `${l.price}${l.role}`, cells: [fmt(l.price), l.touches, l.lastTouched ? dayText(l.lastTouched) : 'Unknown', l.role === 'resistance' ? 'Below' : 'Above'] }))} />
            )}
            <p className="pt-2 text-[12px] text-muted">{r.supportResistance.method}</p>
          </Section>
          <Section title="Last session" className="mt-5">{r.verified.map(line)}</Section>
        </div>
      </div>
      <p className="pt-3 text-[12px] text-muted">From {sourceName(r.source)}, {r.bars} complete daily candles to {dayText(r.asOf)}.{r.formingBarExcluded && ' Today is still open and left out.'} Press a line to see how it is worked out. {r.note}</p>
    </div>
  );
}

const SCANNABLE = /^[A-Z0-9&_-]{1,30}$/;
/** The record of StartOva Intelligence, read and not worked out again. The server decides who may see it. */
function Structure({ symbol }: { symbol: string }) {
  const ok = SCANNABLE.test(symbol);
  const access = useIntelligenceAccess(ok);
  const evidence = useEvidence(ok && access.data?.allowed ? symbol : null);
  const e = evidence.data;
  const sides = e?.status === 'ok' ? ([['Rising side', e.sides.bull], ['Falling side', e.sides.bear]] as Array<[string, EvidenceSide]>) : [];
  return (
    <Section title="Market structure" meta="Needs Intelligence" data-testid={access.data?.allowed ? 'research-structure' : 'research-structure-locked'}>
      {!ok ? <p className="text-[13px] text-muted">The structure scan reads NSE names only.</p>
        : access.isError ? <Unavailable reason="Your access could not be checked right now." onRetry={() => void access.refetch()} busy={access.isFetching} />
        : !access.data ? <Skeleton className="h-[160px] w-full" />
        : !access.data.allowed ? <Locked reason={<>Market structure is part of StartOva Intelligence. {access.data.text}</>} href="/intelligence/plans" />
        : evidence.isError ? <Unavailable reason="The record cannot be loaded right now." onRetry={() => void evidence.refetch()} busy={evidence.isFetching} />
        : !e ? <Skeleton className="h-[160px] w-full" />
        : e.status === 'disabled' ? <p className="text-[13px] text-muted">Market structure is not shown at the moment.</p>
        : (
          <div className="flex flex-col items-start gap-4">
            <p className="text-[14px]">The StartOva Intelligence evidence record for {symbol}. It describes how the price is structured, not what to trade.</p>
            {sides.map(([name, s]) => (
              <div key={name} className="w-full">
                <h3 className="text-[13px] font-semibold">{name}</h3>
                {s.status === 'none' ? <p className="py-1.5 text-[13px] text-muted">{s.note}</p> : <KeyValue items={[{ label: 'Setup', value: s.stateLabel }, { label: 'Checks held', value: `${s.tally.pass} of ${s.tally.assessed}` }, { label: 'In short', value: <span className="font-normal">{s.summary}</span> }]} />}
              </div>
            ))}
            <p className="text-[12px] text-muted" data-testid="structure-freshness">{e.freshness.stale ? 'This record is not fresh.' : ''} {e.freshness.lastCandleAt ? `Last closed candle ${new Date(e.freshness.lastCandleAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}.` : 'Not scanned yet.'}</p>
            <UiLink href={`/intelligence?symbol=${encodeURIComponent(symbol)}`} className={buttonClasses({ variant: 'outline' })}>Open in Intelligence</UiLink>
          </div>
        )}
    </Section>
  );
}

/** Return, high and low of the last days of a yearly history. Null when the history does not reach back that far. */
export function period(candles: readonly DhanCandle[], days: number): { change: number; high: number; low: number } | null {
  const last = candles[candles.length - 1];
  if (!last) return null;
  const from = last.timestamp - days * 86_400_000;
  // The close to compare with is the last one at or before the first day.
  const before = candles.filter((c) => c.timestamp <= from);
  const start = before[before.length - 1];
  if (!start) return null;
  const inside = candles.filter((c) => c.timestamp > from);
  return { change: ((last.close - start.close) / start.close) * 100, high: Math.max(...inside.map((c) => c.high)), low: Math.min(...inside.map((c) => c.low)) };
}

export const useYear = (symbol: string) => useQuery({ queryKey: ['research', 'year', symbol], queryFn: () => fetchDhanCandles(symbol, '1d', 365), staleTime: 10 * 60_000, retry: 1 });

function History({ symbol }: { symbol: string }) {
  const q = useYear(symbol);
  const rows = useMemo(() => ([['1 week', 7], ['1 month', 30], ['3 months', 91], ['6 months', 182]] as const).map(([name, days]) => ({ name, p: q.data ? period(q.data, days) : null })), [q.data]);
  return (
    <Section title="History" meta="Daily closes">
      {q.isPending ? <Skeleton className="h-[160px] w-full" /> : q.isError ? <Unavailable reason="The price history cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : q.data.length === 0 ? <p className="text-[13px] text-muted">There is no price history for {symbol}.</p> : (
        <Rows caption={`What ${symbol} did over time`} head={['Period', 'Return', 'High', 'Low']} rows={rows.map(({ name, p }) => ({ key: name, cells: p ? [name, <Change key="c" value={p.change} />, fmt(p.high), fmt(p.low)] : [name, <Missing key="c">No history</Missing>, <Missing key="h">–</Missing>, <Missing key="l">–</Missing>] }))} />
      )}
      <p className="pt-2 text-[12px] text-muted">Without dividends. The source reaches back about one year.</p>
    </Section>
  );
}
