'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Button, Change, DataTable, Section, UiLink } from '@startova/ui';
import { api } from '@/lib/api';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmt } from '@/lib/format';
import { usePrices } from '@/lib/hooks/usePrices';
import { known } from '@/lib/markets/stocks';
import { searchCompanies } from '@/lib/research/api';
import { FO_STOCK_UNIVERSE } from '@/lib/reference/foUniverse';
import { HEADLINE_INDICES } from '@/lib/reference/instruments';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useKept } from './useKept';

interface Hit { symbol: string; name: string }
export const researchPath = (symbol: string) => `/research?symbol=${encodeURIComponent(symbol)}`;

/** Names StartOva knows itself, best match first; the server's search adds other companies. */
export function match(words: string, names: readonly Hit[], limit = 12): Hit[] {
  const w = words.trim().toLowerCase();
  if (!w) return [];
  const rank = (h: Hit) => { const [s, n] = [h.symbol.toLowerCase(), h.name.toLowerCase()]; return s === w ? 0 : s.startsWith(w) ? 1 : n.startsWith(w) ? 2 : n.includes(` ${w}`) ? 3 : s.includes(w) || n.includes(w) ? 4 : 9; };
  return names.map((h) => ({ h, r: rank(h) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r || a.h.symbol.localeCompare(b.h.symbol)).slice(0, limit).map((x) => x.h);
}

/** Every stock, index and fund of the feed and the lists, by symbol. */
export function useNames(): { names: Hit[]; price: Map<string, DhanLiveQuote>; funds: Set<string>; waiting: boolean } {
  const { quotes, sectors, stocks, etfs, status } = usePrices();
  return useMemo(() => {
    const funds = [...(quotes ?? []), ...(sectors ?? []), ...(etfs ?? [])];
    const live = [...funds, ...(stocks ?? [])];
    const names = new Map([...HEADLINE_INDICES, ...FO_STOCK_UNIVERSE].map((s) => [s.symbol, s.name]));
    for (const q of live) if (!names.has(q.symbol)) names.set(q.symbol, q.displayName);
    return { names: Array.from(names, ([symbol, name]) => ({ symbol, name })), price: new Map(live.map((q) => [q.symbol, q])), funds: new Set([...HEADLINE_INDICES.map((i) => i.symbol), ...funds.map((q) => q.symbol)]), waiting: status === 'loading' };
  }, [quotes, sectors, stocks, etfs, status]);
}

/** Board "Research-Search": where Research begins. */
export function ResearchSearch() {
  const router = useRouter();
  const { names, price } = useNames();
  const [words, setWords] = useState('');
  const [asked, setAsked] = useState('');
  useEffect(() => { const t = setTimeout(() => setAsked(words.trim()), 350); return () => clearTimeout(t); }, [words]);
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const more = useQuery({ queryKey: ['research', 'search', asked.toLowerCase()], queryFn: () => searchCompanies(asked), enabled: signedIn && asked.length >= 2, staleTime: 10 * 60_000, retry: false });
  const kept = useKept();
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const events = useQuery({ queryKey: ['nse', 'events', day, day], queryFn: () => api(`/nse/events?from=${day}&to=${day}`) as Promise<{ events: unknown[] | null }>, staleTime: 5 * 60_000, retry: false });

  const own = match(words, names);
  const hits = [...own, ...(words.trim() ? (more.data?.results ?? []) : []).filter((r) => /^(NSE|BSE)$/i.test(r.exchange) && !own.some((o) => o.symbol === r.symbol)).map((r) => ({ symbol: r.symbol, name: r.name }))].slice(0, 15);
  const opened = Array.from(new Set(kept.data?.history.map((h) => h.symbol))).slice(0, 6);
  const saved = kept.data ? kept.data.saved : [];
  const notes = saved.filter((s) => s.kind !== 'ai-summary').length;
  const summaries = saved.length - notes;
  const table = (caption: string, rows: Hit[], withName: boolean) => (
    <DataTable caption={caption} rows={rows} rowKey={(h) => h.symbol} columns={[
      { key: 'symbol', label: withName ? 'Symbol' : 'Stock', cell: (h) => <UiLink href={researchPath(h.symbol)} className="font-semibold text-accent hover:underline">{h.symbol}</UiLink> },
      ...(withName ? [{ key: 'name', label: 'Name', align: 'left' as const, cell: (h: Hit) => <span className="block max-w-[260px] truncate">{h.name}</span> }] : []),
      { key: 'price', label: 'Price', cell: (h) => { const p = price.get(h.symbol)?.ltp; return known(p) ? fmt(p) : 'No price'; } },
      { key: 'day', label: 'Day', cell: (h) => <Change value={price.get(h.symbol)?.changePct} /> },
    ]} />
  );
  return (
    <div className="px-5 pb-10 pt-12 max-[760px]:px-4 max-[760px]:pt-6">
      <div className="mx-auto max-w-[760px]">
        <h1 className="text-[24px] font-bold leading-8">Research a company</h1>
        <p className="text-[14px] text-muted">Search by name or symbol. An index or a fund opens its own page.</p>
        <form role="search" className="flex gap-2 py-3" onSubmit={(e) => { e.preventDefault(); if (hits[0]) router.push(researchPath(hits[0].symbol)); }}>
          <input type="search" autoFocus aria-label="Company, index or fund" value={words} maxLength={60} autoComplete="off" onChange={(e) => setWords(e.target.value)} placeholder="Reliance, TCS, NIFTY" className="min-h-[46px] min-w-0 flex-1 rounded-control border border-border2 bg-card px-3 text-[16px] text-text placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" />
          <Button type="submit" disabled={!hits[0]} className="!min-h-[46px]">Search</Button>
        </form>
        <div aria-live="polite">
          {hits.length > 0 && table('Matches', hits, true)}
          {words.trim().length >= 2 && hits.length === 0 && !more.isFetching && asked === words.trim() && <p className="py-3 text-[14px]">Nothing matches “{words.trim()}”.{more.isError || more.data?.unavailableReason ? ' The wider company search does not answer right now.' : ''}</p>}
        </div>
      </div>
      <div className="mt-5 grid grid-cols-3 gap-8 max-[1000px]:grid-cols-1">
        <Section title="Recently opened">{opened.length ? table('Recently opened', opened.map((symbol) => ({ symbol, name: symbol })), false) : <p className="text-[13px] text-muted">Companies you open appear here.</p>}</Section>
        <Section title="Saved research">
          <p className="text-[14px]">{notes + summaries === 0 ? 'Nothing saved yet.' : `${notes === 1 ? '1 note' : `${notes} notes`}${summaries ? ` and ${summaries === 1 ? '1 AI summary' : `${summaries} AI summaries`}` : ''}`}</p>
          <ul className="pt-1.5 text-[13px]">{Array.from(new Set(kept.data?.saved.map((s) => s.symbol))).slice(0, 6).map((s) => <li key={s}><UiLink href={`${researchPath(s)}&section=notes`} className="inline-block min-h-[26px] text-accent hover:underline">Open saved for {s}</UiLink></li>)}</ul>
        </Section>
        <Section title="Today">
          <p className="text-[14px]">{events.data?.events ? (events.data.events.length === 0 ? 'No company has announced a board meeting for today.' : events.data.events.length === 1 ? '1 company has a board meeting.' : `${events.data.events.length} companies have board meetings.`) : events.isPending ? 'Asking the exchange…' : 'The calendar of the exchange cannot be reached right now.'}</p>
          <UiLink href="/calendar" className="mt-2 inline-block text-[12px] text-accent hover:underline">Open calendar</UiLink>
        </Section>
      </div>
    </div>
  );
}
