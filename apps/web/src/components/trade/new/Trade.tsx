'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { Button, Change, FreshnessStamp, LineIcon, SegmentedControl, Skeleton, Tag, UiLink, buttonClasses, cn } from '@startova/ui';
import { RulesLine } from '@/components/discipline/RulesLine';
import { AddToWatchlist } from '@/components/markets/AddToWatchlist';
import { SearchIcon } from '@/components/shell/icons';
import { useAccount } from '@/components/account/parts';
import { linesOf } from '@/lib/account/position';
import type { ChartPriceLine } from '@/lib/charts/types';
import { setAlertHref } from '@/lib/alerts';
import { fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePhone } from '@/lib/hooks/usePhone';
import type { Strategy } from '@/lib/learning/types';
import { useSessionStore } from '@/lib/store/sessionStore';
import { openTime, useWorkspaceStore } from '@/lib/store/workspaceStore';
import { TRADE_VIEWS, contractTitle, readTrade, type TradeView } from '@/lib/trade/address';
import { LAYOUTS, panelsAt, type Place, type TradePanel } from '@/lib/trade/layout';
import type { SetupRef } from '@/lib/trade/setup-ref';
import { offerSetup, type SetupHand } from '@/lib/trade/setupHand';
import { useSetup } from '@/lib/trade/useSetup';
import type { List } from './Blotter';
import { Chain } from './Chain';
import { Layouts, PanelBox, PlaceBox, useDragging } from './Places';
import { SidePart } from './SideParts';
import { Ticket } from './Ticket';
import { ContractFacts, Details, StrategyView, Technicals } from './Views';
import { useChain, useInstrument, type Instrument } from './useTrade';

// Every page fetches the page behind each link of the rail beforehand; these come with the open page.
const ChartPart = dynamic(() => import('./ChartPart').then((m) => m.ChartPart), { loading: () => <Skeleton className="h-[540px] w-full" /> });
const Blotter = dynamic(() => import('./Blotter').then((m) => m.Blotter), { loading: () => <Skeleton className="h-[180px] w-full" /> });
const Replay = dynamic(() => import('./Replay').then((m) => m.Replay), { loading: () => <Skeleton className="m-5 h-[520px]" /> });
const SeveralCharts = dynamic(() => import('./SeveralCharts').then((m) => m.SeveralCharts), { loading: () => <Skeleton className="m-5 h-[520px]" /> });
const ChartTools = dynamic(() => import('./ChartTools').then((m) => m.ChartTools), { loading: () => <Skeleton className="m-5 h-[520px]" /> });
const AgentSetup = dynamic(() => import('./AgentSetup').then((m) => m.AgentSetup), { loading: () => <Skeleton className="mt-3 h-[140px] w-full" /> });
/** Draws on the chart, so it comes with the chart. */
const DrawnSetup = dynamic(() => import('./DrawnSetup').then((m) => m.DrawnSetup), { ssr: false });
const YourPosition = dynamic(() => import('./YourPosition').then((m) => m.YourPosition));

/**
 * The page `/trade` (boards "Trade-Chart", "Trade-Technicals", "Trade-Option-Chain",
 * "Trade-Details", "Trade-Contract", "Trade-Strategy", "Trade-Layouts",
 * "Phone-Trade" and "Phone-Order"). What it shows stands in its address.
 */
