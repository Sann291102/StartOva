'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog, LineIcon, SegmentedControl, SelectInput, Skeleton, Tag, TextInput, Unavailable, cn } from '@startova/ui';
import { VelaErrorBoundary } from '@/components/charts/vela/VelaErrorBoundary';
import { VELA_ATTRIBUTION_URL } from '@/lib/charts/vela/symbolSafety';
import { fmt } from '@/lib/format';
import { chartId, useFootprintBars, useFootprintCoverage, useFootprintSeries, useFootprintStatus, type FootprintChart as Choice, type FootprintMinutes, type FootprintStatus } from '@/lib/intelligence/footprint/api';
import { MINUTES, RATIOS, STEPS, chartsFor, chartsToShow, setFootprintPrefs, useFootprintPrefs } from '@/lib/intelligence/footprint/prefs';
import { compact, signed, type FootprintCandleBar, type FootprintSeriesBar } from '@/lib/intelligence/footprint/rows';
import type { StageBar, StageStock } from '@/lib/intelligence/stage/model';
import { useStageBarsRead } from '../new/useStageDay';
import { CandleCard, beside } from './CandleCard';

const keyParts = (key: string) => {
  const sep = key.indexOf(':');
  return sep < 0 ? { exchange: 'NSE' as const, symbol: key } : { exchange: key.slice(0, sep) as Instrument['exchange'], symbol: key.slice(sep + 1) };
};
const Chart = dynamic(() => import('./FootprintChart'), { ssr: false, loading: () => <Skeleton className="h-full w-full" /> });
type Instrument = FootprintStatus['instruments'][number];

const IST = 'Asia/Kolkata';
const clock = (ms: number, seconds = false) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), timeZone: IST });
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: IST });

/** Beside the view tabs (board "Intelligence-Footprint"): what the numbers are, and the two settings. */
export function FootprintTools({ testData }: { testData: boolean }) {
  const [open, setOpen] = useState(false);
  const { steps, ratio } = useFootprintPrefs();
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return undefined;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', away);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('pointerdown', away); };
  }, [open]);
  return (
    <>
      {testData && <Tag tone="accent" data-testid="fp-test-data">TEST DATA</Tag>}
      <Tag tone="amber" className="stage-amber" data-testid="fp-estimated" title="The exchange does not report which side started a trade. The side is worked out from the price and the quote.">Estimated</Tag>
      <span className="text-[13px] text-muted max-[1100px]:hidden">Who was more aggressive at each price: sold on the left, bought on the right.</span>
      <span ref={box} className="relative ml-auto">
        <Button variant="outline" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>Chart settings</Button>
        {open && (
          <div id={id} role="dialog" aria-label="Chart settings" className="absolute right-0 top-full z-30 mt-1.5 flex w-[min(310px,calc(100vw-32px))] flex-col gap-3.5 rounded-[8px] border border-border2 bg-card p-4 text-[13px] shadow-elev3">
            <label className="flex flex-col gap-1.5 text-muted">Row height
              <SelectInput value={steps ?? ''} onChange={(e) => setFootprintPrefs({ steps: e.target.value ? Number(e.target.value) : null })}><option value="">Automatic</option>{STEPS.map((s) => <option key={s} value={s}>{s} price {s === 1 ? 'step' : 'steps'}</option>)}</SelectInput>
              <span className="text-[12px]">Automatic keeps the rows readable for each stock.</span>
            </label>
            <label className="flex flex-col gap-1.5 text-muted">Imbalance ratio
              <SelectInput value={ratio} onChange={(e) => setFootprintPrefs({ ratio: Number(e.target.value) })}>{RATIOS.map((r) => <option key={r} value={r}>{r} times</option>)}</SelectInput>
              <span className="text-[12px]">A side is outlined when it is at least this many times the other side, one row away.</span>
            </label>
            <p className="text-[12px] text-muted">These settings hold for all four charts, on this browser.</p>
          </div>
        )}
      </span>
    </>
  );
}

