'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Skeleton, Tabs, Unavailable } from '@startova/ui';
import { useAddress } from '@/lib/hooks/useAddress';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { fetchResearchSnapshot } from '@/lib/research/api';
import { asOf } from '@/lib/research/format';
import { sourceName } from '@/lib/research/read';
import { GROUPS, place } from '@/lib/research/groups';
import type { PeriodType } from '@/lib/research/types';
import { useSectors } from '@/lib/query/useSectors';
import { useSessionStore } from '@/lib/store/sessionStore';
import { FinancialsTab } from './FinancialsTab';
import { Fund } from './Fund';
import { Head } from './Head';
import { NotesTab } from './NotesTab';
import { OptionsTab } from './OptionsTab';
import { PeopleTab } from './PeopleTab';
import { PriceTab } from './PriceTab';
import { ResearchSearch, researchPath, useNames } from './ResearchSearch';
import { SummaryTab } from './SummaryTab';
import { changeKept, visited } from './useKept';

/** `/research`: the search, a company in six groups, or the page of an index or fund. */
export function Research() {
  const symbol = useSearchParams().get('symbol')?.trim().toUpperCase().slice(0, 40);
  const { funds, price, names } = useNames();
  const { etfs, status } = useDhanLiveFeed();
  if (!symbol) return <ResearchSearch />;
  if (funds.has(symbol)) return <Fund key={symbol} symbol={symbol} name={names.find((n) => n.symbol === symbol)?.name ?? symbol} index={!etfs?.some((q) => q.symbol === symbol)} quote={price.get(symbol)} />;
  // Before the feed answers, a fund cannot be told from a company, and a company costs a paid look-up.
  if (status === 'loading' && !names.some((n) => n.symbol === symbol)) return <Skeleton className="m-5 h-[420px]" />;
  return <Company key={symbol} symbol={symbol} />;
}

function Company({ symbol }: { symbol: string }) {
  const [params, set] = useAddress();
  const client = useQueryClient();
  const { price, names } = useNames();
  const { stocks } = useDhanLiveFeed();
  const { sectorOf } = useSectors();
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const { group, view } = place(params.get('section'), params.get('view'));
  const period: PeriodType = params.get('period') === 'quarterly' ? 'quarterly' : 'annual';
  const quote = price.get(symbol);
  const q = useQuery({
    queryKey: ['research', 'snapshot', symbol, period],
    queryFn: () => fetchResearchSnapshot(symbol, period),
    enabled: signedIn,
    // Company figures change with a quarter; asking again on every visit would only spend the source's quota.
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  useEffect(() => {
    if (!signedIn) return;
    // A convenience: when it cannot be kept, nothing is said and reading goes on.
    changeKept(visited(symbol)).then((now) => client.setQueryData(['research', 'prefs'], now), () => undefined);
  }, [symbol, signedIn, client]);

  const profile = q.data?.overview.available ? q.data.overview.data.profile : null;
  const sector = sectorOf[symbol] ?? profile?.sector;
  const tags = [sector, profile?.exchange, stocks?.some((s) => s.symbol === symbol) ? 'F&O' : null].filter((t): t is string => !!t);
  const address = (g: string) => `${researchPath(symbol)}${g === 'summary' ? '' : `&section=${g}`}${period === 'quarterly' ? '&period=quarterly' : ''}`;
  const onView = (v: string | null) => set({ section: group, view: v });
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24">
      <Head symbol={symbol} name={profile?.name ?? names.find((n) => n.symbol === symbol)?.name} tags={tags} quote={quote} />
      <Tabs label="Parts of the research" current={address(group)} items={GROUPS.map((g) => ({ href: address(g.key), label: g.label }))} className="mb-4" />
      {group === 'options' ? <OptionsTab symbol={symbol} />
        : group === 'notes' ? <NotesTab symbol={symbol} />
        : group === 'price' ? <PriceTab symbol={symbol} exchange={profile?.exchange} view={view} onView={onView} />
        : q.isError ? <Unavailable reason="The company figures cannot be loaded right now." detail={q.error.message} onRetry={() => void q.refetch()} busy={q.isFetching} />
        : !q.data ? <div role="status" aria-label={`Loading ${symbol}`}><Skeleton className="h-[420px] w-full" /></div>
        : group === 'financials' ? <FinancialsTab snapshot={q.data} view={view} period={period} onView={onView} onPeriod={(p) => set({ section: group, view, period: p === 'annual' ? null : p })} />
        : group === 'people' ? <PeopleTab snapshot={q.data} />
        : <SummaryTab snapshot={q.data} quote={quote} />}
      {q.data && <p className="mt-6 border-t border-border pt-3 text-[12px] text-muted">Company data provided by {sourceName(q.data.provider)}, read {asOf(q.data.generatedAt)}. StartOva does not adjust, estimate or fill in reported figures. Anything not published is shown as not reported.</p>}
    </div>
  );
}