export function Trade({ strategies }: { strategies: Strategy[] }) {
  const [params, set] = useAddress();
  const router = useRouter();
  const path = usePathname();
  const phone = usePhone();
  const address = useMemo(() => readTrade(params), [params]);
  const { symbol, view, contract, side, layouts } = address;
  const instrument = useInstrument(symbol);
  const { rows, spot } = useChain(symbol, contract?.expiry ?? null);
  const row = contract ? rows.find((r) => Math.abs(r.strike - contract.strike) < 0.001) : undefined;
  const leg = (contract?.type === 'CE' ? row?.call : row?.put) ?? null;
  const strategy = address.strategy ? (strategies.find((s) => s.id === address.strategy) ?? null) : null;
  const layout = useWorkspaceStore((s) => s.tradeLayout);
  const ask = useWorkspaceStore((s) => s.askAssistant);
  const context = useWorkspaceStore((s) => s.chartContext);
  const time = useWorkspaceStore(openTime);
  const select = useWorkspaceStore((s) => s.setSelectedSymbol);
  const [list, setList] = useState<List>('Positions');
  const lists = useRef<HTMLDivElement>(null);
  const dragging = useDragging();
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const account = useAccount(useSessionStore((s) => s.status === 'authenticated'));
  /** The name the order engine knows the open chart by. */
  const traded = contract ? contract.orderSymbol : symbol;
  const drawn = linesOf(account.open ?? [], account.orders.data, traded);
  // The same lines keep their identity, so the chart draws again only when one of them moved.
  const drawnKey = JSON.stringify(drawn);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines: ChartPriceLine[] = useMemo(() => drawn, [drawnKey]);
  const held = account.open?.some((p) => p.symbol === traded) ?? false;
  useEffect(() => select(symbol), [symbol, select]);

  // An agent's trade was opened: Tara draws its setup on this chart without being asked.
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  // A chart reached by the search or the chain names no trade, but an agent may hold what is on it.
  const agents = account.open?.find((p) => p.symbol === traded && p.agent)?.id ?? null;
  // It stays known after the agent closed it, so the box ends at the exit instead of running on.
  const [last, setLast] = useState<{ on: string; id: string } | null>(null);
  useEffect(() => { if (agents && traded) setLast({ on: traded, id: agents }); }, [agents, traded]);
  const wanted: SetupRef | null = address.setup ?? (last?.on === traded ? { kind: 'position', id: last.id } : null);
  const setup = useSetup(signedIn ? wanted : null);
  const found = setup.data?.status === 'ok' ? setup.data.setup : null;
  // Only on the chart of the thing that was traded: a link can name another one.
  const mine = found && (found.contract ? contract?.orderSymbol === found.contract.symbol : !contract && found.symbol === symbol) ? found : null;
  const setTime = useWorkspaceStore((s) => s.setChartTimeframe);
  const [timed, setTimed] = useState<string | null>(null);
  useEffect(() => { if (mine && timed !== mine.id) { setTime(mine.timeframe); setTimed(mine.id); } }, [mine, timed, setTime]);
  const series = useWorkspaceStore((s) => s.chartSeries?.seriesKey ?? null);
  const [again, setAgain] = useState(0);
  const drawnOn = contract ? `${symbol}|${contract.strike}-${contract.type}-${contract.expiryLabel}` : symbol;
  const redraw = () => {
    if (!mine) return;
    setTime(mine.timeframe);
    setAgain((n) => n + 1);
    document.querySelector('[data-testid="trade-chart"]')?.scrollIntoView({ block: 'nearest' });
  };
  // Tara asks the page for the trade on this chart: "draw the setup" does what the button does.
  const press = useRef(redraw);
  press.current = redraw;
  const named = wanted !== null, { isPending: waiting, isError: broken } = named ? setup : account.positions, reading = signedIn && waiting;
  useEffect(() => {
    const hand: SetupHand = mine ? { state: 'ready', setup: mine, draw: () => press.current() }
      : reading ? { state: 'loading' }
        : named && setup.data?.status === 'none' ? { state: 'none', text: setup.data.text }
          : broken ? { state: 'failed' } : { state: 'no_trade' };
    offerSetup(hand);
    return () => offerSetup(null);
  }, [mine, reading, named, broken, setup.data]);
  const story = wanted && signedIn ? <><DrawnSetup setup={mine && timed === mine.id ? mine : null} seriesKey={series?.startsWith(`${drawnOn}|`) ? series : null} again={again} /><AgentSetup query={setup} /></> : null;

  /** The form or the lists, shown although the chosen layout has them closed: somebody pressed for them. */
  const [extra, setExtra] = useState<{ orderTicket?: boolean; blotter?: boolean }>({});
  useEffect(() => setExtra({}), [layout.id]);
  /** Choosing a layout begins without a form somebody had asked for before. */
  const choose = (on: boolean) => { setExtra({}); set({ layouts: on ? '1' : null, action: null }, true); };
  const order = (s: 'buy' | 'sell') => {
    setExtra((x) => ({ ...x, orderTicket: true }));
    set({ action: s, ...(phone ? { order: '1' } : {}) }, phone);
  };
  const see = (l: List) => {
    setList(l);
    setExtra((x) => ({ ...x, blotter: true }));
    set({ order: null, action: null });
    // On a phone the list is on the page under the order; it is drawn first.
    requestAnimationFrame(() => requestAnimationFrame(() => { lists.current?.scrollIntoView({ block: 'nearest' }); }));
  };
  const open = (v: TradeView) => set({ view: v === 'charts' ? null : v, layouts: null }, true);

  // One form for one contract: another one starts empty.
  const ticketKey = `${symbol}|${contract?.orderSymbol ?? contract?.strike ?? ''}|${contract?.type ?? ''}`;
  const ticket = <Ticket key={ticketKey} instrument={instrument} contract={contract} contractPrice={leg?.price ?? null} firstSide={side} onSide={() => { setExtra((x) => ({ ...x, orderTicket: true })); set({ action: null }); }} onSee={see} page={phone} />;
  const chart = <ChartPart instrument={instrument} contract={contract} contractPrice={leg?.price ?? null} lines={lines} most={mine?.contract ? 430 : undefined} onOrder={order} compare={address.compare} tool={params.get('tool')} onCompare={(s) => set({ compare: s })} onTool={() => set({ tool: null })} bar={bar} onPage={(p) => set({ open: p, order: null, action: null }, true)} />;
  const chain = (short: boolean) => <Chain key={symbol} instrument={instrument} firstExpiry={contract?.expiry ?? params.get('expiry')} short={short} />;

  const panel = (kind: TradePanel): ReactNode => {
    if (kind === 'chart') return chart;
    if (kind === 'orderTicket') return ticket;
    if (kind === 'blotter') return <div ref={lists}><Blotter list={list} onList={setList} /></div>;
    if (kind === 'optionChain') return chain(true);
    return <SidePart kind={kind} symbol={symbol} />;
  };
  const place = (at: Exclude<Place, 'main'>, skip: TradePanel[] = []) => panelsAt(layout, at).filter((p) => !skip.includes(p.kind)).map((p) => <PanelBox key={p.kind} kind={p.kind} place={at}>{panel(p.kind)}</PanelBox>);

  const back = () => set({ open: null, tool: null }, true);
  if (address.page === 'replay') return <Replay instrument={instrument} onBack={back} onStock={(s) => set({ symbol: s, compare: null }, true)} />;
  if (address.page === 'several') return <SeveralCharts onBack={back} />;
  if (address.page === 'tools') return <ChartTools instrument={instrument} compare={address.compare} onCompare={(s) => set({ compare: s })} onBack={back} onTool={(tool) => set({ open: null, view: null, tool }, true)} />;

  if (phone && address.ordering) {
    return (
      <div className="flex min-h-full flex-col bg-bg px-4" data-testid="phone-order">
        <header className="flex items-center gap-2 py-3">
          <button type="button" aria-label="Back to the chart" onClick={() => router.back()} className="-ml-3 grid h-11 w-11 place-items-center rounded-control hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><LineIcon name="left" size={20} /></button>
          <h1 className="text-[18px] font-bold">Paper order</h1><Tag tone="amber" className="ml-auto">Paper</Tag>
        </header>
        <p className="flex items-center justify-between gap-3 pb-3 text-[14px]"><b className="truncate">{contract ? contractTitle(symbol, contract) : instrument.name}</b><span className="shrink-0 font-semibold tabular-nums">{contract ? (leg?.price != null ? fmt(leg.price) : 'No price') : instrument.price != null ? fmt(instrument.price) : 'No price'} <Change value={contract ? leg?.changePct : instrument.changePct} missing="" />{!contract && <FreshnessStamp {...instrument.fresh} className="ml-2 font-normal" />}</span></p>
        {ticket}
      </div>
    );
  }

  const views = TRADE_VIEWS;
  const tabs = <SegmentedControl label="Trade view" value={view} onChange={open} options={views} />;
  const layoutName = LAYOUTS.find((l) => l.id === layout.id)!.name;
  const closed = layout.panels.filter((p) => !p.open).length;
  const main = view === 'technicals' ? <Technicals symbol={symbol} /> : view === 'details' ? <Details instrument={instrument} /> : view === 'optionChain' ? chain(false) : null;

  let content: ReactNode;
  if (layouts) content = <Layouts onChosen={() => set({ layouts: null }, true)} />;
  else if (strategy) content = <StrategyView strategy={strategy} instrument={instrument} expiry={params.get('expiry')} onClose={<Button variant="outline" onClick={() => set({ strategy: null, expiry: null }, true)}>Close</Button>} />;
  else if (phone) {
    content = (
      <>
        {main ?? <>{chart}{story}<RulesLine className="mt-3" />{contract && <ContractFacts instrument={instrument} contract={contract} leg={leg} spot={spot ?? instrument.price} />}</>}
        <div ref={lists} className="pt-4"><Blotter list={list} onList={setList} lines /></div>
        <div className="flex flex-col gap-5 pt-5">{layout.panels.filter((p) => p.open && !['chart', 'orderTicket', 'blotter', 'optionChain'].includes(p.kind)).sort((a, b) => a.order - b.order).map((p) => <div key={p.kind}>{panel(p.kind)}</div>)}</div>
      </>
    );
  } else {
    // The option chain stands once on the page: as the view, or as a panel beside the chart.
    const isOpen = (kind: TradePanel) => layout.panels.some((p) => p.kind === kind && p.open);
    const right = place('right', view === 'optionChain' ? ['optionChain'] : []);
    if (!isOpen('orderTicket') && (extra.orderTicket || side)) right.unshift(<div key="ticket">{ticket}</div>);
    if (held && right.length > 0) {
      right.unshift(<YourPosition key="position" account={account} symbol={traded} onSetup={mine ? redraw : undefined} />);
    }
    const middle = place('middle', view === 'optionChain' ? ['optionChain'] : []);
    const below = place('below', view === 'optionChain' ? ['optionChain'] : []);
    if (!isOpen('blotter') && extra.blotter) below.unshift(<div key="blotter" ref={lists}><Blotter list={list} onList={setList} /></div>);
    const withChart = layout.panels.some((p) => p.kind === 'chart' && p.open);
    content = (
      <div className="flex gap-x-8 gap-y-6 max-[1000px]:flex-col">
        <div className="min-w-0 flex-1">
          <div className={cn(middle.length > 0 && 'grid grid-cols-2 gap-6 max-[1300px]:grid-cols-1')}>
            <div className="min-w-0">
              {main ?? (withChart || contract || story ? <>{chart}{story}{contract && <ContractFacts instrument={instrument} contract={contract} leg={leg} spot={spot ?? instrument.price} />}</> : <p className="py-6 text-[14px]">The chart is closed. <button type="button" onClick={() => choose(true)} className="text-accent hover:underline">Open it in Layout</button></p>)}
            </div>
            {(middle.length > 0 || dragging) && <PlaceBox place="middle" className={cn(middle.length === 0 && 'min-h-[120px] rounded-card border border-dashed border-border2')}>{middle}</PlaceBox>}
          </div>
          {(below.length > 0 || dragging) && <PlaceBox place="below" className={cn('mt-3', below.length === 0 && 'min-h-[80px] rounded-card border border-dashed border-border2')}>{below}</PlaceBox>}
        </div>
        {(right.length > 0 || dragging) && <div className="shrink-0 max-[1000px]:!w-full" style={{ width: layout.side }}><PlaceBox place="right" className={cn(right.length === 0 && 'min-h-[160px] rounded-card border border-dashed border-border2')}>{right}</PlaceBox></div>}
      </div>
    );
  }

  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24">
      <Head instrument={instrument} contractName={contract ? contractTitle(symbol, contract) : null} contractPrice={leg?.price ?? null} contractChange={leg?.changePct ?? null} back={contract && contract.expiry ? `${path}?${new URLSearchParams({ symbol, view: 'optionChain', expiry: contract.expiry })}` : contract ? `${path}?symbol=${encodeURIComponent(symbol)}` : null} phone={phone} />
      {!phone && <RulesLine className="mb-2" />}
      {!contract && !strategy && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border py-2">
          {tabs}
          <span className="ml-auto flex flex-wrap gap-2 max-[760px]:hidden">
            {!phone && !layouts && view === 'charts' && <span ref={setBar} className="flex gap-2 empty:hidden" />}
            <Button variant="outline" aria-pressed={layouts} onClick={() => choose(!layouts)}>Layout: {layoutName}</Button>
            <Button variant="outline" onClick={() => choose(true)}>Closed panels, {closed}</Button>
            {!layouts && view === 'charts' && <Button variant="outline" disabled={!context} onClick={() => ask(`What does this ${time} chart of ${symbol} show?`)}>Ask Tara about this chart</Button>}
          </span>
        </div>
      )}
      <div className={cn((contract || strategy) && 'border-t border-border pt-3')}>{content}</div>
      {phone && !layouts && !strategy && (
        <div className="fixed inset-x-0 bottom-[60px] z-30 grid grid-cols-2 gap-2 border-t border-border bg-card px-4 py-2" data-testid="phone-order-bar">
          {(['buy', 'sell'] as const).map((s) => <button key={s} type="button" onClick={() => order(s)} className={cn('min-h-[44px] rounded-control font-semibold text-on-side focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent', s === 'buy' ? 'bg-buy' : 'bg-sell')}>{s === 'buy' ? 'Buy on paper' : 'Sell on paper'}</button>)}
        </div>
      )}
    </div>
  );
}

