'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, LineIcon, SegmentedControl, SelectInput, Skeleton, Tag, Unavailable, cn } from '@startova/ui';
import { FilterText } from '@/components/markets/FilterText';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePhone } from '@/lib/hooks/usePhone';
import { useIntelligenceAccess, usePipeline } from '@/lib/intelligence/api';
import { useIntelligenceLive, useLiveState } from '@/lib/intelligence/live';
import { matchStocks, sectorMoves, setupCounts } from '@/lib/intelligence/stage/filter';
import { missingHistory } from '@/lib/intelligence/stage/response';
import { useQuantBots } from '@/lib/intelligence/quantBots';
import { useCatalog } from '@/lib/query/useBilling';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { Footprint, FootprintTools } from '../footprint/Footprint';
import { useFootprintAccess, useFootprintOffered, useFootprintStatus } from '@/lib/intelligence/footprint/api';
import { readFootprintAddress } from '@/lib/intelligence/footprint/open';
import { Offer } from '../offer/Offer';
import { Agents } from './Agents';
import { Focus } from './Focus';
import { Stage } from './Stage';
import { StageList } from './StageList';
import { useStageDay } from './useStageDay';

/** These come when their tab is opened. */
const AgentsLocked = dynamic(() => import('./AgentsLocked').then((m) => m.AgentsLocked), { ssr: false, loading: () => <Skeleton className="h-[200px] w-full" /> });
const InstitutionalTraders = dynamic(() => import('./InstitutionalTraders').then((m) => m.InstitutionalTraders), { ssr: false, loading: () => <Skeleton className="h-[560px] w-full" /> });
/** Comes with the Agents view, and draws nothing where it is not open. */
const OwnAgents = dynamic(() => import('@/components/agents/OwnAgents').then((m) => m.OwnAgents), { ssr: false });
const QuantBots = dynamic(() => import('./QuantBots').then((m) => m.QuantBots), { ssr: false, loading: () => <Skeleton className="h-[560px] w-full" /> });
const Motion = dynamic(() => import('../motion/Motion').then((m) => m.Motion), { ssr: false, loading: () => <Skeleton className="h-[560px] w-full" /> });

/** A symbol in a link: the characters the API accepts for a record. */
const SYMBOL = /^[A-Z0-9&_-]{1,30}$/;
const VIEWS = [['stage', 'Stage'], ['list', 'List'], ['agents', 'Agents'], ['institutional', 'Institutional Traders'], ['footprint', 'Footprint'], ['motion', 'In motion']] as const;
type View = (typeof VIEWS)[number][0];
/** What opens from Gold up. */
const AGENT_VIEWS: ReadonlySet<View> = new Set<View>(['agents', 'institutional']);
const SHADE = 'startova.stage';

const hhmm = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : null);

/** Light or dark for the stage alone. It is a matter of this screen, so this browser keeps it. */
function useShade() {
  const [dark, setDark] = useState(false);
  useEffect(() => { try { setDark(localStorage.getItem(SHADE) === 'dark'); } catch { /* a closed store: light */ } }, []);
  const flip = () => setDark((d) => { try { localStorage.setItem(SHADE, d ? 'light' : 'dark'); } catch { /* it holds until the page is left */ } return !d; });
  return [dark, flip] as const;
}

/**
 * `/intelligence` (boards "Intelligence", "-Dark", "-List", "-Focus", "-Activity" and
 * "Phone-Intelligence"). The server decides who may see it, on every route; this
 * only draws the answer.
 */
export function Intelligence() {
  const status = useSessionStore((s) => s.status);
  const ready = status !== 'idle' && status !== 'loading';
  const access = useIntelligenceAccess(ready);
  if (!ready || access.isPending) return <Ground><Skeleton className="h-10 w-full" /><Skeleton className="mt-4 h-[520px] w-full" /></Ground>;
  if (access.isError) return <Ground testId="intel-access-unavailable"><h1 className="pb-3 text-[20px] font-bold">StartOva Intelligence</h1><Unavailable reason="Your access could not be checked right now." onRetry={() => void access.refetch()} busy={access.isFetching} /></Ground>;
  // Nobody has bought or been refused anything yet: show what it is, and what it costs.
  if (access.data.reason === 'no_sentinel') return <BeforeBuying />;
  if (!access.data.allowed) {
    return (
      <Ground testId="intel-locked" reason={access.data.reason}>
        <h1 className="text-[20px] font-bold">StartOva Intelligence</h1>
        <p className="max-w-[60ch] pb-4 pt-2 text-[14px]">Every F&amp;O stock of the day in one picture, what the agents saw on closed candles, and why. It explains the market; it never tells you what to buy or sell.</p>
        <p className="flex items-center gap-2 text-[14px] font-semibold"><LineIcon name="lock" /><span data-testid="intel-locked-reason">{access.data.text}</span></p>
      </Ground>
    );
  }
  return <Screen agents={access.data.agents} />;
}