interface Props {
  shade: string;
  phone: boolean;
  /** The stock whose line was pressed on the stage; null shows the person's own charts. */
  stock: string | null;
  stocks: readonly StageStock[];
  /** The stocks of the stage are still being read. */
  waiting: boolean;
  onAll: () => void;
  onOpen: (symbol: string) => void;
}

/**
 * `/intelligence?view=footprint`: four charts, or one of them alone. With `&stock=` it is that
 * stock and others of its sector, and the person's own four stay as they are. The server
 * decides who may see it.
 */
export function Footprint({ shade, phone, stock, stocks, waiting, onAll, onOpen }: Props) {
  const list = useFootprintStatus();
  const prefs = useFootprintPrefs();
  // Chosen once: the busiest of a sector changes all the time, and charts must not trade places.
  const [picked, setPicked] = useState<Choice[] | null>(null);
  const ready = stock !== null && !!list.data && !waiting;
  useEffect(() => { if (ready && !picked) setPicked(chartsFor(stock!, stocks, list.data!.instruments)); }, [ready, picked, stock, stocks, list.data]);
  const charts = stock === null ? chartsToShow(prefs.charts, list.data?.instruments ?? []) : picked ?? [];
  const known = useMemo(() => new Set(list.data?.instruments.map((i) => i.key)), [list.data]);
  const bars = useFootprintBars(charts.filter((c) => known.has(c.key)));
  const other = charts.filter((c) => !known.has(c.key)).map((c) => keyParts(c.key).symbol);
  const normal = useStageBarsRead(other, other.length > 0);
  const [alone, setAlone] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);

  if (list.isPending || (stock !== null && !!list.data && !picked)) return <Skeleton className="min-h-[560px] w-full flex-1" />;
  // The normal candles of a pressed stock come from the stage, so they are there without the recorder.
  if (!list.data || (stock === null && list.data.instruments.length === 0)) {
    return <Unavailable className="py-6" reason={list.data?.feed.state === 'unreachable' || !list.data ? 'The footprint recorder does not answer right now. Nothing is drawn in its place.' : 'No stock is recorded yet.'} onRetry={() => void list.refetch()} busy={list.isFetching} />;
  }
  // The newest answer knows the state best; a failed read keeps the charts and says that they stand still.
  const status = bars.data?.status ?? list.data;
  const { instruments } = list.data;
  const change = (at: number, next: Partial<Choice>) => {
    const changed = charts.map((c, i) => (i === at ? { ...c, ...next } : c));
    if (stock === null) setFootprintPrefs({ charts: changed }); else setPicked(changed);
  };
  const sector = stock === null ? null : stocks.find((s) => s.symbol === stock)?.sector ?? null;
  const one = phone ? Math.min(alone ?? 0, charts.length - 1) : alone;
  const shown = one === null ? charts.map((_, i) => i) : [one];

  return (
    <div data-testid="footprint" data-feed={status.feed.state} data-market={status.marketOpen ? 'open' : 'closed'} className="stage-amber flex flex-1 flex-col">
      {stock !== null && (
        <div className="flex flex-wrap items-center gap-2 pb-2 text-[13px]" data-testid="fp-of-stock" data-stock={stock}>
          <h2 className="mr-1 text-[15px] font-semibold">{stock}{sector && charts.length > 1 && <span className="font-normal text-muted"> with {charts.length - 1} more of {sector}</span>}</h2>
          <Button variant="outline" size="sm" onClick={() => onOpen(stock)}>Record of {stock}</Button>
          <Button variant="outline" size="sm" onClick={onAll}>My own charts</Button>
        </div>
      )}
      {phone && (
        <div role="group" aria-label="Your charts" className="grid grid-cols-4 gap-1.5 pb-2">
          {charts.map((c, i) => { const p = keyParts(c.key); return <button key={i} type="button" aria-pressed={i === one} onClick={() => setAlone(i)} className="min-h-[48px] min-w-0 rounded-control border border-border2 px-1 text-center text-[12px] leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><b className="block truncate">{p.symbol}</b>{p.exchange}</button>; })}
        </div>
      )}
      <div className={cn('grid min-h-0 flex-1 gap-2.5', one === null && charts.length > 1 ? 'grid-cols-2 max-[1000px]:grid-cols-1' : 'grid-cols-1')}>
        {shown.map((i) => {
          const c = charts[i]!, { exchange, symbol } = keyParts(c.key);
          const ins = instruments.find((x) => x.key === c.key) ?? { key: c.key, exchange, symbol, name: symbol, tickSize: 0.05, lastTradeAt: null };
          const plain = known.has(c.key) ? undefined : normal.waiting ? null : candlesOf(normal.bars.get(symbol));
          return <Tile key={`${i}|${chartId(c)}`} chart={c} instrument={ins} plain={plain} recorded={!known.has(c.key) ? NONE : bars.isPlaceholderData ? bars.data?.series[chartId(c)] : bars.data ? bars.data.series[chartId(c)] ?? [] : undefined} status={status} broken={bars.isError} steps={prefs.steps} ratio={prefs.ratio} shade={shade} phone={phone} alone={one !== null} onMinutes={(minutes) => change(i, { minutes })} onPick={() => setPicking(i)} onAlone={() => setAlone(alone === null ? i : null)} />;
        })}
      </div>
      <Legend ratio={prefs.ratio} />
      <Picker open={picking !== null} instruments={instruments} current={picking === null ? null : charts[picking]!.key} onClose={() => setPicking(null)} onPick={(key) => { change(picking!, { key }); setPicking(null); }} />
    </div>
  );
}

const NONE: FootprintSeriesBar[] = [];
/** The candles of the stage, in the shape of this view. The same list stays the same, so that a chart is not drawn again. */
const shapes = new WeakMap<readonly StageBar[], FootprintCandleBar[]>();
function candlesOf(bars: readonly StageBar[] | undefined): FootprintCandleBar[] {
  if (!bars) return NONE;
  const kept = shapes.get(bars) ?? bars.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }));
  shapes.set(bars, kept);
  return kept;
}

