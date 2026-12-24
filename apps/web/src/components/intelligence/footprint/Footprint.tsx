'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog, LineIcon, SegmentedControl, SelectInput, Skeleton, Tag, TextInput, Unavailable, cn } from '@startova/ui';
import { VelaErrorBoundary } from '@/components/charts/vela/VelaErrorBoundary';
import { VELA_ATTRIBUTION_URL } from '@/lib/charts/vela/symbolSafety';
import { fmt } from '@/lib/format';
import { chartId, useFootprintBars, useFootprintSeries, useFootprintStatus, type FootprintChart as Choice, type FootprintMinutes, type FootprintStatus } from '@/lib/intelligence/footprint/api';
import { MINUTES, RATIOS, STEPS, chartsToShow, setFootprintPrefs, useFootprintPrefs } from '@/lib/intelligence/footprint/prefs';
import { compact, signed, type FootprintSeriesBar } from '@/lib/intelligence/footprint/rows';
import { CandleCard, beside } from './CandleCard';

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

/** `/intelligence?view=footprint`: four charts, or one of them alone. The server decides who may see it. */
export function Footprint({ shade, phone }: { shade: string; phone: boolean }) {
  const list = useFootprintStatus();
  const prefs = useFootprintPrefs();
  const charts = chartsToShow(prefs.charts, list.data?.instruments ?? []);
  const bars = useFootprintBars(charts);
  const [alone, setAlone] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);

  if (list.isPending) return <Skeleton className="min-h-[560px] w-full flex-1" />;
  if (!list.data || list.data.instruments.length === 0) {
    return <Unavailable className="py-6" reason={list.data?.feed.state === 'unreachable' || !list.data ? 'The footprint recorder does not answer right now. Nothing is drawn in its place.' : 'No stock is recorded yet.'} onRetry={() => void list.refetch()} busy={list.isFetching} />;
  }
  // The newest answer knows the state best; a failed read keeps the charts and says that they stand still.
  const status = bars.data?.status ?? list.data;
  const { instruments } = list.data;
  const change = (at: number, next: Partial<Choice>) => setFootprintPrefs({ charts: charts.map((c, i) => (i === at ? { ...c, ...next } : c)) });
  const one = phone ? Math.min(alone ?? 0, charts.length - 1) : alone;
  const shown = one === null ? charts.map((_, i) => i) : [one];

  return (
    <div data-testid="footprint" data-feed={status.feed.state} data-market={status.marketOpen ? 'open' : 'closed'} className="stage-amber flex flex-1 flex-col">
      {phone && (
        <div role="group" aria-label="Your charts" className="grid grid-cols-4 gap-1.5 pb-2">
          {charts.map((c, i) => <button key={i} type="button" aria-pressed={i === one} onClick={() => setAlone(i)} className="min-h-[48px] min-w-0 rounded-control border border-border2 px-1 text-center text-[12px] leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><b className="block truncate">{c.key.slice(4)}</b>{c.key.slice(0, 3)}</button>)}
        </div>
      )}
      <div className={cn('grid min-h-0 flex-1 gap-2.5', one === null ? 'grid-cols-2 max-[1000px]:grid-cols-1' : 'grid-cols-1')}>
        {shown.map((i) => {
          const c = charts[i]!, ins = instruments.find((x) => x.key === c.key)!;
          return <Tile key={`${i}|${chartId(c)}`} chart={c} instrument={ins} recorded={bars.isPlaceholderData ? bars.data?.series[chartId(c)] : bars.data ? bars.data.series[chartId(c)] ?? [] : undefined} status={status} broken={bars.isError} steps={prefs.steps} ratio={prefs.ratio} shade={shade} phone={phone} alone={one !== null} onMinutes={(minutes) => change(i, { minutes })} onPick={() => setPicking(i)} onAlone={() => setAlone(alone === null ? i : null)} />;
        })}
      </div>
      <Legend ratio={prefs.ratio} />
      <Picker open={picking !== null} instruments={instruments} current={picking === null ? null : charts[picking]!.key} onClose={() => setPicking(null)} onPick={(key) => { change(picking!, { key }); setPicking(null); }} />
    </div>
  );
}

function Tile({ chart, instrument, recorded, status, broken, steps, ratio, shade, phone, alone, onMinutes, onPick, onAlone }: { chart: Choice; instrument: Instrument; recorded: FootprintSeriesBar[] | undefined; status: FootprintStatus; broken: boolean; steps: number | null; ratio: number; shade: string; phone: boolean; alone: boolean; onMinutes: (m: FootprintMinutes) => void; onPick: () => void; onAlone: () => void }) {
  const { bars, waiting } = useFootprintSeries(chart, recorded);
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
  const note = say(status, broken, last?.time);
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
        <SegmentedControl label="Candle length" value={String(chart.minutes)} onChange={(v) => onMinutes(Number(v) as FootprintMinutes)} options={MINUTES.map((m) => ({ value: String(m), label: `${m}m` }))} className="[&_button]:!min-h-[28px] [&_button]:!px-2.5 [&_button]:!py-0 [&_button]:text-[12px] max-[760px]:[&_button]:!min-h-[44px]" />
        {!phone && <Button variant="outline" className="!min-h-[30px] !px-2 !py-0" onClick={onAlone} aria-label={alone ? 'Show all four charts' : `Show ${symbol} on ${exchange} alone`} title={alone ? 'Show all four' : 'Show alone'}>{alone ? <LineIcon name="close" /> : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>}</Button>}
      </header>
      {note?.text && <p role="status" data-testid="fp-note" className={cn('mb-1 rounded-control px-2.5 py-1 text-[12.5px]', note.tone === 'amber' ? 'bg-amber-bg text-amber' : 'bg-hover')}>{note.text}</p>}
      {plain && newest && <p data-testid="fp-plain" className="mb-1 rounded-control bg-hover px-2.5 py-1 text-[12.5px]">Normal candles of {day(newest.time)}. No footprint was recorded then; it starts {status.marketOpen ? 'with the next trade' : 'when the market opens'}.</p>}
      <div className="relative min-h-0 flex-1">
        {waiting ? <Skeleton className="absolute inset-0" />
          : !newest ? (
            <div data-testid="fp-empty" className="absolute inset-0 grid place-content-center justify-items-center gap-1.5 px-6 text-center">
              <b className="text-[16px]">No footprint for {symbol} yet</b>
              <p className="max-w-[44ch] text-[13px] text-muted">{status.marketOpen ? 'The recording starts with the next trade.' : 'The recording starts when the market opens.'} Volume from before cannot be split into sold and bought.</p>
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

function Picker({ open, instruments, current, onClose, onPick }: { open: boolean; instruments: readonly Instrument[]; current: string | null; onClose: () => void; onPick: (key: string) => void }) {
  const [text, setText] = useState('');
  useEffect(() => { if (open) setText(''); }, [open]);
  const q = text.trim().toUpperCase();
  const found = instruments.filter((i) => !q || i.symbol.includes(q) || i.name.toUpperCase().includes(q) || i.key.includes(q));
  return (
    <Dialog open={open} title="Choose a stock" onClose={onClose}>
      <TextInput aria-label="Search the recorded stocks" placeholder="Name or symbol" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      <ul className="max-h-[320px] overflow-auto" data-testid="fp-found">
        {found.map((i) => (
          <li key={i.key}>
            <button type="button" aria-current={i.key === current ? 'true' : undefined} onClick={() => onPick(i.key)} className={cn('flex min-h-[44px] w-full items-center gap-2.5 border-b border-border px-1 text-left hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', i.key === current && 'font-semibold text-accent')}>
              <b className="min-w-[96px]">{i.symbol}</b><span className="min-w-0 flex-1 truncate text-[13px] text-muted">{i.name}</span><Tag>{i.exchange}</Tag>
            </button>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p className="text-[13px] text-muted">No recorded stock matches. {instruments.length} are recorded.</p>}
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
