'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Section, Skeleton, Tag, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { eachOnce, stocksNamed } from '@/lib/markets/stocks';
import { useFreshness } from '@/lib/markets/useFreshness';
import { newsTime } from '@/lib/news';
import { useNews } from '@/lib/query/useNews';
import { SUBJECTS, StocksNamed, storyHref } from './News';

/** Board "News-Story". What the wire sent, and the way to the full story. */
export function Story() {
  const id = useSearchParams().get('id');
  const { items, error, refetch } = useNews();
  const { stocks } = useDhanLiveFeed();
  const fresh = useFreshness();
  const [copied, setCopied] = useState<boolean | null>(null);
  const back = <UiLink href="/news" className="text-[12px] text-accent hover:underline">All news</UiLink>;
  if (error) return <div className="p-5"><Unavailable reason="The news cannot be loaded right now." onRetry={refetch} /></div>;
  if (!items) return <Skeleton className="m-5 h-[240px]" />;
  const story = items.find((n) => n.id === id);
  if (!story) return <div className="flex flex-col gap-3 p-5">{back}<h1 className="text-[20px] font-bold">This story is no longer here</h1><p className="text-[14px]">StartOva shows the newest headlines and does not keep older ones.</p></div>;
  const all = eachOnce(stocks);
  const named = stocksNamed(`${story.title}\n${story.summary}`, all);
  const more = items.filter((n) => n !== story && (n.category === story.category || stocksNamed(n.title, all).some((s) => named.includes(s)))).slice(0, 6);
  return (
    <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 px-5 pb-10 pt-5 max-[1000px]:grid-cols-1 max-[760px]:px-4">
      <article className="flex max-w-[640px] flex-col items-start gap-3">
        {back}
        <Tag>{SUBJECTS[story.category] ?? 'Other'}</Tag>
        <h1 className="text-[24px] font-bold leading-8">{story.title}</h1>
        <p className="text-[12px] text-muted">{story.publisher}, <time dateTime={story.publishedAt}>{new Date(story.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}, {newsTime(story.publishedAt)}</time></p>
        {story.summary ? <p className="text-[14px] leading-6">{story.summary}</p> : <p className="text-[14px] text-muted">The source sent only the headline.</p>}
        {story.url ? (
          <div className="flex flex-wrap items-center gap-2">
            <a href={story.url} target="_blank" rel="noopener noreferrer" className={buttonClasses()}>Read at the source</a>
            <Button variant="outline" onClick={() => navigator.clipboard.writeText(story.url!).then(() => setCopied(true), () => setCopied(false))}>Copy link</Button>
            <span role="status" className="text-[12px] text-muted">{copied === null ? '' : copied ? 'Copied' : 'The browser did not allow it'}</span>
          </div>
        ) : <p className="text-[12px] text-muted">This source gives no link to the full story.</p>}
        <p className="text-[12px] text-muted">StartOva shows the summary as it came. It never rewrites a story or adds an opinion to it.</p>
      </article>
      <div>
        {named.length > 0 && <Section title="Stocks named here" divider={false} className="mb-5"><StocksNamed symbols={named} fresh={fresh} /></Section>}
        {more.length > 0 && (
          <Section title="More on this" divider={named.length > 0}>
            <ul>{more.map((n) => <li key={n.id} className="grid min-h-[38px] grid-cols-[44px_minmax(0,1fr)] items-center gap-2.5 border-b border-border py-1 text-[13px]"><time dateTime={n.publishedAt} className="text-[12px] text-muted">{newsTime(n.publishedAt)}</time><UiLink href={storyHref(n)} className="hover:underline">{n.title}</UiLink></li>)}</ul>
          </Section>
        )}
      </div>
    </div>
  );
}