function Tile({ chart, instrument, plain: normal, recorded, status, broken, steps, ratio, shade, phone, alone, onMinutes, onPick, onAlone }: { chart: Choice; instrument: Instrument; /** Set for a stock that is not recorded: its normal candles, null while they are read. */ plain?: readonly FootprintCandleBar[] | null; recorded: FootprintSeriesBar[] | undefined; status: FootprintStatus; broken: boolean; steps: number | null; ratio: number; shade: string; phone: boolean; alone: boolean; onMinutes: (m: FootprintMinutes) => void; onPick: () => void; onAlone: () => void }) {
  const { bars, waiting } = useFootprintSeries(chart, recorded, normal);
  const unrecorded = normal !== undefined;
  const [rows, setRows] = useState(false);
  // Zoomed out, a click opens the footprint of that candle alone. Zoomed in, all of them are open.
  const [open, setOpen] = useState<number | null>(null);
  const mode = useCallback((all: boolean) => { setRows(all); if (all) setOpen(null); }, []);
  const card = useRef<HTMLDivElement>(null), hint = useRef<HTMLButtonElement>(null);
  const place = useCallback((x: number) => beside(card.current, x), []);
  const at = open === null ? -1 : bars.findIndex((b) => b.time === open);
  const last = recorded?.[recorded.length - 1], price = bars[bars.length - 1]?.close;
  const { symbol, exchange } = instrument;
  const sums = last?.rows.reduce((n, r) => ({ sold: n.sold + r[1], bought: n.bought + r[2] }), { sold: 0, bought: 0 });
  // Nothing recorded: the real candles of the last session stand there until the first footprint comes.
  const plain = !waiting && !last, newest = bars[bars.length - 1];
  const note = unrecorded ? { tag: status.feed.state === 'unreachable' ? 'No footprint now' : 'Not recorded', tone: 'plain' as const, text: null } : say(status, broken, last?.time);
  const bar = at < 0 ? null : bars[at]!;
  // Where the rows are on the chart itself, a card would only repeat them.
  const alreadyOpen = (b: FootprintSeriesBar | undefined) => rows && !!b?.rows.length;

  return (
    <section aria-label={`${symbol} on ${exchange}, ${chart.minutes} minute candles`} data-testid="fp-tile" data-key={chart.key} data-minutes={chart.minutes} data-rows={rows && !!recorded?.length} data-recorded={recorded?.length ?? 0} className="flex min-h-[320px] min-w-0 flex-col rounded-[8px] border border-border2 bg-card px-2 pb-1 pt-1.5 max-[760px]:min-h-[440px] max-[760px]:border-0 max-[760px]:px-0">
      <header className="flex flex-wrap items-center gap-2 pb-1 text-[13px] min-[1001px]:flex-nowrap">
        <Button variant="outline" className="!min-h-[30px] !px-2.5 !py-0 max-[760px]:!min-h-[44px]" onClick={onPick} aria-label={`Change the stock, now ${symbol} on ${exchange}`}><b>{symbol}</b><span className="rounded-tag border border-current px-1 text-[12px] font-normal opacity-80">{exchange}</span></Button>
        {price !== undefined && <b className="tabular-nums" data-testid="fp-price">{fmt(price)}</b>}
        {(plain ? newest : !rows && !waiting) && <button ref={hint} type="button" data-testid="fp-hint" onClick={() => setOpen((last ?? newest!).time)} title="Open the newest candle" className="ml-auto min-w-0 truncate rounded-control px-1 text-[12px] text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">{phone ? 'Tap' : 'Click'} a candle{plain ? ' for its numbers' : ', or zoom in for all'}</button>}
        <span className={cn('whitespace-nowrap text-[12px] text-muted', (plain ? !newest : rows || waiting) && 'ml-auto')} data-testid="fp-state">
          {note?.tag ? <Tag tone={note.tone}>{note.tag}</Tag> : last ? `Live, ${clock(status.now, true)}` : 'Recording'}
        </span>
        {unrecorded ? <span className="whitespace-nowrap text-[12px] text-muted">5m</span> : <SegmentedControl label="Candle length" value={String(chart.minutes)} onChange={(v) => onMinutes(Number(v) as FootprintMinutes)} options={MINUTES.map((m) => ({ value: String(m), label: `${m}m` }))} className="[&_button]:!min-h-[28px] [&_button]:!px-2.5 [&_button]:!py-0 [&_button]:text-[12px] max-[760px]:[&_button]:!min-h-[44px]" />}
        {!phone && <Button variant="outline" className="!min-h-[30px] !px-2 !py-0" onClick={onAlone} aria-label={alone ? 'Show all four charts' : `Show ${symbol} on ${exchange} alone`} title={alone ? 'Show all four' : 'Show alone'}>{alone ? <LineIcon name="close" /> : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>}</Button>}
      </header>
      {note?.text && <p role="status" data-testid="fp-note" className={cn('mb-1 rounded-control px-2.5 py-1 text-[12.5px]', note.tone === 'amber' ? 'bg-amber-bg text-amber' : 'bg-hover')}>{note.text}</p>}
      {plain && newest && <p data-testid="fp-plain" className="mb-1 rounded-control bg-hover px-2.5 py-1 text-[12.5px]">{unrecorded ? `Normal candles of ${day(newest.time)}. ${status.feed.state === 'unreachable' ? 'The footprint recorder does not answer.' : `StartOva records no footprint of ${symbol}.`}` : `Normal candles of ${day(newest.time)}. No footprint was recorded then; it starts ${status.marketOpen ? 'with the next trade' : 'when the market opens'}.`}</p>}
      <div className="relative min-h-0 flex-1">
        {waiting ? <Skeleton className="absolute inset-0" />
          : !newest ? (
            <div data-testid="fp-empty" className="absolute inset-0 grid place-content-center justify-items-center gap-1.5 px-6 text-center">
              <b className="text-[16px]">No footprint for {symbol} yet</b>
              <p className="max-w-[44ch] text-[13px] text-muted">{unrecorded ? 'It is not recorded, and its normal candles cannot be read right now.' : <>{status.marketOpen ? 'The recording starts with the next trade.' : 'The recording starts when the market opens.'} Volume from before cannot be split into sold and bought.</>}</p>
            </div>
          ) : (
            <VelaErrorBoundary>
              <Chart symbol={`${exchange}:${symbol}`} minutes={chart.minutes} bars={bars} tick={instrument.tickSize} steps={steps} ratio={ratio} shade={shade} onMode={mode} open={open} onPlace={place} onCandle={(t) => { if (!alreadyOpen(bars.find((b) => b.time === t))) setOpen(t === open ? null : t); }} label={`Footprint of ${symbol} on ${exchange}, ${chart.minutes} minute candles`} />
            </VelaErrorBoundary>
          )}
        {bar && !alreadyOpen(bar) && !waiting && <CandleCard ref={card} bar={bar} minutes={chart.minutes} tick={instrument.tickSize} steps={steps} ratio={ratio} growing={at === bars.length - 1 && status.marketOpen} since={recorded?.[0]?.time ?? null} onClose={() => { setOpen(null); hint.current?.focus(); }} onEarlier={at > 0 ? () => setOpen(bars[at - 1]!.time) : null} onLater={at < bars.length - 1 ? () => setOpen(bars[at + 1]!.time) : null} />}
      </div>
      {last && sums && <p className="sr-only" data-testid="fp-last">Candle of {clock(last.time)}: sold {compact(sums.sold)}, bought {compact(sums.bought)}, delta {signed(sums.bought - sums.sold)}, total {compact(sums.sold + sums.bought)}. The sides are estimated.</p>}
    </section>
  );
}

