'use client';

import { useQuery } from '@tanstack/react-query';
import { Change, DataTable, KeyValue, RankedBars, Section, Skeleton, UiLink, Unavailable, buttonClasses, cn, type DataColumn } from '@startova/ui';
import { DayLine } from '@/components/markets/DayLine';
import { StockName, tradeHref } from '@/components/markets/StockName';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fetchCryptoQuotes, fetchFxQuotes } from '@/lib/externalMarkets';
import { fmt, inr } from '@/lib/format';
import { usePrices } from '@/lib/hooks/usePrices';
import { usePaths } from '@/lib/learning-v2/api';
import { contractHref, contractName } from '@/lib/markets/contracts';
import { rankSectors } from '@/lib/markets/homeSummary';
import { volumeTimes } from '@/lib/markets/daily';
import { eachOnce, known, valueCr } from '@/lib/markets/stocks';
import { useFreshness } from '@/lib/markets/useFreshness';
import { useNamesIn } from '@/lib/markets/useNamesIn';
import { newsTime } from '@/lib/news';
import { fetchTradeHistory } from '@/lib/oms';
import { qk } from '@/lib/query/keys';
import { LIVE_POLL_MS, liveQueryOptions } from '@/lib/query/live';
import { useDaily } from '@/lib/query/useDaily';
import { useNews } from '@/lib/query/useNews';
import { usePortfolioSummary, usePositions } from '@/lib/query/usePortfolio';
import { useSectors } from '@/lib/query/useSectors';
import { useWatchlists } from '@/lib/query/useWatchlists';
import { COMMODITIES } from '@/lib/reference/instruments';
import { Money } from '@/components/account/parts';
import { useDisciplineStore } from '@/lib/store/disciplineStore';
import { begun, todayIst, useSignedInNow } from './useHome';

export const More = ({ href, children }: { href: string; children: string }) => <UiLink href={href} className="text-[12px] text-accent hover:underline">{children}</UiLink>;
const Wait = ({ lines = 5 }: { lines?: number }) => <div className="space-y-1.5" aria-hidden="true">{Array.from({ length: lines }, (_, i) => <Skeleton key={i} className="h-[26px] w-full" />)}</div>;

interface Mover { quote: DhanLiveQuote; list: string }
/** What moved most today. The last column only names the list a stock is on. */
export function Movers() {
  const { stocks, status } = usePrices();
  const { names } = useDaily();
  const fresh = useFreshness();
  const all = eachOnce(stocks);
  if (status === 'loading') return <Wait lines={10} />;
  if (status === 'unreachable') return <div className="col-span-2"><Unavailable reason="Live prices are unavailable right now, so nothing can be ranked." /></div>;
  const by = (list: string, of: (q: DhanLiveQuote) => number | null, n: number): Mover[] =>
    all.map((quote) => ({ quote, n: of(quote) })).filter((m): m is { quote: DhanLiveQuote; n: number } => known(m.n) && m.n > 0).sort((a, b) => b.n - a.n).slice(0, n).map(({ quote }) => ({ quote, list }));
  // Twice an ordinary day or more. Without the stored days there is no such list, and the losers fill the table.
  const unusual = by('Unusual volume', (q) => { const t = volumeTimes(q, names[q.symbol]); return t !== null && t >= 2 ? t : null; }, 3);
  const columns: DataColumn<Mover>[] = [
    { key: 'stock', label: 'Stock', cell: (m) => <StockName symbol={m.quote.symbol} quote={m.quote} fresh={fresh} /> },
    { key: 'last', label: 'Last', cell: (m) => (known(m.quote.ltp) ? fmt(m.quote.ltp) : 'No price') },
    { key: 'change', label: 'Change', cell: (m) => <Change value={m.quote.changePct} /> },
    { key: 'value', label: 'Value, Cr', cell: (m) => { const v = valueCr(m.quote); return v === null ? '–' : Math.round(v).toLocaleString('en-IN'); } },
    { key: 'list', label: 'List', align: 'left', cell: (m) => <span className="text-muted">{m.list}</span> },
  ];
  const table = (caption: string, rows: Mover[], none: string) => <DataTable caption={caption} columns={columns} rows={rows} rowKey={(m) => m.list + m.quote.symbol} empty={none} />;
  return (
    <>
      {table('Stocks that rose most, and those with the most money traded', [...by('Top gainers', (q) => q.changePct, 7), ...by('Most traded', valueCr, 3)], 'No stock is up today.')}
      {table(unusual.length > 0 ? 'Stocks that fell most, and those with unusual volume' : 'Stocks that fell most', [...by('Top losers', (q) => (known(q.changePct) ? -q.changePct : null), 10 - unusual.length), ...unusual], 'No stock is down today.')}
    </>
  );
}

