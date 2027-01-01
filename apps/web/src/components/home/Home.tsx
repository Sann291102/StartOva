'use client';

import { useEffect, useMemo, useState } from 'react';
import { BreadthBar, Change, RankedBars, Section, Skeleton, TileMap, UiLink, Unavailable, buttonClasses, cn, mapFill } from '@startova/ui';
import { mapStocks } from '@/components/markets/MarketsMap';
import { StockCard } from '@/components/markets/StockCard';
import { tradeHref } from '@/components/markets/StockName';
import { LearningIcon, MarketsIcon, TradeIcon } from '@/components/shell/icons';
import { fmt, inr } from '@/lib/format';
import { usePrices } from '@/lib/hooks/usePrices';
import { usePhone } from '@/lib/hooks/usePhone';
import { displayLabels } from '@/lib/markets/displayLabel';
import { withToday } from '@/lib/markets/candles';
import { daySides, type Sides } from '@/lib/markets/daily';
import { breadthOf, fmtAsOfIst, latestUpdate, rankSectors } from '@/lib/markets/homeSummary';
import { eachOnce, known } from '@/lib/markets/stocks';
import { useDaily } from '@/lib/query/useDaily';
import { sectorTone, shutWords } from '@/lib/markets/tone';
import { useMoment } from '@/lib/markets/useMoment';
import { usePortfolioSummary } from '@/lib/query/usePortfolio';
import { useSessionStore } from '@/lib/store/sessionStore';
import { HomeChart } from './HomeChart';
import { Money } from '@/components/account/parts';
import { ContinueLearning, HomeNews, HomeSectors, HomeWatchlist, More, Movers, OtherMarkets, PaperAccount, TodaysTrades, useMapData, useNextLesson } from './HomeParts';
import { MiniCandles } from './MiniCandles';
import { HOME_INDICES, useDailyCandles, useFirstDay, useSignedInNow } from './useHome';

/** The page `/dashboard`: boards "Main", "Home-First-Day" and "Phone-Home". */
export function Home() {
  const phone = usePhone();
  const first = useFirstDay();
  if (first === null) return <Skeleton className="m-5 h-[420px]" />;
  return (
    <div className="px-5 pb-12 max-[760px]:px-4">
      <LateNote />
      {first ? <FirstDay phone={phone} /> : phone ? <PhoneHome /> : <DeskHome />}
    </div>
  );
}

/** Late prices are said in a sentence. Live ones need none: the price line names the source. */
function LateNote() {
  const labels = displayLabels(usePrices().display);
  return labels.delayed ? <p role="status" data-testid="home-display-source" className="mt-3 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">{labels.sentence}</p> : null;
}

function useMarketWords() {
  const { quotes, status, display } = usePrices();
  const labels = displayLabels(display);
  const at = status === 'live' || status === 'closed' ? latestUpdate(quotes) : null;
  const state = status === 'live' ? 'Market open' : status === 'closed' ? 'Market closed' : status === 'loading' ? 'Loading prices' : labels.warmingUp ? 'Delayed prices are starting' : 'Live prices are unavailable right now';
  return { state, at, status, vix: status === 'unreachable' ? undefined : quotes?.find((q) => q.symbol === 'INDIAVIX') };
}

/** By the clock of India, after the page has loaded: the server does not know the visitor. */
function useGreeting(): string {
  const [greeting, setGreeting] = useState('Welcome');
  useEffect(() => {
    const hour = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }));
    setGreeting(hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening');
  }, []);
  return greeting;
}
const useFirstName = () => useSessionStore((s) => s.user?.firstName?.trim() || null);

/** One index, small: the same days as the daily chart below, with the candle of today. It opens the index in Trade. */
function IndexCard({ symbol, name }: { symbol: string; name: string }) {
  const { quotes, status } = usePrices();
  const candles = useDailyCandles(symbol);
  const q = status === 'unreachable' ? undefined : quotes?.find((x) => x.symbol === symbol);
  // The quote is a new object with every message; only these change the candle of today.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const days = useMemo(() => withToday(candles.data ?? [], q), [candles.data, q?.ltp, q?.open, q?.high, q?.low, q?.marketStatus]);
  return (
    <UiLink href={tradeHref(symbol)} className="block min-w-0 rounded-card border border-border bg-card px-2.5 pb-1.5 pt-2.5 text-left text-text hover:border-accent hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      <span className="flex items-baseline justify-between gap-2 pb-1.5 text-[13px]">
        <b className="text-[14px]">{name}</b>
        {known(q?.ltp) ? <span className="tabular-nums">{fmt(q.ltp)}</span> : status === 'loading' ? <Skeleton className="h-4 w-16" /> : <span>No price</span>}
        <Change value={known(q?.ltp) ? q.changePct : null} missing="" />
      </span>
      {days.length > 1 ? <MiniCandles candles={days} name={name} /> : candles.isPending ? <Skeleton className="aspect-[320/118] w-full" /> : <span className="grid aspect-[320/118] place-items-center text-[12px] text-muted">No price history right now</span>}
    </UiLink>
  );
}