/** What stands between a person and live numbers, in the order it matters. Null: nothing does. */
function say(s: FootprintStatus, broken: boolean, last: number | undefined): { tag: string; tone: 'plain' | 'amber'; text: string | null } | null {
  const late = (text: string) => ({ tag: 'Not live', tone: 'amber' as const, text });
  const still = 'The chart stands still until it is back.';
  if (broken) return late(`StartOva does not answer right now. ${still}`);
  if (s.feed.state === 'unreachable') return late(`The footprint recorder does not answer. ${still}`);
  if (s.feed.state === 'auth') return late(s.feed.reason ?? 'The price feed refused the login.');
  if (!s.marketOpen) return { tag: 'Market closed', tone: 'plain', text: last ? `The market is closed. This is the session of ${day(last)}.` : null };
  if (s.feed.state === 'connecting') return late('Connecting to the price feed.');
  if (s.feed.state === 'disconnected') return late(`The price feed is disconnected${s.feed.since ? ` since ${clock(s.feed.since)}` : ''}. ${still}`);
  if (!s.storage.ok) return late(`${s.storage.reason ?? 'The footprint cannot be saved right now.'} ${still}`);
  return null;
}

type PickerTab = 'EQUITY' | 'INDEX_FUT' | 'OPTIONS' | 'COVERAGE';

