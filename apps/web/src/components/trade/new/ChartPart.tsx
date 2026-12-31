'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import type { Vela } from '@luxalgo/vela';
import { Button, Dialog, FreshnessStamp, SegmentedControl, Skeleton, TextInput, Unavailable, cn } from '@startova/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { OpenInFootprints } from '@/components/intelligence/footprint/OpenInFootprints';
import { ChartSearch } from './ChartSearch';
import { useChartEvents, useChartStyle, useCompare } from './useChartExtras';
import type { ChartPriceLine } from '@/lib/charts/types';
import { CHART_TOOLS } from '@/lib/charts/vela/chartTools';
import { inGroups, useIndicators, type IndicatorInfo } from '@/lib/charts/vela/useIndicators';
import { fmt } from '@/lib/format';
import { useActiveChart } from '@/lib/hooks/useActiveChart';
import { useCandles } from '@/lib/hooks/useCandles';
import { useChartDrawings } from '@/lib/hooks/useChartDrawings';
import { useOptionCandles } from '@/lib/hooks/useOptionCandles';
import { usePhone } from '@/lib/hooks/usePhone';
import { useSessionStore } from '@/lib/store/sessionStore';
import { CHART_TIMEFRAMES, openTime, useWorkspaceStore } from '@/lib/store/workspaceStore';
import { useSettingsStore } from '@/lib/store/settingsStore';
import type { ChartPage, TradeContract } from '@/lib/trade/address';
import { TIMES, weekly } from '@/lib/trade/charts';
import type { Instrument } from './useTrade';

// They come with the open page, not with every page that has a link to this one.
const ChartMenu = dynamic(() => import('./ChartMenu').then((m) => m.ChartMenu));
const ChooseStock = dynamic(() => import('./ChooseStock').then((m) => m.ChooseStock));
const QUICK = [['volume', 'Volume'], ['vpvr', 'VPVR'], ['vwap', 'VWAP'], ['bollinger-bands', 'Bollinger'], ['supertrend', 'SuperTrend'], ['rsi', 'RSI'], ['macd', 'MACD'], ['average-true-range', 'ATR']] as const;
const FIRST = ['volume'];
/** The least height of the chart beside the menu, in pixels. */
const LEAST = 500;

/**
 * The chart of the page with its times, indicators and drawing tools (boards
 * "Trade-Chart", "Trade-Indicators" and "Trade-Contract"). It shows real candles
 * or says why there are none.
 */