/** Waits for one answer, so that the page never promises a screen and then takes it back. */
function BeforeBuying() {
  const footprint = useFootprintOffered();
  // The prices too: what is sold is the server's answer, and an earlier price must not stand there first.
  const catalog = useCatalog();
  return footprint.isPending || catalog.isPending ? <Ground><Skeleton className="h-10 w-full" /><Skeleton className="mt-4 h-[520px] w-full" /></Ground> : <Offer footprint={footprint.data?.offered === true} />;
}

function Ground({ children, testId, reason }: { children: ReactNode; testId?: string; reason?: string }) {
  return <div className="px-5 pb-10 pt-4 max-[760px]:px-4 max-[760px]:pb-24" data-testid={testId} data-reason={reason}>{children}</div>;
}

function Screen({ agents }: { /** The plan opens the agents. */ agents: boolean }) {
  const [params, set] = useAddress();
  const phone = usePhone();
  const [chosen, flip] = useShade();
  // In high contrast the stage is dark whatever was chosen, so there is nothing to choose.
  const contrast = useWorkspaceStore((s) => s.theme) === 'high-contrast';
  const dark = contrast || chosen;
  const [full, setFull] = useState(false);
  const [guide, setGuide] = useState(false);
  useIntelligenceLive(true);
  const live = useLiveState();
  const read = useStageDay(true);
  const pass = usePipeline().data;
  const { day, ok, res, q } = read;

  const asked = (params.get('symbol') ?? '').trim().toUpperCase();
  const symbol = SYMBOL.test(asked) ? asked : null;
  // Not every server records the footprint; without it the page has no such view, also for a link that names it.
  const footprint = useFootprintAccess(true);
  const views = VIEWS.filter(([v]) => v !== 'footprint' || footprint.data?.available);
  const view: View = views.find(([v]) => v === params.get('view'))?.[0] ?? 'stage';
  const query = params.get('q') ?? '';
  const side = params.get('side') === 'bull' ? 'bull' : params.get('side') === 'bear' ? 'bear' : null;
  const sector = params.get('sector');
  const setup = params.get('setup');
  const matched = useMemo(() => matchStocks(day.stocks, { query, side, sector, setup }), [day.stocks, query, side, sector, setup]);
  // The same stocks are the same set, so a new price alone draws nothing again.
  const names = matched && Array.from(matched).sort().join();
  const keep = useMemo(() => (names === null ? null : new Set(names ? names.split(',') : [])), [names]);
  const exact = query.trim().toUpperCase();
  const found = exact && day.stocks.some((s) => s.symbol === exact) ? exact : keep?.size === 1 ? Array.from(keep)[0]! : null;
  const sectors = useMemo(() => sectorMoves(day.stocks).map((s) => s.sector).sort(), [day.stocks]);
  const setups = useMemo(() => setupCounts(day.stocks), [day.stocks]);

  const open = (s: string) => { setFull(false); set({ symbol: s }, true); };
  // A line leads to its footprint. Where none is recorded there is no such view, and the record opens.
  const recorded = !!footprint.data?.available;
  const openLine = (s: string) => { if (!recorded) return open(s); setFull(false); set({ view: 'footprint', stock: s, symbol: null, key: null, time: null }, true); };
  const stockAsked = (params.get('stock') ?? '').trim().toUpperCase();
  const stock = SYMBOL.test(stockAsked) ? stockAsked : null;
  // Brought from a chart by "Open in Footprints".
  const openedKey = params.get('key'), openedTime = params.get('time');
  const opened = useMemo(() => readFootprintAddress(new URLSearchParams({ key: openedKey ?? '', time: openedTime ?? '' })), [openedKey, openedTime]);
  const clear = () => set({ q: null, side: null, sector: null, setup: null }, true);

  useEffect(() => {
    if (!full) return undefined;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape' && !guide) setFull(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [full, guide]);

  const shade = contrast ? null : <Button variant="outline" onClick={flip} data-testid="stage-shade">{dark ? 'Light stage' : 'Dark stage'}</Button>;
  const candle = useMemo(() => ok?.stocks.reduce<string | null>((n, s) => (s.history.status === 'ok' && (!n || s.history.lastClosedAt > n) ? s.history.lastClosedAt : n), null) ?? null, [ok]);
  const last = pass?.latest ?? null;
  const foot = (
    <>
      A spread of real moves, not a forecast. Paper only, no live broker orders.{!phone && <br />}{' '}
      <span data-testid="intel-live" data-status={live.status} data-feed={live.feed ?? ''}>
        {candle && `Last candle ${hhmm(new Date(Date.parse(candle) + 300_000).toISOString())} IST. `}
        {last && `Last pass ${PASS[last.status]}. `}
        {live.status === 'live' ? 'New reads arrive by themselves.' : live.status === 'polling' || live.status === 'reconnecting' ? 'New reads are fetched every minute.' : ''}
      </span>
    </>
  );

  let body: ReactNode;
  if (symbol) body = <Focus symbol={symbol} waiting={q.isPending} day={day} marketOpen={!!ok?.marketOpen} onBack={() => set({ symbol: null }, true)} onOpen={open} dark={shade} foot={foot} phone={phone} agents={agents} />;
  else if (!agents && AGENT_VIEWS.has(view)) body = <AgentsLocked />;
  else if (view === 'agents') body = <AgentsParts part={params.get('part')} onPart={(part) => set({ part }, true)}><Agents day={day} onOpen={open} /></AgentsParts>;
  else if (view === 'institutional') body = <InstitutionalTraders onOpen={open} />;
  else if (view === 'footprint') body = <Footprint key={opened?.key ?? stock ?? ''} shade={dark ? 'dark' : 'light'} phone={phone} stock={opened ? null : stock} opened={opened} onOpened={(key, time) => set({ key, time, stock: null }, true)} stocks={day.stocks} waiting={q.isPending} onAll={() => set({ stock: null, key: null, time: null }, true)} onOpen={open} />;
  else if (view === 'motion') body = <Motion phone={phone} dark={dark} onOpen={open} />;
  else if (params.get('view') === 'footprint' && footprint.isPending) body = <Skeleton className="h-[560px] w-full" />;
  else if (q.isPending) body = <Skeleton className="h-[560px] w-full" />;
  else if (!res) body = <Unavailable className="py-6" reason="The stage cannot be loaded right now. Nothing is drawn in its place." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  else if (res.status === 'disabled') body = <p className="py-6 text-[14px]" data-testid="intel-stage-disabled">The market is not shown here at the moment.</p>;
  else if (!ok || day.stocks.length === 0) body = <Unavailable className="py-6" reason="There are no prices for the stocks of the stage right now. Nothing is drawn in their place." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  else if (view === 'list') body = <StageList day={day} keep={keep} onOpen={open} phone={phone} />;
  else body = <Stage day={day} keep={keep} filter={[query, side, sector, setup].join('|')} found={found} dark={dark} guide={guide} onGuide={setGuide} onOpen={open} onLine={openLine} lineOpens={recorded ? 'footprint' : 'record'} fresh={ok.marketOpen && ok.sessionLive && live.feed !== 'stale' && live.feed !== 'unavailable' && !ok.stale} onClear={clear} foot={foot} phone={phone} />;

  const missing = missingHistory(res);
  const tools = !symbol && view !== 'agents' && view !== 'institutional' && view !== 'footprint' && view !== 'motion';
  return (
    <div data-testid="intel-screen" data-stage={dark ? 'dark' : 'light'} className={cn('stage flex min-h-[calc(100dvh-83px)] flex-col px-2 max-[760px]:px-4 max-[760px]:pb-32', full && 'fixed inset-0 z-40 overflow-auto')}>
      {!symbol && (
        <div className="flex flex-wrap items-center gap-[7px] pb-1 pt-1 min-[761px]:[&_input]:!min-h-[32px] min-[761px]:[&_input]:!py-0.5 min-[761px]:[&_select]:!min-h-[32px] min-[761px]:[&_select]:!py-0.5 [&_input]:!text-[13px] [&_select]:!text-[13px]">
          <h1 className="mr-1 text-[18px] font-bold leading-7">StartOva Intelligence</h1>
          <nav aria-label="View" data-view-tabs className="inline-flex overflow-hidden rounded-control border border-border2">
            {views.map(([v, label]) => (
              <a key={v} href={v === 'stage' ? '/intelligence' : `/intelligence?view=${v}`} aria-current={view === v ? 'page' : undefined} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); setGuide(false); set({ view: v === 'stage' ? null : v, stock: null, part: null, opening: null, key: null, time: null }, true); }} className="flex min-h-[32px] items-center border-r border-border2 px-3 text-[13px] last:border-r-0 hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">{!agents && AGENT_VIEWS.has(v) && <LineIcon name="lock" size={12} className="mr-1 inline-block" />}{label}{!agents && AGENT_VIEWS.has(v) && <span className="sr-only">, part of Gold</span>}</a>
            ))}
          </nav>
          {tools && (
            <>
              <FilterText aria-label={`Search ${day.stocks.length} stocks`} placeholder={`Search ${day.stocks.length} stocks`} value={query} onChange={(v) => set({ q: v || null })} className="!w-[160px] max-[760px]:!w-full" />
              <SegmentedControl label="Side" value={side ?? 'all'} onChange={(v) => set({ side: v === 'all' ? null : v }, true)} options={[{ value: 'all', label: 'All' }, { value: 'bull', label: 'Bullish' }, { value: 'bear', label: 'Bearish' }]} className="max-[760px]:hidden" />
              <SelectInput aria-label="Sector" value={sector ?? ''} onChange={(e) => set({ sector: e.target.value || null }, true)} className="!w-[136px] max-[760px]:!w-[calc(50%-4px)]"><option value="">All sectors</option>{sectors.map((s) => <option key={s}>{s}</option>)}{sector && !sectors.includes(sector) && <option>{sector}</option>}</SelectInput>
              <SelectInput aria-label="Setup" value={setup ?? ''} onChange={(e) => set({ setup: e.target.value || null }, true)} className="!w-[150px] max-[760px]:!w-[calc(50%-4px)]"><option value="">Any setup</option>{setups.map((s) => <option key={s.setup} value={s.setup}>{s.setup}, {s.count}</option>)}{setup && !setups.some((s) => s.setup === setup) && <option value={setup}>{setup}, 0</option>}</SelectInput>
              {(keep || query) && view === 'list' && <Button variant="ghost" onClick={clear}>Clear filters</Button>}
            </>
          )}
          {view === 'footprint' && <FootprintBar />}
          <span className={cn('flex gap-[7px]', view !== 'footprint' && 'ml-auto')}>
            {view === 'agents' && <OwnAgents />}
            {tools && view === 'stage' && <Button variant="outline" aria-expanded={guide} onClick={() => setGuide(!guide)}>{guide ? 'Close the guide' : 'How to read this'}</Button>}
            {!phone && <Button variant="outline" className="!px-2.5" aria-pressed={full} aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'} onClick={() => setFull(!full)}>{full ? <LineIcon name="close" /> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>}</Button>}
            {shade}
          </span>
        </div>
      )}
      {live.feed === 'stale' || live.feed === 'unavailable'
        ? <Word id="intel-feed-read-banner">{live.feed === 'stale' ? `The price feed did not answer just now. You see the prices read at ${hhmm(live.feedAsOf) ?? 'an earlier time'} IST until it does.` : 'The price feed does not answer. New prices come when it does; nothing is filled in meanwhile.'}</Word>
        : ok?.stale && <Word id="intel-feed-stale-banner">No stock has traded for a while although the market is open. The picture stands still and is not live.</Word>}
      {tools && missing && <Word id="intel-history-missing">{missing}</Word>}
      {body}
      {view === 'list' && tools && <p className="py-3 text-[12px] text-muted">{foot}</p>}
    </div>
  );
}

/** Overview, and the Quant bots where they are open to this account. */
function AgentsParts({ part, onPart, children }: { part: string | null; onPart: (part: string | null) => void; children: ReactNode }) {
  const q = useQuantBots(), asked = part === 'bots';
  if (!q.data) return asked && q.isPending ? <Skeleton className="h-[560px] w-full" /> : children;
  return (
    <>
      <div className="pt-2"><SegmentedControl label="Part of Agents" value={asked ? 'bots' : 'overview'} onChange={(v) => onPart(v === 'bots' ? 'bots' : null)} options={[{ value: 'overview', label: 'Overview' }, { value: 'bots', label: 'Quant bots' }]} /></div>
      {asked ? <QuantBots /> : children}
    </>
  );
}

function FootprintBar() {
  return <FootprintTools testData={!!useFootprintStatus().data?.testData} />;
}

const PASS = { running: 'is running', ok: 'ok', error: 'failed', credential: 'stopped: the market-data login has to be renewed', abandoned: 'was not finished' } as const;

const Word = ({ id, children }: { id: string; children: ReactNode }) => <p data-testid={id} role="status" className="mb-1.5 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber"><Tag tone="amber" className="mr-2">Not up to date</Tag>{children}</p>;