function Picker({ open, instruments, current, onClose, onPick }: { open: boolean; instruments: readonly Instrument[]; current: string | null; onClose: () => void; onPick: (key: string) => void }) {
  const [tab, setTab] = useState<PickerTab>('EQUITY');
  const [text, setText] = useState('');
  const [underlying, setUnderlying] = useState('');
  const [expiry, setExpiry] = useState('');
  const [strike, setStrike] = useState('');
  const [optionSide, setOptionSide] = useState('');
  useEffect(() => {
    if (open) {
      setText('');
      setUnderlying('');
      setExpiry('');
      setStrike('');
      setOptionSide('');
    }
  }, [open]);

  const coverage = useFootprintCoverage({ q: text.trim() || undefined, limit: 50 }, open && tab === 'COVERAGE');
  const q = text.trim().toUpperCase();

  const optionInstruments = useMemo(
    () => instruments.filter((i) => i.instrumentType === 'OPTIDX' || i.instrumentType === 'OPTSTK'),
    [instruments],
  );
  const underlyings = useMemo(
    () => Array.from(new Set(optionInstruments.map((i) => i.underlying).filter((u): u is string => !!u))).sort(),
    [optionInstruments],
  );
  const expiries = useMemo(
    () =>
      Array.from(
        new Set(
          optionInstruments
            .filter((i) => !underlying || i.underlying === underlying)
            .map((i) => i.expiry)
            .filter((e): e is string => !!e),
        ),
      ).sort(),
    [optionInstruments, underlying],
  );
  const strikes = useMemo(
    () =>
      Array.from(
        new Set(
          optionInstruments
            .filter((i) => (!underlying || i.underlying === underlying) && (!expiry || i.expiry === expiry))
            .map((i) => i.strike)
            .filter((s): s is number => s !== undefined && Number.isFinite(s)),
        ),
      ).sort((a, b) => a - b),
    [optionInstruments, underlying, expiry],
  );

  const found = useMemo(() => {
    return instruments
      .filter((i) => {
        if (tab === 'EQUITY' && i.instrumentType && i.instrumentType !== 'EQUITY') return false;
        if (tab === 'INDEX_FUT' && i.instrumentType !== 'INDEX_FUT') return false;
        if (tab === 'OPTIONS') {
          if (i.instrumentType !== 'OPTIDX' && i.instrumentType !== 'OPTSTK') return false;
          if (underlying && i.underlying !== underlying) return false;
          if (expiry && i.expiry !== expiry) return false;
          if (strike && String(i.strike ?? '') !== strike) return false;
          if (optionSide && i.optionType !== optionSide) return false;
        }
        if (!q) return true;
        return (
          i.symbol.toUpperCase().includes(q) ||
          i.name.toUpperCase().includes(q) ||
          i.key.toUpperCase().includes(q) ||
          (i.underlying?.toUpperCase().includes(q) ?? false) ||
          (i.expiry?.toUpperCase().includes(q) ?? false) ||
          (i.strike !== undefined && String(i.strike).includes(q)) ||
          (i.optionType?.toUpperCase().includes(q) ?? false)
        );
      })
      .slice(0, 150);
  }, [instruments, tab, underlying, expiry, strike, optionSide, q]);

  const stateTone = (s?: string): 'accent' | 'amber' | 'plain' =>
    s === 'RECORDING' ? 'accent' : s === 'UNSUBSCRIBED_BUDGET' || s === 'UNAVAILABLE_PROVIDER' ? 'amber' : 'plain';

  return (
    <Dialog open={open} title="Choose an instrument" onClose={onClose}>
      <div className="mb-2 flex flex-wrap gap-1.5" role="tablist" aria-label="Instrument category">
        {(
          [
            ['EQUITY', 'Equities'],
            ['INDEX_FUT', 'Index Futures'],
            ['OPTIONS', `Options${optionInstruments.length ? ` (${optionInstruments.length})` : ''}`],
            ['COVERAGE', 'Coverage'],
          ] as const
        ).map(([id, label]) => (
          <Button key={id} variant={tab === id ? 'primary' : 'outline'} size="sm" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </Button>
        ))}
      </div>
      <TextInput aria-label="Search instruments" placeholder="Name, symbol, expiry or strike (e.g. NIFTY, SENSEX, HDFCBANK, 24000)" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      {tab === 'OPTIONS' && (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <SelectInput aria-label="Underlying" value={underlying} onChange={(e) => { setUnderlying(e.target.value); setExpiry(''); setStrike(''); }}>
            <option value="">All underlyings</option>
            {underlyings.map((u) => <option key={u} value={u}>{u}</option>)}
          </SelectInput>
          <SelectInput aria-label="Expiry" value={expiry} onChange={(e) => { setExpiry(e.target.value); setStrike(''); }}>
            <option value="">All expiries</option>
            {expiries.map((ex) => <option key={ex} value={ex}>{ex}</option>)}
          </SelectInput>
          <SelectInput aria-label="Strike" value={strike} onChange={(e) => setStrike(e.target.value)}>
            <option value="">All strikes</option>
            {strikes.map((s) => <option key={s} value={String(s)}>{s}</option>)}
          </SelectInput>
          <SelectInput aria-label="Option side" value={optionSide} onChange={(e) => setOptionSide(e.target.value)}>
            <option value="">CE & PE</option>
            <option value="CE">CE (Call)</option>
            <option value="PE">PE (Put)</option>
          </SelectInput>
        </div>
      )}
      {tab === 'COVERAGE' ? (
        <div className="mt-2 max-h-[340px] space-y-2 overflow-auto text-[13px]" data-testid="fp-coverage">
          {coverage.isPending && <Skeleton className="h-24 w-full" />}
          {coverage.data && (
            <>
              <div className="grid grid-cols-2 gap-2 rounded-control border border-border px-2.5 py-2 text-[12px]">
                <span>Slots: <b>{coverage.data.budget.subscribedCount}</b> / {coverage.data.budget.usable} (limit {coverage.data.budget.limit})</span>
                <span>Excluded (budget): <b>{coverage.data.totals.excluded}</b></span>
                <span>Unavailable: <b>{coverage.data.totals.unavailable}</b></span>
                <span>Recording now: <b>{coverage.data.totals.byState.RECORDING ?? 0}</b></span>
              </div>
              <ul className="divide-y divide-border">
                {coverage.data.items.map((item) => (
                  <li key={item.key} className="flex flex-col gap-0.5 py-2">
                    <div className="flex items-center gap-2">
                      <b className="truncate">{item.symbol}</b>
                      <Tag>{item.exchange}</Tag>
                      <Tag tone={stateTone(item.coverageState)} className="ml-auto">{item.coverageState}</Tag>
                    </div>
                    <span className="text-[12px] text-muted">{item.coverageReason}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {coverage.isError && <p className="text-muted">Coverage status could not be loaded right now.</p>}
        </div>
      ) : (
        <>
          <ul className="mt-2 max-h-[320px] overflow-auto" data-testid="fp-found">
            {found.map((i) => (
              <li key={i.key}>
                <button type="button" aria-current={i.key === current ? 'true' : undefined} onClick={() => onPick(i.key)} className={cn('flex min-h-[44px] w-full items-center gap-2.5 border-b border-border px-1 text-left hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', i.key === current && 'font-semibold text-accent')}>
                  <b className="min-w-[110px] truncate">{i.symbol}</b>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-muted">
                    {tab === 'OPTIONS' && i.strike !== undefined && i.optionType
                      ? `${i.underlying ?? ''} ${i.strike} ${i.optionType}${i.expiry ? ` · ${i.expiry}` : ''}`
                      : i.name}
                  </span>
                  {i.coverageState && <Tag tone={stateTone(i.coverageState)}>{i.coverageState}</Tag>}
                  <Tag>{i.exchange}</Tag>
                </button>
              </li>
            ))}
          </ul>
          {found.length === 0 && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
              <span>
                {tab === 'OPTIONS' && optionInstruments.length === 0
                  ? `No option strikes are subscribed yet (${instruments.length} other instruments subscribed). Options are pinned once live or previous-close prices are available.`
                  : `No matching instrument in this tab. ${instruments.length} are currently subscribed.`}
              </span>
              {tab === 'OPTIONS' && optionInstruments.length === 0 && (
                <Button variant="outline" size="sm" onClick={() => setTab('COVERAGE')}>View Coverage</Button>
              )}
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}

function Legend({ ratio }: { ratio: number }) {
  const item = (mark: ReactNode, words: string) => <span className="inline-flex items-center gap-1.5">{mark}{words}</span>;
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 pr-[92px] text-[12px] text-muted" data-testid="fp-legend">
      {item(<i className="h-3 w-[18px] opacity-60" style={{ background: 'var(--red)' }} />, 'Sold')}
      {item(<i className="h-3 w-[18px] opacity-60" style={{ background: 'var(--green)' }} />, 'Bought')}
      <span>Darker means more volume</span>
      {item(<i className="h-3 w-[18px] border-2" style={{ borderColor: 'var(--green)' }} />, `Imbalance: at least ${ratio} times the other side, one row away`)}
      {item(<i className="h-3 w-3.5 border-x-[3px] border-accent" />, 'Price with the most volume')}
      <span>Under each candle: delta (bought minus sold) and total</span>
      <span>The side is worked out from price and quote. The exchange does not report it.</span>
      <a href={VELA_ATTRIBUTION_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-text" data-testid="fp-vela">Charts by Vela™</a>
    </p>
  );
}