/** As many tiles as the place on Home holds, each with its name. The map has the rest. */
const ON_HOME = 36;

function DeskHome() {
  const { state, at, status, vix } = useMarketWords();
  const greeting = useGreeting();
  const name = useFirstName();
  const [index, setIndex] = useState<(typeof HOME_INDICES)[number]>(HOME_INDICES[0]);
  const [open, setOpen] = useState<string | null>(null);
  const { stocks, sectorOf, loading } = useMapData();
  const live = status === 'live' || status === 'closed';
  const breadth = live ? breadthOf(stocks) : null;
  const { names, has, day } = useDaily();
  const sides = useMemo(() => (live && has ? daySides(stocks, names) : null), [live, has, stocks, names]);
  const moment = useMoment();
  const tiles = useMemo(() => mapStocks(stocks, sectorOf, moment).sort((a, b) => b.size - a.size).slice(0, ON_HOME), [stocks, sectorOf, moment]);
  const heads = useMemo(() => [{ name: 'Most traded', text: `${tiles.length} of ${stocks.length} F&O stocks`, stocks: tiles }], [tiles, stocks.length]);
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-1 pb-3 pt-3.5">
        <h1 className="text-[20px] font-bold leading-7 text-text">{greeting}{name ? `, ${name}` : ''}</h1>
        <p className="text-[13px] text-muted" data-testid="home-market-state">{state}.{at && ` Prices ${status === 'live' ? 'of' : 'are from'} ${fmtAsOfIst(at)}.`}</p>
        {known(vix?.ltp) && <p className="ml-auto text-[12px]">India VIX <b className="tabular-nums">{fmt(vix.ltp)}</b> <Change value={vix.changePct} /></p>}
      </header>
      {status === 'unreachable' && <p role="status" data-testid="feed-unavailable" className="mb-3 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">Live prices are unavailable right now. Names are shown without prices; nothing is estimated.</p>}

      <div role="region" aria-label="Index overview" className="grid grid-cols-4 gap-2.5 max-[1000px]:grid-cols-2">
        {HOME_INDICES.map((i) => <IndexCard key={i.symbol} {...i} />)}
      </div>
      <div className={cn('mt-2.5 grid gap-2.5', sides && 'grid-cols-4 max-[1000px]:grid-cols-2')}>
      <div className="rounded-card border border-border bg-card px-3 py-2.5" data-testid="home-breadth">
        {breadth ? <BreadthBar up={breadth.up} unchanged={breadth.unchanged} down={breadth.down} group={`${breadth.counted} F&O stocks`} /> : <p className="text-[13px] text-muted">How many stocks rose is known when prices are there.</p>}
      </div>
      {sides && <SideBar left="New high" middle="52 weeks" right="New low" of={sides.highs} none="No new high or low today" />}
      {sides && <SideBar left="Above" middle="50-day average" right="Below" of={sides.sma50} none="Too few stored days" />}
      {sides && <SideBar left="Above" middle="200-day average" right="Below" of={sides.sma200} none="Too few stored days" />}
      </div>
      {breadth && <p className="pt-2 text-[12px] text-muted">{breadth.counted} F&O stocks with a price today.{sides && day && ` 52 weeks and averages are from daily candles up to ${new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' })}.`}</p>}

      <div className="grid grid-cols-[1fr_1fr_1.36fr] gap-6 pt-3 max-[1300px]:grid-cols-2">
        <Movers />
        <section aria-labelledby="home-map" className="min-w-0 max-[1300px]:col-span-2">
          <div className="flex items-center justify-between pb-1.5"><h2 id="home-map" className="text-[14px] font-semibold">F&O stocks, today</h2><More href="/markets/map">Open map</More></div>
          {live && loading ? <Skeleton className="h-[306px] w-full" /> : live && tiles.length > 0 ? <TileMap compact groups={heads} label="Most traded F&O stocks" onOpen={setOpen} /> : status === 'loading' ? <Skeleton className="h-[306px] w-full" /> : <Unavailable reason="There is no map without live prices." />}
          {live && tiles.length > 0 && !moment.open && <p className="pt-1.5 text-[12px] text-muted">{shutWords(moment)}</p>}
        </section>
      </div>

      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 pt-5 max-[1000px]:grid-cols-1">
        <HomeChart symbol={index.symbol} name={index.name} onIndex={(symbol) => setIndex(HOME_INDICES.find((i) => i.symbol === symbol)!)} />
        <HomeWatchlist />
      </div>
      <div className="grid grid-cols-3 gap-x-8 gap-y-5 pt-5 max-[1100px]:grid-cols-1">
        <HomeNews />
        <HomeSectors />
        <OtherMarkets />
        <TodaysTrades />
        <PaperAccount />
        <ContinueLearning />
      </div>
      <StockCard symbol={open} quote={stocks.find((q) => q.symbol === open)} sector={open ? sectorOf[open] : undefined} onClose={() => setOpen(null)} />
    </>
  );
}