export function ChartPart({ instrument, contract, contractPrice, lines, most, onOrder, compare: second = null, tool = null, onCompare, onTool, onPage, bar = null }: { instrument: Instrument; contract: TradeContract | null; contractPrice: number | null; lines?: ChartPriceLine[]; /** The most height it takes on the page, when another chart stands under it. */ most?: number; onOrder: (side: 'buy' | 'sell') => void; compare?: string | null; /** A drawing tool to take in hand when the chart is there. */ tool?: string | null; onCompare?: (symbol: string | null) => void; onTool?: (tool: null) => void; onPage?: (page: ChartPage) => void; /** Room in the row above, for what the row of the chart has no room for. */ bar?: HTMLElement | null }) {
  const phone = usePhone();
  const time = useWorkspaceStore(openTime);
  const setTime = useWorkspaceStore((s) => s.setChartTimeframe);
  const person = useSessionStore((s) => s.user?.id ?? 'local');
  const [full, setFull] = useState(false);
  const [tools, setTools] = useState(false);
  const [picking, setPicking] = useState(false);
  const [chart, setChart] = useState<Vela | null>(null);

  const { symbol } = instrument;
  const { interval, days, minutes } = TIMES[time];
  const own = useCandles(symbol, interval, days);
  const option = useOptionCandles(contract ? symbol : undefined, contract?.expiry ?? undefined, contract?.strike, contract?.type, interval, days);
  const read = contract ? option.candles : own.candles;
  const candles = useMemo(() => (read && time === '1W' ? weekly(read) : read), [read, time]);
  const known = useSessionStore((s) => s.status !== 'idle' && s.status !== 'loading');
  // Drawings belong to a person, so the chart waits until it is known who that is.
  const waiting = !known || (contract ? option.status : own.status) === 'loading';
  const price = contract ? contractPrice : instrument.price;
  const which = contract ? `${symbol}|${contract.strike}-${contract.type}-${contract.expiryLabel}` : symbol;
  const key = `${which}|${time}`;
  const name = contract ? `${symbol} ${contract.strike} ${contract.type}` : symbol;

  const drawings = useChartDrawings(key, candles, price);
  useActiveChart({ seriesKey: key, symbol: name, venue: instrument.venue, timeframe: time, surface: 'native', dataMode: price != null ? 'live' : 'historical', barCount: candles?.length ?? 0, drawable: !!candles?.length, fresh: instrument.fresh.state });
  const style = useChartStyle();
  const events = useSettingsStore((s) => s.prefs.charts.events);
  useChartEvents(chart, events && !contract ? symbol : null);
  const { compare, missing } = useCompare(contract ? null : second, time);
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    if (!chart || !tool) return;
    if (CHART_TOOLS.some((t) => t.id === tool)) chart.drawings.setTool(tool);
    onTool?.(null);
    // `onTool` only takes the word out of the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chart, tool]);
  const { all, on, toggle } = useIndicators(chart, person, which, FIRST);
  const volume = useMemo(() => !!candles?.some((c) => c.volume > 0), [candles]);
  const possible = new Set(all.map((i) => i.type));

  const [screen, setScreen] = useState(0);
  useEffect(() => {
    if (!full) return;
    const read = () => setScreen(window.innerHeight);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setFull(false); };
    read();
    window.addEventListener('resize', read);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('resize', read); window.removeEventListener('keydown', key); };
  }, [full]);
  // On the page the chart ends where the window ends, when the page is at its top.
  // Its place depends only on what stands above it, so measuring it settles at once.
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(LEAST);
  useEffect(() => {
    const el = box.current;
    if (!el || full || phone) return;
    const main = el.closest('main');
    const read = () => setRoom(Math.max(LEAST, Math.floor(window.innerHeight - el.getBoundingClientRect().top - (main?.scrollTop ?? 0) - 16)));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(main?.firstElementChild ?? document.body);
    window.addEventListener('resize', read);
    return () => { watch.disconnect(); window.removeEventListener('resize', read); };
  }, [full, phone]);
  const tall = full ? Math.max(280, screen - (phone ? 190 : 124)) : phone ? 330 : Math.min(room, most ?? room);
  const order = useCallback((side: 'buy' | 'sell') => { setFull(false); onOrder(side); }, [onOrder]);

  const times = <SegmentedControl label="Time of one candle" value={time} onChange={setTime} options={CHART_TIMEFRAMES.map((value) => ({ value, label: value }))} />;
  const indicators = <Button variant="outline" onClick={() => setPicking(true)} disabled={!chart || all.length === 0}>Indicators{all.length > 0 && `, ${all.length}`}</Button>;
  const screenButton = <Button variant="outline" aria-pressed={full} onClick={() => setFull(!full)}>{full ? 'Leave full screen' : 'Full screen'}</Button>;
  const menu = <ChartMenu chart={chart} name={name} time={time} onOpen={contract ? undefined : onPage} />;
  const footprints = <OpenInFootprints key={which} ask={contract ? (contract.expiry ? { symbol, expiry: contract.expiry, strike: contract.strike, side: contract.type } : null) : { symbol }} time={time} />;
  const above = full ? null : bar;
  const extras = !contract && onCompare && (
    <>
      <Button variant="outline" aria-pressed={!!second} disabled={!chart} onClick={() => (second ? onCompare(null) : setChoosing(true))} title={second ? 'Press to take it off the chart' : undefined}>{second ? `Compare: ${second} ×` : 'Compare'}</Button>
      <Button variant="outline" disabled={!chart} onClick={() => onPage?.('replay')}>Replay</Button>
    </>
  );
  return (
    <div className={cn(full && 'fixed inset-0 z-[90] overflow-auto bg-bg p-4')} data-testid="trade-chart">
      {full && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-2.5">
          <b className="text-[16px]">{name}</b>
          <span className="tabular-nums">{price != null ? fmt(price) : 'No price'}</span>
          {!contract && <FreshnessStamp {...instrument.fresh} />}
          {/* They open the order form with its size and its questions. Nothing is sent from here. */}
          <span className="ml-auto flex gap-2"><Button variant="outline" onClick={() => order('buy')}>Buy on paper</Button><Button variant="outline" onClick={() => order('sell')}>Sell on paper</Button></span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5 pb-2">
        {times}
        {!phone && (
          <>
            <div role="group" aria-label="Indicators" className="inline-flex max-w-full overflow-x-auto rounded-control border border-border2">
              {QUICK.map(([type, label]) => (
                <button key={type} type="button" aria-pressed={on.includes(type)} disabled={!possible.has(type)} title={possible.has(type) ? undefined : 'Not possible for this chart'} onClick={() => toggle(type)} className={cn('whitespace-nowrap border-r border-border2 px-[11px] py-1.5 text-[13px] last:border-r-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-55', on.includes(type) ? 'bg-accent-bg font-semibold text-accent' : 'text-text hover:bg-hover')}>
                  {label}
                </button>
              ))}
            </div>
            {indicators}
            {above ? createPortal(<>{footprints}{extras}{menu}</>, above) : <>{footprints}{extras}</>}
            <ChartSearch chart={chart} all={all} on={on} toggle={toggle} />
            <span className="ml-auto flex gap-1.5">{!above && menu}{screenButton}</span>
          </>
        )}
      </div>
      {second && <p role="status" className="pb-1.5 text-[12px] text-muted">{missing ? `There are no ${time} candles of ${second}.` : <>The scale is in percent: both start at 0% at the left edge. <b className="text-amber">{second}</b> is the line.</>}</p>}
      <div ref={box} style={{ minHeight: tall }}>
        {known && candles?.length ? (
          <ChartFrame
            // Another person is another chart: what is drawn is never saved for somebody else.
            key={person}
            candles={candles}
            height={tall}
            liveLast={price ?? undefined}
            fitKey={key}
            intervalMinutes={minutes}
            priceLines={lines}
            drawings={drawings}
            symbol={name}
            hasVolume={volume}
            priceStyle={style}
            compare={compare}
            sourceSymbol={contract ? undefined : symbol}
            showDrawingToolbar
            toolsOpen={phone ? tools : true}
            registerAssistantControl
            persistenceScope={person}
            persistenceKey={key}
            onChartReady={setChart}
            aria-label={`${name}, ${time} candles`}
          />
        ) : waiting ? <Skeleton className="w-full" ><span className="block" style={{ height: tall }} /></Skeleton> : (
          <div className="grid place-items-center rounded-card border border-border" style={{ height: tall }}>
            <Unavailable
              className="max-w-[420px] items-center p-4 text-center"
              reason={contract ? 'There is no chart for this contract.' : own.reason === 'api-unreachable' ? 'The chart cannot be loaded right now.' : 'There is no price history for this time.'}
              detail={contract ? 'The exchange sent no trades of it for this time. Nothing is drawn in its place.' : own.reason === 'api-unreachable' ? 'The source of the candles does not answer. Nothing is drawn in its place.' : `The source has no ${time} candles of ${symbol}. Another time may have some.`}
            />
          </div>
        )}
      </div>
      {phone && <div className="flex flex-wrap gap-2 pt-2.5">{footprints}{indicators}{extras}{menu}<Button variant="outline" aria-pressed={tools} onClick={() => setTools(!tools)} disabled={!chart}>{tools ? 'Close drawing' : 'Draw'}</Button>{screenButton}</div>}
      {onCompare && choosing && <ChooseStock open title={`Compare with ${name}`} action="Compare" not={symbol} onClose={() => setChoosing(false)} onChosen={onCompare} />}
      <Picker open={picking} onClose={() => setPicking(false)} all={all} on={on} toggle={toggle} person={person} />
    </div>
  );
}

