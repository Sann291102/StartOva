'use client';

import Link from 'next/link';
import { Section, Skeleton, EmptyState } from '@startova/ui';
import { newsTime } from '@/lib/news';
import { useNews } from '@/lib/query/useNews';
import { HeadlineLink } from '@/components/news/HeadlineLink';

const CATEGORY_LABEL: Record<string, string> = {
  MARKETS: 'Markets',
  STOCKS: 'Stocks',
  BUSINESS: 'Business',
  ECONOMY: 'Economy',
};

const HOME_LIMIT = 6;

/**
 * MarketNews: the latest headlines from the real newswire endpoint, as a
 * flowing list (Home redesign: time on the left in tabular numerals, the
 * headline, then source and category in quiet text; no box per item).
 *
 * Shares one cached request with NewsPanel and /news (lib/query/useNews);
 * "View all" opens the full list.
 */
export function MarketNews() {
  const { items, error, refetch } = useNews(HOME_LIMIT);

  return (
    <Section
      title="Market news"
      divider={false}
      actions={
        <Link href="/news" className="text-xs font-semibold text-accent hover:underline">
          View all
        </Link>
      }
    >
      {error ? (
        <div role="alert" className="rounded-md bg-amber-bg px-3 py-2 text-xs leading-relaxed text-amber">
          <p>{error}</p>
          <button
            type="button"
            onClick={refetch}
            className="mt-1.5 font-semibold underline underline-offset-2 hover:no-underline"
          >
            Try again
          </button>
        </div>
      ) : items === null ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState title="No headlines right now" />
      ) : (
        <ul className="divide-y divide-border">
          {items.map((n) => (
            <li key={n.id}>
              <HeadlineLink
                url={n.url}
                className="-mx-2 grid grid-cols-[3rem_minmax(0,1fr)] gap-3 rounded px-2 py-2"
                linkClassName="group hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <span className="pt-0.5 font-mono text-[11px] tabular-nums text-faint">{newsTime(n.publishedAt)}</span>
                <span className="min-w-0">
                  <span className="line-clamp-2 text-sm text-text group-hover:text-accent">{n.title}</span>
                  <span className="mt-0.5 block text-[11px] text-faint">
                    {n.publisher}
                    {CATEGORY_LABEL[n.category] ? ` · ${CATEGORY_LABEL[n.category]}` : ''}
                  </span>
                </span>
              </HeadlineLink>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