function PhoneHome() {
  const { state, at, status } = useMarketWords();
  const { quotes, sectors, stocks } = usePrices();
  const account = usePortfolioSummary(useSignedInNow());
  const live = status === 'live' || status === 'closed';
  const ranking = rankSectors(live ? sectors : null, live ? stocks : null);
  const most = eachOnce(live ? stocks : null).filter((q) => known(q.changePct)).sort((a, b) => Math.abs(b.changePct!) - Math.abs(a.changePct!)).slice(0, 3);
  const line = 'flex min-h-[52px] items-center justify-between gap-3 border-b border-border text-text';
  const two = (name: string, under: string, price: number | null | undefined, change: number | null | undefined, href: string) => (
    <li key={name}><UiLink href={href} className={line}>
      <span className="min-w-0"><b className="block text-[14px]">{name}</b><span className="block truncate text-[12px] text-muted">{under}</span></span>
      <span className="shrink-0 text-right"><b className="block text-[14px] tabular-nums">{known(price) ? fmt(price) : 'No price'}</b><Change value={known(price) ? change : null} missing="" className="block text-[12px]" /></span>
    </UiLink></li>
  );
  const index = (symbol: string) => (live ? quotes?.find((q) => q.symbol === symbol) : undefined);
  return (
    <>
      <header className="pb-1 pt-3.5"><h1 className="text-[20px] font-bold leading-7">{state}</h1>{at && <p className="text-[12px] text-muted" data-testid="home-market-state">Prices {status === 'live' ? 'of' : 'are from'} {fmtAsOfIst(at)}</p>}</header>
      <ul aria-label="Index overview">{HOME_INDICES.slice(0, 2).map((i) => two(i.name, 'Index', index(i.symbol)?.ltp, index(i.symbol)?.changePct, tradeHref(i.symbol)))}</ul>
      <section aria-labelledby="phone-sectors" className="pt-4">
        <div className="flex items-center justify-between pb-2"><h2 id="phone-sectors" className="text-[14px] font-semibold">Today by sector</h2><UiLink href="/markets/map" className="text-[14px] text-accent">Open map</UiLink></div>
        <ul className="grid grid-cols-4 gap-0.5">
          {ranking.rows.map((r) => <li key={r.key}><UiLink href={r.href} className={`relative flex min-h-[53px] flex-col items-center justify-center px-1 text-center text-[12px] ${known(r.changePct) ? 'text-fill-on' : 'border border-dashed border-border2 text-text'}`}><SectorFill change={r.changePct} /><span className="relative line-clamp-1">{r.name}</span><b className="relative tabular-nums">{known(r.changePct) ? `${r.changePct > 0 ? '+' : r.changePct < 0 ? '−' : ''}${Math.abs(r.changePct).toFixed(2)}%` : 'No price'}</b></UiLink></li>)}
        </ul>
      </section>
      <section aria-labelledby="phone-moving" className="pt-4"><h2 id="phone-moving" className="text-[14px] font-semibold">Moving most</h2>
        {most.length ? <ul>{most.map((q) => two(q.symbol, q.displayName, q.ltp, q.changePct, tradeHref(q.symbol)))}</ul> : <p className="py-2 text-[13px] text-muted">Known when prices are there.</p>}
      </section>
      <section aria-labelledby="phone-account" className="pt-4"><h2 id="phone-account" className="text-[14px] font-semibold">My paper account</h2>
        {account.data ? (
          <UiLink href="/portfolio" className={line}>
            <span><b className="block text-[14px] tabular-nums">{inr(account.data.netWorth)}</b><span className="block text-[12px] text-muted">{account.data.openPositionsCount === 1 ? '1 position open' : `${account.data.openPositionsCount} positions open`}</span></span>
            <span className="text-right text-[14px]"><Money value={account.data.dailyPnl} /><span className="block text-[12px]">Today</span></span>
          </UiLink>
        ) : account.isError ? <Unavailable reason="Your account cannot be loaded right now." onRetry={() => void account.refetch()} busy={account.isFetching} className="py-2" /> : <Skeleton className="my-2 h-10" />}
      </section>
    </>
  );
}