const FAVOURITES = 'startova:trade:favourites:v1:';
function useFavourites(person: string) {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    try { const kept: unknown = JSON.parse(localStorage.getItem(FAVOURITES + person) ?? '[]'); setList(Array.isArray(kept) ? kept.filter((t): t is string => typeof t === 'string') : []); } catch { setList([]); }
  }, [person]);
  const toggle = (type: string) => {
    const next = list.includes(type) ? list.filter((t) => t !== type) : [...list, type];
    setList(next);
    try { localStorage.setItem(FAVOURITES + person, JSON.stringify(next)); } catch { /* kept until the page is closed */ }
  };
  return [list, toggle] as const;
}

const SHOWN = [{ value: 'all', label: 'All' }, { value: 'on', label: 'On the chart' }, { value: 'mine', label: 'My favourites' }] as const;
/** Board "Trade-Indicators": every indicator the chart has, by group. */
function Picker({ open, onClose, all, on, toggle, person }: { open: boolean; onClose: () => void; all: IndicatorInfo[]; on: string[]; toggle: (type: string) => void; person: string }) {
  const [words, setWords] = useState('');
  const [shown, setShown] = useState<(typeof SHOWN)[number]['value']>('all');
  const [mine, setMine] = useFavourites(person);
  const list = shown === 'on' ? all.filter((i) => on.includes(i.type)) : shown === 'mine' ? all.filter((i) => mine.includes(i.type)) : all;
  const groups = inGroups(list, words);
  return (
    <Dialog open={open} onClose={onClose} title={<>Indicators <span className="pl-1.5 text-[12px] font-normal text-muted">{all.length} available, {on.length} on the chart</span></>} className="!w-[min(calc(100vw-24px),1100px)]" actions={<Button variant="outline" onClick={onClose}>Close</Button>}>
      <TextInput type="search" autoFocus aria-label={`Search ${all.length} indicators`} placeholder={`Search ${all.length} indicators`} value={words} onChange={(e) => setWords(e.target.value)} />
      <SegmentedControl label="Which indicators" value={shown} onChange={setShown} options={SHOWN} className="self-start" />
      <div className="max-h-[min(56vh,520px)] overflow-y-auto" role="region" aria-label="Indicators" tabIndex={0}>
        {groups.length === 0 && <p className="py-4 text-[14px]">{words ? `No indicator matches “${words}”.` : shown === 'mine' ? 'Press the star of an indicator to keep it here.' : 'None yet.'}</p>}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-x-6 gap-y-4">
          {groups.map((g) => (
            <section key={g.name} aria-label={g.name}>
              <h3 className="pb-1.5 text-[14px] font-semibold">{g.name}</h3>
              <ul>
                {g.items.map((i) => (
                  <li key={i.type} className="flex min-h-[32px] items-center gap-1 text-[13px] max-[760px]:min-h-[44px]">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                      <input type="checkbox" checked={on.includes(i.type)} onChange={() => toggle(i.type)} className="h-4 w-4 shrink-0 accent-[var(--fill)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
                      <span className="truncate" title={i.title}>{i.title}</span>
                    </label>
                    <button type="button" aria-pressed={mine.includes(i.type)} aria-label={`${i.title} as a favourite`} onClick={() => setMine(i.type)} className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-tag hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', mine.includes(i.type) ? 'text-accent' : 'text-muted')}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill={mine.includes(i.type) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="M12 3.5l2.6 5.5 6 .8-4.400 4.200 1.100 6-5.300-2.900-5.300 2.900 1.100-6L3.400 9.800l6-.8z" /></svg>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
