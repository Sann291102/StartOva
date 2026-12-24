'use client';

import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Button, Change, LineIcon, Section, SegmentedControl, Skeleton, TextInput, UiLink, Unavailable } from '@startova/ui';
import { fetchDhanCandles, type DhanCandle } from '@/lib/dhanLiveFeed';
import { fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { known, valueCr } from '@/lib/markets/stocks';
import { useSectors } from '@/lib/query/useSectors';
import { fetchResearchSnapshot } from '@/lib/research/api';
import { ratioOf } from '@/lib/research/read';
import type { CompanyStatistics } from '@/lib/research/types';
import { useSessionStore } from '@/lib/store/sessionStore';
import { Missing, Rows } from './Part';
import { period } from './PriceTab';
import { match, researchPath, useNames } from './ResearchSearch';
import { inUnit } from './SummaryTab';

const MOST = 4;
const COLOURS = ['var(--accent)', 'var(--brand-to)', 'var(--amber)', 'var(--red)'];
const SPANS = { '1W': 7, '1M': 30, '3M': 91, '6M': 182 } as const;
type Span = keyof typeof SPANS;

const figure = (s: CompanyStatistics | undefined, key: string) => { const r = ratioOf(s, key); return r ? inUnit(r.unit, r.value, s!.currency) : null; };

/** Change in percent since the first day that every one of them has. */
export function fromStart(series: ReadonlyArray<readonly DhanCandle[]>, days: number): { days: number[]; lines: number[][] } {
  const full = series.filter((s) => s.length > 0);
  if (full.length === 0) return { days: [], lines: series.map(() => []) };
  const newest = Math.max(...full.map((s) => s[s.length - 1]!.timestamp));
  const key = (t: number) => Math.floor((t + 5.5 * 3_600_000) / 86_400_000);
  const maps = full.map((s) => new Map(s.map((c) => [key(c.timestamp), c.close])));
  const shared = Array.from(maps[0]!.keys()).filter((d) => d >= key(newest) - days && maps.every((m) => m.has(d))).sort((a, b) => a - b);
  let n = 0;
  return { days: shared.map((d) => d * 86_400_000), lines: series.map((s) => { if (s.length === 0) return []; const m = maps[n++]!; const first = m.get(shared[0]!)!; return shared.map((d) => (m.get(d)! / first - 1) * 100); }) };
}

/** Board "Research-Compare". */
export function Compare() {
  const [params, set] = useAddress();
  const { names, price, funds, waiting: noFeed } = useNames();
  const { sectorOf } = useSectors();
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const [span, setSpan] = useState<Span>('3M');
  const [adding, setAdding] = useState(false);
  const [words, setWords] = useState('');
  const symbols = Array.from(new Set((params.get('symbols') ?? '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => /^[A-Z0-9&\-. ]{1,40}$/.test(s)))).slice(0, MOST);
  const put = (list: string[]) => set({ symbols: list.join(',') }, true);

  const years = useQueries({ queries: symbols.map((s) => ({ queryKey: ['research', 'year', s], queryFn: () => fetchDhanCandles(s, '1d', 365), staleTime: 10 * 60_000, retry: 1 })) });
  const companies = useQueries({ queries: symbols.map((s) => ({ queryKey: ['research', 'snapshot', s, 'annual'], queryFn: () => fetchResearchSnapshot(s, 'annual'), enabled: signedIn && !noFeed && !funds.has(s), staleTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: false })) });
  const data = years.map((y) => y.data ?? []);
  const { days, lines } = fromStart(data, SPANS[span]);
  const waiting = years.some((y) => y.isPending);
  const failed = symbols.filter((_, i) => years[i]!.isError);
  const noHistory = (s: string, i: number) => <Missing key={s}>{years[i]!.isError ? 'Not loaded' : 'No history'}</Missing>;
  const stats = companies.map((c) => (c.data?.overview.available ? c.data.overview.data.statistics : undefined));

  const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const all = lines.flat();
  const [low, high] = [Math.min(0, ...all), Math.max(0, ...all)];
  const y = (v: number) => 12 + ((high - v) / Math.max(high - low, 1e-9)) * 276;
  const x = (i: number) => (i / Math.max(1, days.length - 1)) * 1000;
  const hits = match(words, names, 8).filter((h) => !symbols.includes(h.symbol));
  const add = (s: string) => { put([...symbols, s]); setWords(''); setAdding(false); };
  const cells = (label: string, of: (s: string, i: number) => React.ReactNode) => ({ key: label, cells: [label, ...symbols.map((s, i) => of(s, i) ?? <Missing key={s} />)] });
  const rows = useMemo(() => symbols.map((s) => price.get(s)), [symbols, price]);
  return (
    <div className="px-5 pb-10 max-[760px]:px-4">
      <header className="flex flex-wrap items-center gap-3.5 pb-3 pt-[18px]">
        <h1 className="text-[20px] font-bold leading-7">Compare</h1>
        <p className="text-[13px] text-muted">Up to four stocks or indices</p>
        <Button variant="outline" className="ml-auto" disabled={symbols.length >= MOST} aria-expanded={adding} onClick={() => setAdding(!adding)}>Add one</Button>
      </header>
      {(adding || symbols.length === 0) && (
        <div className="max-w-[420px] pb-3">
          <TextInput type="search" autoFocus aria-label="Stock or index to add" placeholder="Name or symbol" value={words} maxLength={60} autoComplete="off" onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) add(hits[0].symbol); if (e.key === 'Escape') setAdding(false); }} />
          <ul aria-label="Matches">{hits.map((h) => <li key={h.symbol}><button type="button" onClick={() => add(h.symbol)} className="flex min-h-[36px] w-full items-center gap-3 border-b border-border text-left text-[13px] hover:bg-hover"><b>{h.symbol}</b><span className="truncate text-muted">{h.name}</span></button></li>)}</ul>
        </div>
      )}
      {symbols.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2 pb-2">
            {symbols.map((s, i) => (
              <span key={s} className="inline-flex min-h-[30px] items-center gap-2 rounded-tag border border-border2 pl-2.5 text-[13px]">
                <span aria-hidden="true" className="h-3 w-3" style={{ background: COLOURS[i] }} /><UiLink href={researchPath(s)} className="hover:underline">{s}</UiLink>
                <button type="button" aria-label={`Take ${s} away`} onClick={() => put(symbols.filter((o) => o !== s))} className="grid h-[30px] w-[30px] place-items-center hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><LineIcon name="close" size={12} /></button>
              </span>
            ))}
            <SegmentedControl label="How far back" value={span} onChange={setSpan} options={(Object.keys(SPANS) as Span[]).map((value) => ({ value, label: value }))} className="ml-auto" />
          </div>
          {waiting ? <Skeleton className="h-[300px] w-full" /> : days.length < 2 ? (failed.length ? <Unavailable className="py-10" reason={`The price history of ${failed.join(', ')} cannot be loaded right now.`} onRetry={() => years.forEach((y) => { if (y.isError) void y.refetch(); })} busy={years.some((y) => y.isFetching)} /> : <p className="py-10 text-[14px]">There is no shared price history for these to draw.</p>) : (
            <figure>
              <svg viewBox="0 0 1000 300" preserveAspectRatio="none" role="img" aria-label={`Change since ${day(days[0]!)}: ${symbols.map((s, i) => (lines[i]!.length ? `${s} ${lines[i]![lines[i]!.length - 1]!.toFixed(1)}%` : `${s} no history`)).join(', ')}`} className="h-[300px] w-full border-b border-border2">
                <line x1={0} x2={1000} y1={y(0)} y2={y(0)} className="stroke-border2" vectorEffect="non-scaling-stroke" strokeDasharray="4 4" />
                {lines.map((l, i) => l.length > 0 && <polyline key={symbols[i]} points={l.map((v, n) => `${x(n).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} fill="none" stroke={COLOURS[i]} strokeWidth={2} vectorEffect="non-scaling-stroke" />)}
              </svg>
              <figcaption className="flex justify-between pt-1.5 text-[12px] text-muted"><span>{day(days[0]!)}</span><span>Change since the first day, {low.toFixed(1)}% to {high.toFixed(1)}%</span><span>{day(days[days.length - 1]!)}</span></figcaption>
            </figure>
          )}
          <Section title="Side by side" className="mt-5">
            <Rows caption="Side by side" head={['Measure', ...symbols]} rows={[
              cells('Price', (_, i) => (known(rows[i]?.ltp) ? fmt(rows[i]!.ltp!) : null)),
              cells('Day', (s, i) => (known(rows[i]?.changePct) ? <Change key={s} value={rows[i]!.changePct} /> : null)),
              cells(`Since ${days.length ? day(days[0]!) : 'the first day'}`, (s, i) => (lines[i]?.length ? <Change key={s} value={lines[i]![lines[i]!.length - 1]} /> : noHistory(s, i))),
              cells('30 days', (s, i) => { const p = period(data[i]!, 30); return p ? <Change key={s} value={p.change} /> : noHistory(s, i); }),
              cells('Traded value, Cr', (s, i) => { const v = rows[i] && !funds.has(s) ? valueCr(rows[i]!) : null; return v === null ? null : fmt(v); }),
              cells('Sector', (s) => sectorOf[s] ?? (funds.has(s) ? 'Index or fund' : null)),
              cells('Price to earnings', (_, i) => figure(stats[i], 'pe')),
              cells('Return on equity', (_, i) => figure(stats[i], 'roe')),
            ]} />
          </Section>
        </>
      )}
    </div>
  );
}