/** The person's first list. It is edited in Markets. */
export function HomeWatchlist() {
  const { data, isPending, isError } = useWatchlists();
  const { quotes, stocks, etfs, commodities } = usePrices();
  const { names, has } = useDaily();
  const fresh = useFreshness();
  const list = data?.lists[0];
  const price = new Map([...(quotes ?? []), ...(stocks ?? []), ...(etfs ?? []), ...(commodities ?? [])].map((q) => [q.symbol, q]));
  return (
    <Section title={list?.name ?? 'My watchlist'} actions={<><More href="/markets/watchlists">Manage</More></>}>
      {isPending ? <Wait /> : isError ? <Unavailable reason="Your list cannot be loaded right now." /> : !list || list.items.length === 0 ? (
        <p className="text-[13px] text-muted">Empty. <UiLink href="/markets/watchlists" className="text-accent hover:underline">Add a stock</UiLink> and it appears here.</p>
      ) : (
        <ul aria-label={list.name}>
          {list.items.slice(0, 10).map((i) => {
            const q = i.contract ? undefined : price.get(i.symbol);
            return (
              <li key={i.id} className={cn('grid min-h-[30px] items-center gap-3 border-b border-border text-[13px]', has ? 'grid-cols-[minmax(0,1fr)_76px_auto_76px]' : 'grid-cols-[minmax(0,1fr)_auto_76px]')}>
                {i.contract ? <UiLink href={contractHref(i.symbol, i.contract)} className="truncate font-semibold hover:underline">{contractName(i.symbol, i.contract)}</UiLink> : <span className="truncate"><StockName symbol={i.symbol} quote={q} fresh={fresh} /></span>}
                {has && <span>{!i.contract && <DayLine closes={names[i.symbol]?.line} name={i.symbol} width={74} />}</span>}
                <span className="tabular-nums">{known(q?.ltp) ? fmt(q.ltp) : i.contract ? 'On its chart' : 'No price'}</span>
                <Change value={q?.changePct} className="text-right" />
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/** Headlines, with the stock a headline names when it is certain. */
export function HomeNews({ lines = 8 }: { lines?: number }) {
  const { items, error, refetch } = useNews(lines);
  const { stocks } = usePrices();
  const all = eachOnce(stocks);
  const named = useNamesIn();
  return (
    <Section title="News" actions={<More href="/news">All news</More>}>
      {error ? <Unavailable reason="The news cannot be loaded right now." onRetry={refetch} /> : !items ? <Wait lines={lines} /> : items.length === 0 ? <p className="text-[13px] text-muted">No headlines right now.</p> : (
        <ul aria-label="Latest headlines">
          {items.map((n) => {
            const first = named(n.title)[0];
            const q = first ? all.find((s) => s.symbol === first) : undefined;
            return (
              <li key={n.id} className="grid min-h-[36px] grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-border text-[13px]">
                <time dateTime={n.publishedAt} className="text-[12px] text-muted">{newsTime(n.publishedAt)}</time>
                <UiLink href={`/news/story?id=${encodeURIComponent(n.id)}`} className="truncate text-text hover:underline">{n.title}</UiLink>
                {q ? <UiLink href={tradeHref(q.symbol)} className="text-[12px] hover:underline"><b>{q.symbol}</b> <Change value={q.changePct} /></UiLink> : <span />}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

export function HomeSectors() {
  const { sectors, stocks, status } = usePrices();
  const live = status === 'live' || status === 'closed';
  const ranking = rankSectors(live ? sectors : null, live ? stocks : null);
  return (
    <Section title="Sectors, today" meta={!live ? undefined : ranking.basis === 'index' ? 'Sector indices of NSE' : 'Average of a few stocks each'} actions={<More href="/markets/performance">Performance</More>}>
      <RankedBars label="Sectors, best first" rows={ranking.rows.map((r) => ({ key: r.key, label: r.name, value: r.changePct, href: r.href }))} />
    </Section>
  );
}

interface Other { key: string; name: string; last: string | null; changePct: number | null | undefined; href: string }
export function OtherMarkets() {
  const { commodities, status } = usePrices();
  const often = { staleTime: 60_000, refetchInterval: 60_000, retry: 1 };
  const forex = useQuery({ queryKey: ['markets', 'forex'], queryFn: () => fetchFxQuotes(), ...often });
  const crypto = useQuery({ queryKey: ['markets', 'crypto'], queryFn: () => fetchCryptoQuotes(), ...often });
  const live = status === 'live' || status === 'closed';
  const rows: Other[] = [
    ...COMMODITIES.slice(0, 4).map((c) => { const q = live ? commodities?.find((x) => x.symbol === c.symbol) : undefined; return { key: c.symbol, name: c.name, last: known(q?.ltp) ? fmt(q.ltp) : null, changePct: q?.changePct, href: tradeHref(c.symbol) }; }),
    ...['USD/INR', 'EUR/USD', 'GBP/USD'].map((s) => { const q = forex.isError ? undefined : forex.data?.find((x) => x.symbol === s); return { key: s, name: s, last: q ? q.ltp.toFixed(4) : null, changePct: q?.changePct, href: `/markets?cat=forex&pair=${encodeURIComponent(s)}` }; }),
    ...['BTCUSDT', 'ETHUSDT'].map((s) => { const q = crypto.isError ? undefined : crypto.data?.find((x) => x.symbol === s); return { key: s, name: s.replace('USDT', '/USD'), last: q ? q.ltp.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : null, changePct: q?.changePct, href: `/markets?cat=crypto&pair=${s}` }; }),
  ];
  return (
    <Section title="Commodities, currencies, crypto" actions={<More href="/markets?cat=commodities">All markets</More>}>
      <DataTable caption="Commodities, currencies, crypto" rowKey={(r) => r.key} rows={rows} columns={[
        { key: 'name', label: 'Name', cell: (r) => <UiLink href={r.href} className="hover:underline">{r.name}</UiLink> },
        { key: 'last', label: 'Last', cell: (r) => r.last ?? 'No price' },
        { key: 'change', label: 'Change', cell: (r) => <Change value={r.last === null ? null : r.changePct} /> },
      ]} />
    </Section>
  );
}

/** Closed today with their result, and what is still open. */
export function TodaysTrades() {
  const signedIn = useSignedInNow();
  const day = todayIst();
  const filters = { from: day, to: day, pageSize: 8 };
  const closed = useQuery({ queryKey: qk.tradeHistory.list(filters), queryFn: () => fetchTradeHistory(filters), ...liveQueryOptions({ intervalMs: LIVE_POLL_MS, enabled: signedIn }) });
  const positions = usePositions(signedIn);
  const rows = [
    ...(closed.data?.rows ?? []).map((t) => ({ key: t.id, name: t.displayName, side: t.side, price: t.entryPrice, result: <Money value={t.netPnl} digits={2} /> })),
    ...(positions.data ?? []).filter((p) => p.positionStatus === 'OPEN').map((p) => ({ key: p.id, name: p.displayName, side: p.quantity > 0 ? 'BUY' : 'SELL', price: p.avgPrice, result: 'Open' as const })),
  ].slice(0, 8);
  const failed = (closed.isError && !closed.data) || (positions.isError && !positions.data);
  return (
    <Section title="Today's trades" meta="Paper" actions={<More href="/portfolio">View all</More>}>
      {failed ? <Unavailable reason="Your trades cannot be loaded right now." onRetry={() => { void closed.refetch(); void positions.refetch(); }} busy={closed.isFetching || positions.isFetching} /> : !closed.data || positions.isPending ? <Wait lines={3} /> : (
        <DataTable caption="Paper trades of today and open positions" rows={rows} rowKey={(r) => r.key} empty={<span className="text-[13px] text-muted">None yet.</span>} columns={[
          { key: 'name', label: 'Contract', cell: (r) => <b className="font-semibold">{r.name}</b> },
          { key: 'side', label: 'Side', align: 'left', cell: (r) => (r.side === 'BUY' ? 'Buy' : 'Sell') },
          { key: 'price', label: 'Price', cell: (r) => fmt(r.price) },
          { key: 'result', label: 'Result', cell: (r) => r.result },
        ]} />
      )}
    </Section>
  );
}

export function PaperAccount() {
  const { data, isError, refetch, isFetching } = usePortfolioSummary(useSignedInNow());
  const session = useDisciplineStore((s) => s.today?.session ?? null);
  return (
    <Section title="Your paper account" actions={<More href="/portfolio">Open portfolio</More>}>
      {isError && !data ? <Unavailable reason="Your account cannot be loaded right now." onRetry={() => void refetch()} busy={isFetching} /> : !data ? <Wait lines={3} /> : (
        <KeyValue items={[
          { label: 'Value', value: inr(data.netWorth) },
          { label: 'Today', value: <Money value={data.dailyPnl} /> },
          ...(session ? [{ label: 'Trades used today', value: `${session.budget.tradesTaken} of ${session.maxTrades}` }] : []),
        ]} />
      )}
    </Section>
  );
}

/** The lesson the person is in, or the next one that is open to them. */
export function useNextLesson() {
  const paths = usePaths();
  const open = paths.data?.tracks.flatMap((t) => t.lessons).filter((l) => !l.locked) ?? [];
  const left = open.filter((l) => !l.status?.passed);
  return { paths, lesson: left.find((l) => begun(l.status)) ?? left[0] ?? null };
}

export function ContinueLearning() {
  const { paths, lesson } = useNextLesson();
  const progress = paths.data?.progress;
  return (
    <Section title="Continue learning" actions={<More href="/learning">All lessons</More>}>
      {paths.isError && !paths.data ? <Unavailable reason="Your lessons cannot be loaded right now." onRetry={() => void paths.refetch()} busy={paths.isFetching} /> : !paths.data ? <Wait lines={2} /> : !lesson ? <p className="text-[13px] text-muted">You have finished every lesson that is open to you.</p> : (
        <div className="flex flex-col items-start gap-2.5">
          <p className="text-[14px] text-text">{lesson.title}</p>
          <p className="text-[12px] text-muted">{lesson.minutes} minutes. {progress!.lessonsPassed} of {progress!.lessonsTotal} lessons done</p>
          <UiLink href={`/learning/lessons/${lesson.id}`} className={buttonClasses({ variant: 'outline' })}>{begun(lesson.status) ? 'Continue lesson' : 'Start the lesson'}</UiLink>
        </div>
      )}
    </Section>
  );
}

/** The map of Home and the sector tiles of a phone need the same. */
export function useMapData() {
  const { stocks } = usePrices();
  const { sectorOf, loading } = useSectors();
  return { stocks: eachOnce(stocks), sectorOf, loading };
}