/** The colour behind a sector tile, the same seven steps as the map. */
function SectorFill({ change }: { change: number | null }) {
  const tone = sectorTone(change, useMoment());
  return <span aria-hidden="true" className="absolute inset-0" style={{ background: mapFill(tone.step, tone.why === 'stale') }} />;
}

/** The first visit: where to begin, instead of empty tables. */
function FirstDay({ phone }: { phone: boolean }) {
  const name = useFirstName();
  const account = usePortfolioSummary(useSignedInNow());
  const { stocks, status } = usePrices();
  const { lesson } = useNextLesson();
  const all = eachOnce(stocks);
  const most = all.filter((q) => known(q.changePct)).sort((a, b) => Math.abs(b.changePct!) - Math.abs(a.changePct!)).slice(0, 6);
  const step = (Icon: typeof TradeIcon, title: string, text: string, href: string, action: string, main = false) => (
    <li className="rounded-card border border-border bg-card p-[18px]">
      <h2 className="flex items-center gap-2.5 text-[15px] font-bold"><span className="grid h-9 w-9 place-items-center rounded-control bg-accent-bg text-accent"><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>{title}</h2>
      <p className="py-2.5 text-[13px] text-muted">{text}</p>
      <UiLink href={href} className={buttonClasses({ variant: main ? 'primary' : 'outline' })}>{action}</UiLink>
    </li>
  );
  return (
    <>
      <header className="pb-5 pt-7">
        <h1 className="text-[28px] font-bold leading-9 max-[760px]:text-[22px] max-[760px]:leading-7">Welcome{name ? `, ${name}` : ''}. Your paper account is ready.</h1>
        <p className="pt-1.5 text-[15px]">{account.data && `You have ${inr(account.data.availableBalance)} of practice money. `}Nothing here can touch real money.</p>
      </header>
      <ul className="grid grid-cols-3 gap-3 max-[1000px]:grid-cols-1">
        {step(LearningIcon, lesson?.title ?? 'Start with a lesson', lesson ? `${lesson.minutes} minutes, with a short quiz` : 'Short lessons with a quiz', lesson ? `/learning/lessons/${lesson.id}` : '/learning', 'Start the lesson', true)}
        {step(MarketsIcon, 'Watch a few stocks', all.length ? `Pick from ${all.length} F&O stocks` : 'Pick from the F&O stocks', '/markets/watchlists', 'Make a list')}
        {step(TradeIcon, 'Place your first paper order', 'You set your own limits first', '/trade', 'Open Trade')}
      </ul>
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 pt-5 max-[1000px]:grid-cols-1">
        {!phone && <HomeChart symbol="NIFTY" name="NIFTY 50" small />}
        <Section title="Moving most" actions={<More href="/markets">Markets</More>}>
          {most.length ? <RankedBars label="Stocks that moved most today" rows={most.map((q) => ({ key: q.symbol, label: q.symbol, value: q.changePct, href: tradeHref(q.symbol) }))} /> : <p className="text-[13px] text-muted">{status === 'loading' ? 'Loading prices…' : 'Known when prices are there.'}</p>}
        </Section>
      </div>
      <div className="grid grid-cols-3 gap-x-8 gap-y-5 pt-5 max-[1100px]:grid-cols-1">
        <HomeWatchlist />
        <TodaysTrades />
        <HomeNews lines={4} />
      </div>
    </>
  );
}

/** Two sides of the F&O stocks, as shares and as numbers. */
function SideBar({ left, middle, right, of, none }: { left: string; middle: string; right: string; of: Sides; none: string }) {
  const all = of.up + of.down;
  const share = (n: number) => `${((n / all) * 100).toFixed(1)}%`;
  return (
    <div role="group" aria-label={`${left} and ${right.toLowerCase()}, ${middle}`} className="rounded-card border border-border bg-card px-3 py-2.5 text-[12px]">
      <div className="flex justify-between gap-2"><span>{left}</span><span className="text-muted">{middle}</span><span>{right}</span></div>
      {all === 0 ? <p className="pt-1 text-muted">{none}</p> : (
        <>
          <div className="flex justify-between py-1 tabular-nums"><span className="text-up-text">{share(of.up)} ({of.up})</span><span className="text-down-text">({of.down}) {share(of.down)}</span></div>
          <div aria-hidden="true" className="flex h-1 gap-0.5">{of.up > 0 && <span className="bg-up" style={{ flex: of.up }} />}{of.down > 0 && <span className="bg-down" style={{ flex: of.down }} />}</div>
        </>
      )}
    </div>
  );
}