function Head({ instrument, contractName, contractPrice, contractChange, back, phone }: { instrument: Instrument; contractName: string | null; contractPrice: number | null; contractChange: number | null; back: string | null; phone: boolean }) {
  const search = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const { name, symbol, venue, price, changePct, day, fresh } = instrument;
  if (contractName) {
    return (
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 py-2.5">
        {back && <UiLink href={back} className={buttonClasses({ variant: 'outline' })}>Back to chain</UiLink>}
        <h1 className="text-[20px] font-bold leading-7 max-[760px]:text-[18px]">{contractName}</h1>
        <b className="text-[20px] tabular-nums">{contractPrice != null ? fmt(contractPrice) : 'No live price'}</b>
        <Change value={contractPrice != null ? contractChange : null} missing="" />
      </header>
    );
  }
  const figures = [['Open', day.open], ['High', day.high], ['Low', day.low], ['Prev close', day.before]] as const;
  return (
    <header className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 pb-2 pt-2.5">
      <h1 className="text-[14px]">
        <button type="button" onClick={() => search(true)} aria-label={`${name}. Search another`} className={buttonClasses({ variant: 'outline', className: '!font-bold max-[760px]:!border-0 max-[760px]:!bg-transparent max-[760px]:!px-0 max-[760px]:!text-[20px]' })}>{name}{!phone && <SearchIcon className="h-4 w-4" aria-hidden="true" />}</button>
      </h1>
      {venue && <Tag className="max-[760px]:hidden">{venue}</Tag>}
      <b className="text-[20px] tabular-nums">{price != null ? fmt(price) : 'No price'}</b>
      <Change value={changePct} missing="" />
      <FreshnessStamp {...fresh} />
      <dl className="flex flex-wrap gap-x-3.5 gap-y-1 text-[14px] max-[760px]:hidden">
        {figures.map(([label, n]) => <div key={label} className="flex items-baseline gap-2.5"><dt className="text-[12px] text-muted">{label}</dt><dd className="tabular-nums">{n != null ? fmt(n) : '–'}</dd></div>)}
      </dl>
      <span className="ml-auto flex items-center gap-3 max-[760px]:hidden"><AddToWatchlist symbol={symbol} name={name} /><UiLink href={setAlertHref(symbol)} className={buttonClasses({ variant: 'outline' })}>Set alert</UiLink></span>
    </header>
  );
}
