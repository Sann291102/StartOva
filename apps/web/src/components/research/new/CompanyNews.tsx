'use client';

import { useQuery } from '@tanstack/react-query';
import { Section } from '@startova/ui';
import { newsTime } from '@/lib/news';
import { fetchResearchNews } from '@/lib/research/api';
import { Part } from './Part';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
export const Headlines = ({ items, label }: { label: string; items: ReadonlyArray<{ id: string; title: string; source: string; publishedAt: string; url: string }> }) => (
  <ul aria-label={label}>
    {items.map((n) => (
      <li key={n.id} className="grid min-h-[38px] grid-cols-[52px_minmax(0,1fr)] items-center gap-2.5 border-b border-border py-1.5 text-[13px]">
        <time dateTime={n.publishedAt} className="text-[12px] text-muted">{day(n.publishedAt) === day(new Date().toISOString()) ? newsTime(n.publishedAt) : day(n.publishedAt)}</time>
        <span><a href={n.url} target="_blank" rel="noopener noreferrer" className="hover:underline focus-visible:rounded-tag focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{n.title}</a> <span className="whitespace-nowrap text-[12px] text-muted">{n.source}</span></span>
      </li>
    ))}
  </ul>
);

export function CompanyNews({ symbol, lines }: { symbol: string; lines: number }) {
  const q = useQuery({ queryKey: ['research', 'news', symbol], queryFn: () => fetchResearchNews(symbol), staleTime: 5 * 60_000, retry: 1 });
  return (
    <Section title="News" meta={`Stories about ${symbol}`} divider={false}>
      <Part query={q} what="The news">{(d) => (d.items.length ? <Headlines label={`News about ${symbol}`} items={d.items.slice(0, lines)} /> : <p className="text-[13px] text-muted">No story names this company right now.</p>)}</Part>
    </Section>
  );
}
