'use client';

import { Button, Change, Section, SelectInput, Skeleton, Tabs, Tag, Toggle, UiLink, Unavailable, cn } from '@startova/ui';
import { StockName, tradeHref } from '@/components/markets/StockName';
import { fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { eachOnce, known } from '@/lib/markets/stocks';
import { useNamesIn } from '@/lib/markets/useNamesIn';
import { useFreshness } from '@/lib/markets/useFreshness';
import { newsTime, type NewsItem } from '@/lib/news';
import { useNews } from '@/lib/query/useNews';
import { useWatchlists } from '@/lib/query/useWatchlists';

/** The subjects the news sources send. "Results" of the board has no source. */
export const SUBJECTS: Record<string, string> = { MARKETS: 'Market', ECONOMY: 'Economy', STOCKS: 'Stocks', BUSINESS: 'Business', COMMODITIES: 'Commodities', GLOBAL: 'Global', POLICY: 'Policy' };
export const storyHref = (n: NewsItem) => `/news/story?id=${encodeURIComponent(n.id)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export function dayTitle(date: string, now = new Date()): string {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (date === today) return 'Today';
  if (Date.parse(today) - Date.parse(date) === 86_400_000) return 'Yesterday';
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}

/** Board "News": headlines of real newswires. StartOva does not judge or rewrite them. */
export function News() {
  const [params, set] = useAddress();
  const { items, error, refetch } = useNews();
  const { stocks } = usePrices();
  const fresh = useFreshness();
  const lists = useWatchlists().data;
  const all = eachOnce(stocks);
  const subject = params.get('about') ?? '';
  const source = params.get('source') ?? '';
  const mine = params.get('mine') === '1';
  const named = params.get('named') === '1';
  const namesIn = useNamesIn();

  const watched = new Set(lists?.lists.flatMap((l) => l.items.map((i) => i.symbol)));
  const stories = (items ?? []).map((n) => ({ n, on: namesIn(n.title) }));
  const shown = stories.filter(({ n, on }) => (!subject || n.category === subject) && (!source || n.publisher === source) && (!mine || on.some((s) => watched.has(s))) && (!named || on.length > 0));
  const days = Array.from(new Set(shown.map(({ n }) => day(n.publishedAt))));
  const inNews = Array.from(new Set(stories.flatMap((s) => s.on))).slice(0, 8);
  const sources = Array.from(new Set((items ?? []).map((n) => n.publisher))).sort();
  const filters = [source, mine, named].filter(Boolean).length;
  const address = (about: string) => { const q = new URLSearchParams(params.toString()); if (about) q.set('about', about); else q.delete('about'); return `/news${q.size ? `?${q}` : ''}`; };

  return (
    <div className="px-5 pb-10 max-[760px]:px-4">
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 pb-1 pt-[18px]">
        <h1 className="text-[20px] font-bold leading-7">News</h1>
        <p className="text-[13px] text-muted">Real newswire headlines, linked to their source.</p>
        <label className="ml-auto flex items-center gap-2 text-[13px] text-muted">Source <SelectInput value={source} onChange={(e) => set({ source: e.target.value })} className="!w-[170px]"><option value="">All sources</option>{sources.map((s) => <option key={s}>{s}</option>)}</SelectInput></label>
      </header>
      <Tabs label="Subjects" current={address(subject)} items={[['', 'All news'] as const, ...Object.entries(SUBJECTS)].map(([about, label]) => ({ href: address(about), label }))} />
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 pt-4 max-[1000px]:grid-cols-1">
        <div>
          {error ? <Unavailable reason="The news cannot be loaded right now." onRetry={refetch} /> : !items ? <div role="status" aria-label="Loading the news" className="space-y-2">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-[30px] w-full" />)}</div> : shown.length === 0 ? (
            <Unavailable reason={filters || subject ? 'No story fits right now.' : 'There are no headlines right now.'} detail={filters ? <Button variant="outline" onClick={() => set({ source: null, mine: null, named: null })}>Take the filters away</Button> : undefined} />
          ) : days.map((d, i) => (
            <Section key={d} title={dayTitle(d)} divider={i > 0} className={cn(i > 0 && 'mt-5')}>
              <ul>
                {shown.filter(({ n }) => day(n.publishedAt) === d).map(({ n, on }) => {
                  const q = all.find((s) => s.symbol === on[0]);
                  return (
                    <li key={n.id} className="grid min-h-[38px] grid-cols-[44px_96px_minmax(0,1fr)_auto] items-center gap-3 border-b border-border py-1.5 text-[14px] max-[760px]:grid-cols-[44px_minmax(0,1fr)]">
                      <time dateTime={n.publishedAt} className="text-[12px] text-muted">{newsTime(n.publishedAt)}</time>
                      <Tag className="justify-self-start max-[760px]:hidden">{SUBJECTS[n.category] ?? 'Other'}</Tag>
                      <span className="min-w-0"><UiLink href={storyHref(n)} className="hover:underline">{n.title}</UiLink> <span className="whitespace-nowrap text-[12px] text-muted">{n.publisher}</span></span>
                      {q && <UiLink href={tradeHref(q.symbol)} className="whitespace-nowrap text-[12px] hover:underline max-[760px]:col-start-2"><b>{q.symbol}</b> <Change value={q.changePct} /></UiLink>}
                    </li>
                  );
                })}
              </ul>
            </Section>
          ))}
        </div>
        <div>
          <Section title="Stocks in the news" divider={false}>
            {inNews.length === 0 ? <p className="text-[13px] text-muted">No headline names an F&O stock right now.</p> : <StocksNamed symbols={inNews} fresh={fresh} />}
          </Section>
          <Section title="My filters" className="mt-5">
            <Toggle label="Only my watchlists" checked={mine} onChange={(on) => set({ mine: on ? '1' : null })} />
            <Toggle label="Hide stories with no stock" checked={named} onChange={(on) => set({ named: on ? '1' : null })} />
            <p className="pt-2 text-[12px] text-muted">A stock counts only when the headline names it in full.</p>
          </Section>
        </div>
      </div>
    </div>
  );
}

export function StocksNamed({ symbols, fresh }: { symbols: readonly string[]; fresh: ReturnType<typeof useFreshness> }) {
  const { stocks } = usePrices();
  const all = eachOnce(stocks);
  return (
    <ul>
      {symbols.map((s) => {
        const q = all.find((x) => x.symbol === s);
        return <li key={s} className="grid min-h-[30px] grid-cols-[minmax(0,1fr)_auto_76px] items-center gap-3 border-b border-border text-[13px]"><StockName symbol={s} quote={q} fresh={fresh} /><span className="tabular-nums">{known(q?.ltp) ? fmt(q.ltp) : 'No price'}</span><Change value={q?.changePct} className="text-right" /></li>;
      })}
    </ul>
  );
}
