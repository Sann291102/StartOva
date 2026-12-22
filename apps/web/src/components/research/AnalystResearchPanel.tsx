'use client';

import { useQuery } from '@tanstack/react-query';
import { Badge, Card, CandleLoader } from '@startova/ui';
import { fetchAnalystResearch } from '@/lib/research/api';
import { asOf } from '@/lib/research/format';
import type { AnalystResearch } from '@/lib/research/types';
import { DataUnavailable } from './DataUnavailable';

export function AnalystResearchPanel({ symbol }: { symbol: string }) {
  const query = useQuery({
    queryKey: ['research', 'analyst', symbol],
    queryFn: () => fetchAnalystResearch(symbol),
    staleTime: 5 * 60_000,
    retry: 1,
  });

  return (
    <Card title="Analyst research" subtitle="· news headlines about analyst views">
      {query.isPending && (
        <div className="flex justify-center py-10">
          <CandleLoader size="sm" label={`Loading analyst research for ${symbol}`} />
        </div>
      )}

      {query.isError && (
        <DataUnavailable
          title="Analyst research unavailable"
          reason={query.error instanceof Error ? query.error.message : 'The analyst-research service did not answer.'}
        />
      )}

      {query.data && !query.data.available && (
        <DataUnavailable title="Analyst research unavailable" reason={query.data.reason} />
      )}

      {query.data?.available && <AnalystHeadlines data={query.data.data} />}
    </Card>
  );
}

/** Headlines and their source only. A rating, count or target here would be StartOva's own claim. */
export function AnalystHeadlines({ data }: { data: AnalystResearch }) {
  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-relaxed text-faint">{data.coverageNote}</p>
      <div className="space-y-2" data-testid="analyst-headlines">
        {data.items.map((item) => (
          <article key={item.articleId} className="rounded-lg border border-border px-3 py-2.5">
            <Badge tone="neutral" className="px-1.5 py-0 text-[9px]">
              {item.source}
            </Badge>
            <a href={item.url} target="_blank" rel="noreferrer" className="mt-2 block text-sm font-semibold text-text hover:text-accent hover:underline">
              {item.title}
            </a>
            <p className="mt-1 text-[11.5px] text-muted">{asOf(item.publishedAt)}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
