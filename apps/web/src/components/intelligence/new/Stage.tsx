'use client';

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Button, Change, SegmentedControl, UiLink, cn } from '@startova/ui';
import { marksOf, type Mark } from '@/lib/intelligence/stage/checks';
import { leaders, middleOf, move, nth, rupees, whole, type StageDay } from '@/lib/intelligence/stage/day';
import { ALL, atHeight, barOf, shortName, type Block } from '@/lib/intelligence/stage/bar';
import { DESK, PER_SIDE, PHONE, SLOTS, bandPath, candlePaths, curveTo, gather, gridSteps, linePath, pathThrough, profilePaths, scaleOf, stripPaths, zeroPath, type Frame, type Scale, type Slot } from '@/lib/intelligence/stage/draw';
import { slotOf, type StageBar, type StageStock } from '@/lib/intelligence/stage/model';
import { marketStory, type Step } from '@/lib/intelligence/stage/story';
import { useArrival } from '@/lib/intelligence/stage/arrival';
import { dotColours, hasLine } from '@/lib/intelligence/stage/flow';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { LineLight } from './LineLight';
import { ScannerSweep } from './ScannerSweep';
import { StockPeek, usePeek, type PeekMinutes, type Spot } from './StockPeek';
import { TravelDots } from './TravelDots';
import { useStageBars } from './useStageDay';

const MOMENT_MS = 72;
const BETWEEN_MS = 4_200;

/** Playing the day: one moment after another, only after a press. With less motion asked for, a press goes a step on. */
function usePlayer(steps: readonly Step[], last: number) {
  /** Null is the newest moment, which goes on while the market is open. */
  const [at, setAt] = useState<number | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const now = useRef({ steps, last });
  now.current = { steps, last };
  const stop = useCallback(() => { clearTimeout(timer.current); setPlaying(false); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const set = (k: number) => setAt(k >= now.current.last ? null : k);

  const go = useCallback((i: number, on: boolean) => {
    clearTimeout(timer.current);
    const s = now.current.steps[i];
    if (!s) return;
    setStep(i);
    if (calm() || s.from === s.to) {
      set(s.to);
      const more = on && !calm() && i < now.current.steps.length - 1;
      setPlaying(more);
      if (more) timer.current = setTimeout(() => go(i + 1, true), BETWEEN_MS);
      return;
    }
    let k = s.from;
    set(k);
    setPlaying(true);
    const next = () => {
      k += 1;
      set(k);
      if (k < s.to) timer.current = setTimeout(next, MOMENT_MS);
      else if (on && i < now.current.steps.length - 1) timer.current = setTimeout(() => go(i + 1, true), BETWEEN_MS);
      else setPlaying(false);
    };
    timer.current = setTimeout(next, 500);
  }, []);

  const current = step === null || step >= steps.length ? steps.length - 1 : step;
  const press = () => {
    if (playing) stop();
    else if (current >= steps.length - 1) go(0, !calm());
    else go(current + 1, !calm());
  };
  const drag = (k: number) => { stop(); setStep(null); set(k); };
  return { k: at === null ? last : Math.min(at, last), current, playing, press, go: (i: number) => go(i, false), drag, stop };
}

interface Props {
  day: StageDay;
  /** The stocks a search or filter keeps; null for all. */
  keep: ReadonlySet<string> | null;
  /** The search and filters as one text: another one starts the panels at the first place. */
  filter: string;
  /** What is searched for exactly, if it is a stock. */
  found: string | null;
  dark: boolean;
  guide: boolean;
  onGuide: (open: boolean) => void;
  onOpen: (symbol: string) => void;
  /** A press on a line: its footprint, or its record on a server that records none. */
  onLine: (symbol: string) => void;
  /** What that press opens, for the button and the guide. */
  lineOpens: 'footprint' | 'record';
  /** The market is open and its prices are not late: also before the first candle has closed. */
  fresh: boolean;
  onClear: () => void;
  foot: React.ReactNode;
  phone: boolean;
}

/** The picture of the whole market (boards "Intelligence", "Intelligence-Dark" and "Phone-Intelligence"). */
export function Stage({ day, keep, filter, found, dark, guide, onGuide, onOpen, onLine, lineOpens, fresh, onClear, foot, phone }: Props) {
  const steps = useMemo(() => marketStory(day), [day]);
  const player = usePlayer(steps, day.last);
  const { k } = player;
  const step = steps[player.current]!;
  const now = day.moment(k);
  const [hover, setHover] = useState<string | null>(null);
  /** The block of the bar under the pointer. */
  const [block, setBlock] = useState<string | null>(null);
  const [pin, setPin] = useState<string | null>(null);
  const [loud, setLoud] = useState(false);
  const [scanner, setScanner] = useState(true);
  const [pages, setPages] = useState({ bull: 0, bear: 0 });
  const [side, setSide] = useState<'bull' | 'bear'>('bull');
  const [all, setAll] = useState(false);
  // A panel that a search takes away under the pointer does not say that the pointer has left it.
  useEffect(() => { setHover(null); setBlock(null); setPin(found); setPages({ bull: 0, bear: 0 }); }, [found, filter]);

  const lead = useMemo(() => leaders(day, keep), [day, keep]);
  const page = { bull: Math.min(pages.bull, Math.max(0, Math.ceil(lead.bull.length / PER_SIDE) - 1)), bear: Math.min(pages.bear, Math.max(0, Math.ceil(lead.bear.length / PER_SIDE) - 1)) };
  const shown = { bull: lead.bull.slice(page.bull * PER_SIDE, (page.bull + 1) * PER_SIDE), bear: lead.bear.slice(page.bear * PER_SIDE, (page.bear + 1) * PER_SIDE) };
  /** Which stock stands in which panel; a phone has none in the picture. */
  const { bull: bullPage, bear: bearPage } = page;
  const panels = useMemo(() => new Map(phone ? [] : SLOTS.flatMap((slot, n): Array<[string, Slot]> => {
    const q = lead[slot.side][(slot.side === 'bull' ? bullPage : bearPage) * PER_SIDE + (n % PER_SIDE)];
    return q ? [[q.symbol, slot]] : [];
  })), [phone, lead, bullPage, bearPage]);
  const bars = useStageBars(phone ? [] : [...shown.bull.slice(0, 3), ...shown.bear.slice(0, 3)].map((s) => s.symbol), !phone && day.slots > 0);
  const lit = guide ? (lead.bull.find((s) => s.checks) ?? lead.bull[0])?.symbol ?? null : (hover ?? pin);
  const line = dark ? 'white' : 'black';
  const litStock = lit === null ? null : day.stocks.find((s) => s.symbol === lit) ?? null;
  // In the past of the day nothing arrives, whatever the feed does.
  const arrivals = useArrival(lit, litStock?.ltp ?? null, fresh && k === day.last);

  // What lights up without a pointer: a filter, or what the step of the story is about.
  const bar = barOf(day, k, phone ? PHONE : DESK);
  const sector = block !== null && !guide && !keep ? bar.blocks.findIndex((b) => b.name === block) : -1;
  const sectorSet = useMemo(() => (sector < 0 ? null : new Set(day.stocks.filter((_, i) => barOf(day, k, DESK).block[i] === sector).map((s) => s.symbol))), [sector, day, k]);
  const set = useMemo(() => {
    if (keep) return keep;
    if (sectorSet) return sectorSet;
    if (step.free) return null;
    if (step.stocks) return new Set(step.stocks);
    if (step.sectors) return new Set(day.stocks.filter((s) => s.sector && step.sectors!.includes(s.sector)).map((s) => s.symbol));
    return null;
  }, [keep, sectorSet, step, day.stocks]);

  // The chart of the stock under a mouse that rests. It stays where it opened while the prices move the panels.
  const [minutes, setMinutes] = useState<PeekMinutes>(15);
  const under = useRef<string | null>(null);
  const point = useCallback((s: string | null, on: string | null = null) => { under.current = on === null ? s : null; setHover(s); setBlock(on); }, []);
  const peek = usePeek(phone || guide || player.playing, (s): Spot => {
    const slot = panels.get(s);
    if (slot) return slot.side === 'bull' ? { x: slot.x, top: slot.y + slot.h + 8 } : { x: slot.x, bottom: slot.y - 8 };
    return { x: DESK.barX + DESK.barW + 14, top: Math.max(20, Math.min(390, (bar.y[day.stocks.findIndex((q) => q.symbol === s)] ?? 325) - 117)) };
  });
  const peeked = peek.open && day.stocks.find((s) => s.symbol === peek.open!.symbol);

  const words = (() => {
    if (keep) {
      const list = day.stocks.map((s, i) => ({ s, v: day.at(i, k) })).filter((x) => keep.has(x.s.symbol) && x.v !== null);
      return { title: `${keep.size} ${keep.size === 1 ? 'stock matches' : 'stocks match'}`, text: list.length === 0 ? 'Try a shorter name, or clear the filters.' : `${list.filter((x) => x.v! > 0).length} above yesterday’s close and ${list.filter((x) => x.v! < 0).length} below ${k === day.last && day.live ? 'now' : `at ${day.label(k)}`}. The middle one is at ${move(middleOf(list.map((x) => x.v!)))}. The rest are faded, not removed.` };
    }
    if (step.free && k < day.last) return { title: `At ${day.label(k)}, ${now.up} of ${now.order.length} were above yesterday’s close`, text: `The middle stock was at ${move(now.middle)}, and half of all stocks sat between ${move(now.q1)} and ${move(now.q3)}. The panels keep the stocks that lead ${day.live ? 'now' : 'at the close'}.` };
    return { title: step.title, text: step.text.replace('black line', `${line} line`) };
  })();
  /** What the pointer is on, in a sentence, where the picture has no other to say. */
  const pointed = (() => {
    if (phone || guide || keep || !step.free) return null;
    if (sector >= 0) { const b = bar.blocks[sector]!; return `${b.name} is lit: ${b.up} up and ${b.down} down of its ${b.of} stocks, their lines and their panels.`; }
    if (!hover) return null;
    const home = bar.blocks[bar.block[day.stocks.findIndex((s) => s.symbol === hover)] ?? -1];
    if (!home) return null;
    return `${hover} is lit from its line${home.name === ALL ? '' : `, through ${home.name}`}${panels.has(hover) ? ', to its panel' : home.name === ALL ? ' to its place' : ''}.`;
  })();

  const buttons = (
    <>
      <Button className="min-w-[104px]" onClick={player.press} disabled={steps.length < 2}>{player.playing ? 'Pause' : player.current >= steps.length - 1 ? 'Play the day' : 'Carry on'}</Button>
      {phone ? (
        <>
          <Button variant="outline" aria-label="Step before" disabled={player.current === 0} onClick={() => player.go(player.current - 1)}>‹</Button>
          <Button variant="outline" aria-label="Next step" disabled={player.current >= steps.length - 1} onClick={() => player.go(player.current + 1)}>›</Button>
          {pin === null && <b className="min-w-0 truncate text-[13px]">{player.current + 1} of {steps.length}. {step.name}</b>}
        </>
      ) : (
        <>
          {steps.map((s, i) => <Button key={s.name} variant="outline" size="sm" className="!px-3 !text-[13px]" aria-current={player.current === i ? 'step' : undefined} onClick={() => player.go(i)}>{i + 1}. {s.name}</Button>)}
          <Button variant="outline" size="sm" className="!px-3 !text-[13px]" aria-pressed={loud} onClick={() => setLoud(!loud)}>Show every line</Button>
          <Button variant="outline" size="sm" className="!px-3 !text-[13px]" aria-pressed={scanner} data-testid="stage-scanner-toggle" onClick={() => setScanner(!scanner)}>{scanner ? 'Scanner: ON' : 'Scanner: OFF'}</Button>
        </>
      )}
      {pin !== null && <Button variant="outline" size="sm" className="min-w-0 !px-3 !text-[13px]" data-testid="stage-line-open" onClick={() => onLine(pin)}><span className="truncate">{lineOpens === 'footprint' ? 'Footprint' : 'Record'} of {pin}</span></Button>}
    </>
  );
  const shared = { day, k, lit, set, block: sector, filtered: keep !== null, loud, playing: player.playing, scanner, onHover: point, onPin: (s: string | null) => setPin(s), onLine, arrivals, panels, onDrag: player.drag };

  if (phone) {
    const list = lead[side];
    return (
      <div data-testid="intel-stage">
        <h2 className="text-[17px] font-bold leading-snug" aria-live="polite">{words.title}</h2>
        <p className="pt-1 text-[13px]">{step.free && !keep && k === day.last ? 'Touch a line or a stock: both light up. Drag the strip under the lines to any moment.' : words.text}{keep && <> <button type="button" onClick={onClear} className="font-semibold text-accent">Clear filters</button></>}</p>
        <div className="[--u:calc(100cqw/358)] relative [container-type:inline-size]"><Picture frame={PHONE} {...shared} /></div>
        {guide && <Guide day={day} stock={day.stocks.find((s) => s.symbol === lit) ?? null} line={line} opens={lineOpens} onClose={() => onGuide(false)} phone />}
        <div className="flex items-center justify-between pb-1 pt-4">
          <SegmentedControl label="Side" value={side} onChange={(v) => { setSide(v); setAll(false); }} options={[{ value: 'bull', label: 'Bullish' }, { value: 'bear', label: 'Bearish' }]} />
          {list.length > 5 && <button type="button" onClick={() => setAll(!all)} className="min-h-[44px] font-semibold text-accent">{all ? 'Show 5' : `Show ${Math.min(PER_SIDE, list.length)}`}</button>}
        </div>
        <ol>
          {list.slice(0, all ? PER_SIDE : 5).map((s, n) => (
            <li key={s.symbol} className="border-b border-border">
              <button type="button" onClick={() => onOpen(s.symbol)} onPointerEnter={() => setHover(s.symbol)} onPointerLeave={() => setHover(null)} className="grid min-h-[56px] w-full grid-cols-[20px_minmax(0,1fr)_84px_auto_16px] items-center gap-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
                <span className="text-[13px] text-muted">{n + 1}</span>
                <span className="min-w-0"><b className="block truncate text-[14px]">{s.symbol}</b><span className="block truncate text-[12px] text-muted">{s.state ?? 'No setup now'}</span></span>
                <Spark stock={s} className="h-6 w-full" />
                <span className="text-right text-[13px] tabular-nums">{s.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}<Change value={s.pct} className="block" /></span>
                <span aria-hidden="true">›</span>
              </button>
            </li>
          ))}
        </ol>
        {list.length === 0 && <p className="py-4 text-[13px] text-muted">No stock on this side{keep ? ' matches' : ' now'}.</p>}
        <p className="pt-4 text-[12px] text-muted">{foot}</p>
        <div className="fixed inset-x-0 bottom-[60px] z-30 flex items-center gap-2 border-t border-border bg-bg px-4 py-2.5">{buttons}</div>
      </div>
    );
  }

  const paging = (which: 'bull' | 'bear', of: number) => {
    const name = which === 'bull' ? 'bullish' : 'bearish';
    const p = page[which];
    const button = 'grid h-[calc(var(--u)*18)] w-[calc(var(--u)*22)] place-items-center rounded-tag border border-border2 bg-card disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
    return (
      <>
        <span className="text-muted">{of === 0 ? 'none' : `places ${p * PER_SIDE + 1} to ${Math.min(of, (p + 1) * PER_SIDE)} of ${of}`}</span>
        <button type="button" aria-label={`Stronger ${name} places`} disabled={p < 1} onClick={() => setPages({ ...page, [which]: p - 1 })} className={button}>‹</button>
        <button type="button" aria-label={`Next ${name} places`} disabled={(p + 1) * PER_SIDE >= of} onClick={() => setPages({ ...page, [which]: p + 1 })} className={button}>›</button>
      </>
    );
  };
  const head = 'absolute right-0 flex h-[calc(var(--u)*18)] items-center gap-[calc(var(--u)*8)] text-[length:calc(var(--u)*12.5)]';
  const at = (n: number): CSSProperties => ({ left: `calc(var(--u)*640)`, top: `calc(var(--u)*${n})` });
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="intel-stage" data-at={day.label(k)}>
      <div className="flex min-h-0 flex-1 items-start justify-center overflow-x-auto overflow-y-hidden pb-1">
        <div className="w-full min-w-[960px] [container-type:inline-size]">
          <div
            className="relative [--u:calc(100cqw/1452)]"
            onPointerMove={(e) => {
              if (e.pointerType === 'touch') return;
              const at = e.target as Element;
              if (at.closest('[data-peek]')) { peek.stay(); return; }
              peek.point(at.closest<SVGAElement>('a[data-symbol]')?.dataset.symbol ?? (at.matches('[data-lines]') ? under.current : null));
            }}
            onPointerLeave={() => peek.point(null)}
          >
            <Picture frame={DESK} {...shared}>
              <Panels day={day} k={k} shown={shown} bars={bars} lit={lit} near={sectorSet} onHover={point} onOpen={onOpen} />
            </Picture>
            {/* One line for the title and two for the text: the graph begins under them. */}
            <div className="pointer-events-none absolute left-0 top-0 w-[calc(var(--u)*492)] leading-[1.18]">
              <h2 aria-live="polite" className="whitespace-nowrap font-bold tracking-tight" style={{ fontSize: `calc(var(--u)*${Math.min(21, 1150 / words.title.length).toFixed(1)})` }} data-testid="stage-headline">{words.title}</h2>
              <p aria-live={pointed ? 'off' : 'polite'} className="text-[length:calc(var(--u)*12.2)]" data-testid="stage-text">{pointed ?? words.text}{keep && <> <button type="button" onClick={onClear} className="pointer-events-auto font-semibold text-accent hover:underline">Clear filters</button></>}</p>
            </div>
            {peek.open && peeked && <StockPeek key={peek.open.symbol} stock={peeked} spot={peek.open.spot} minutes={minutes} onMinutes={setMinutes} recorded={lineOpens === 'footprint'} marketOpen={fresh} at={k < day.last ? k : null} />}
            <div className={head} style={at(0)}>
              <b className="text-up-text">▲ Bullish Strength</b>{paging('bull', lead.bull.length)}
              <span className="ml-auto text-muted">Tiles: where in the day’s range it traded, low to high.</span>
              {([['up', 'rising candles'], ['down', 'falling candles']] as const).map(([c, t]) => <span key={c} className="text-muted"><i className={cn('mr-[calc(var(--u)*4)] inline-block h-[calc(var(--u)*9)] w-[calc(var(--u)*9)]', c === 'up' ? 'bg-up' : 'bg-down')} />{t}</span>)}
            </div>
            <div className={head} style={at(632)}>
              <b className="text-down-text">▼ Bearish Strength</b>{paging('bear', lead.bear.length)}
              <span className="ml-auto text-muted">The {line} line on every chart is yesterday’s close</span>
            </div>
            {guide && <Guide day={day} stock={day.stocks.find((s) => s.symbol === lit) ?? null} line={line} opens={lineOpens} onClose={() => onGuide(false)} />}
          </div>
        </div>
      </div>
      <div className="sticky bottom-0 z-[6] mt-auto mb-2 flex min-h-[38px] flex-wrap items-center gap-[6px] border-t border-border bg-bg py-1 pr-[76px]">
        {buttons}
        <span className="ml-auto text-right text-[11px] leading-tight text-muted">{foot}</span>
      </div>
    </div>
  );
}

interface PictureProps {
  frame: Frame;
  day: StageDay;
  k: number;
  lit: string | null;
  set: ReadonlySet<string> | null;
  filtered: boolean;
  loud: boolean;
  playing: boolean;
  scanner: boolean;
  /** The block of the bar that is lit as a whole, or -1. */
  block: number;
  /** The stock under the pointer, and the block when the pointer is on the bar. */
  onHover: (symbol: string | null, block?: string | null) => void;
  onPin: (symbol: string | null) => void;
  onLine: (symbol: string) => void;
  /** Rises with every new price of the lit stock. */
  arrivals: number;
  /** The panels of the stocks that have one. */
  panels: ReadonlyMap<string, Slot>;
  onDrag: (k: number) => void;
  children?: React.ReactNode;
}

/** The lines of all stocks, the middle one, and the bar that counts them. */
function Picture({ frame: f, day, k, lit, set, block, filtered, loud, playing, scanner, onHover, onPin, onLine, arrivals, panels, onDrag, children }: PictureProps) {
  const id = useId();
  const looks = useSettingsStore((q) => q.prefs.appearance);
  const dots = dotColours(looks);
  const desk = f === DESK;
  const s = useMemo(() => scaleOf(day, f), [day, f]);
  const lines = useMemo(() => day.stocks.map((_, i) => linePath(day, i, s, f)), [day, s, f]);
  const still = useMemo(() => {
    const groups = new Array<string>(10).fill('');
    lines.forEach((d, i) => { groups[i % 10] += d; });
    const all = Array.from({ length: day.last + 1 }, (_, n) => day.moment(n).middle);
    return { groups, band: bandPath(day, s, f), middle: pathThrough(all, s, f), strip: stripPaths(day, s, f) };
  }, [lines, day, s, f]);

  const now = day.moment(k);
  const of = now.order.length;
  const x = s.x(k);
  const bar = barOf(day, k, f);
  const index = lit === null ? -1 : day.stocks.findIndex((q) => q.symbol === lit);
  const dim = index >= 0 || set !== null;
  const small = desk ? 12.5 : 11;

  const curves = useMemo(() => {
    let up = '';
    let down = '';
    /** Those of the sector that is lit as a whole. */
    const of = { up: '', down: '' };
    // While the day is not over: from the last price straight on to the curves, so that a dot always has a line under it.
    const on = { up: '', down: '' };
    const from = s.x(k);
    now.order.forEach((i) => {
      if (filtered && set && !set.has(day.stocks[i]!.symbol)) return;
      const v = day.at(i, k)!;
      const d = gather(f, s.y(v), bar.y[i]!);
      if (v >= 0) up += d; else down += d;
      if (bar.block[i] === block) of[v >= 0 ? 'up' : 'down'] += d;
      if (from < f.x1 - 1 && hasLine(day.stocks[i]!, k)) on[v >= 0 ? 'up' : 'down'] += `M${from.toFixed(1)} ${s.y(v).toFixed(1)}H${f.x1}`;
    });
    return { up, down, on, of };
  }, [now, day, k, f, s, bar, block, filtered, set]);
  const chosen = useMemo(() => (set ? day.stocks.map((q, i) => (set.has(q.symbol) ? lines[i] : '')).join('') : ''), [set, day.stocks, lines]);

  const pick = (e: PointerEvent<SVGRectElement>): string | null => {
    if (playing) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const px = f.left + ((e.clientX - r.left) / r.width) * (f.barX - f.left);
    const py = f.top + ((e.clientY - r.top) / r.height) * (f.bottom - f.top);
    let n = 0;
    while (n < k && s.x(n + 1) - px <= px - s.x(n)) n += 1;
    let best: string | null = null;
    let near = desk ? 16 : 24;
    day.stocks.forEach((q, i) => {
      if (filtered && set && !set.has(q.symbol)) return;
      const v = day.at(i, n);
      const d = v === null ? Infinity : Math.abs(s.y(v) - py);
      if (d < near) { near = d; best = q.symbol; }
    });
    onHover(best);
    return best;
  };
  const onBar = (e: PointerEvent<SVGRectElement>): string | null => {
    if (playing) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const { index: i, block: on } = atHeight(bar, f.top + ((e.clientY - r.top) / r.height) * (f.bottom - f.top));
    const symbol = day.stocks[i]?.symbol ?? null;
    onHover(symbol, on && on.name !== ALL ? on.name : null);
    return symbol;
  };
  // A mouse has lit the line before it is pressed. A finger lights it with the first touch and opens it with the second.
  const down = useRef<{ symbol: string | null; opens: boolean }>({ symbol: null, opens: false });
  const press = (e: PointerEvent<SVGRectElement>, read: (e: PointerEvent<SVGRectElement>) => string | null) => {
    const symbol = read(e);
    down.current = { symbol, opens: symbol !== null && (e.pointerType === 'mouse' || symbol === lit) };
  };
  const release = () => {
    const { symbol, opens } = down.current;
    if (playing) return;
    if (symbol !== null && opens) onLine(symbol); else onPin(symbol);
  };

  const v = index >= 0 ? day.at(index, k) : null;
  const place = index >= 0 ? now.place[index]! : -1;
  /** Where the lit stock is on the bar. */
  const stop = index >= 0 ? bar.y[index] ?? null : null;
  const early = x < f.left + (f.x1 - f.left) * 0.4;
  /** A block steps back beside the one that the pointer is about. */
  const fades = (n: number) => (index >= 0 ? bar.block[index] !== n : block >= 0 && block !== n);
  const range = (name: string) => <span className="sr-only">{name}</span>;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${f.w} ${f.h}`} className="block w-full overflow-visible" role="group" aria-label={`${now.up} stocks up and ${now.down} down ${day.label(k) === 'Now' ? 'now' : `at ${day.label(k)}`}. The list shows every stock.`} fontSize={small}>
        <defs>
          <linearGradient id={`${id}g`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={f.top} y2={f.bottom}>
            <stop offset={(s.zero - f.top) / (f.bottom - f.top)} stopColor="var(--green)" /><stop offset={(s.zero - f.top) / (f.bottom - f.top)} stopColor="var(--red)" />
          </linearGradient>
          <clipPath id={`${id}c`}><rect x={f.left - 2} y={f.top - 30} width={Math.max(0, x - f.left + 2)} height={f.bottom - f.top + 60} /></clipPath>
        </defs>
        <rect x={f.left} y={f.top} width={(desk ? f.barX : f.x1) - f.left} height={s.zero - f.top} fill="var(--green-bg)" opacity=".6" />
        <rect x={f.left} y={s.zero} width={(desk ? f.barX : f.x1) - f.left} height={f.bottom - s.zero} fill="var(--red-bg)" opacity=".6" />
        {([1, -1] as const).flatMap((sign) => gridSteps(sign > 0 ? s.up : s.down).map((g) => {
          const y = s.y(sign * g);
          return Math.abs(y - s.zero) < 13 ? null : <g key={sign * g}><path d={`M${f.left} ${y.toFixed(1)}H${f.x1}`} stroke="var(--border)" /><text x={f.left - 6} y={desk ? Math.max(y + 4, f.top + 11) : y + 4} textAnchor="end" fill="var(--muted)">{sign > 0 ? '+' : '−'}{g}%</text></g>;
        }))}
        <text x={f.left - 6} y={s.zero + 4} textAnchor="end" fontWeight="700" fill="var(--text)">0%</text>
        {[8, 20, 32, 44, 56, 68].filter((n) => desk || n % 24 === 8).map((n) => <text key={n} x={s.x(n)} y={f.stripY + f.stripH + 15} textAnchor="middle" fill="var(--muted)">{`${9 + Math.floor((n + 4) / 12)}:00`.padStart(5, '0')}</text>)}

        <g clipPath={`url(#${id}c)`}>
          <g stroke={`url(#${id}g)`} fill="none" strokeLinejoin="round" opacity={loud && !dim ? 0.55 : dim ? 0.09 : 0.3}><Groups groups={still.groups} /></g>
          <path d={still.band} fill="var(--text)" opacity={dim || loud ? 0.05 : 0.13} />
          {chosen && <path d={chosen} stroke={`url(#${id}g)`} fill="none" strokeWidth="1.2" opacity={index >= 0 && block < 0 ? 0.25 : set!.size > 90 ? 0.4 : 0.75} />}
          <path d={still.middle} fill="none" stroke="var(--bg)" strokeWidth={desk ? 7 : 5} strokeLinejoin="round" opacity={index >= 0 ? 0 : 1} />
          <path d={still.middle} fill="none" stroke="var(--text)" strokeWidth={desk ? 3.2 : 2.4} strokeLinejoin="round" opacity={index >= 0 ? 0.35 : 1} />
          {index >= 0 && <path d={lines[index]} fill="none" stroke={v !== null && v < 0 ? 'var(--red)' : 'var(--green)'} strokeWidth="3" strokeLinejoin="round" />}
        </g>
        <g fill="none" strokeWidth="1" opacity={dim && !filtered ? 0.08 : filtered ? 0.5 : 0.26}><path d={curves.up} stroke="var(--green)" /><path d={curves.down} stroke="var(--red)" />{dots && <g opacity=".6"><path d={curves.on.up} stroke="var(--green)" /><path d={curves.on.down} stroke="var(--red)" /></g>}</g>

        {block >= 0 && <g fill="none" strokeWidth="1.2" opacity=".7"><path d={curves.of.up} stroke="var(--green)" /><path d={curves.of.down} stroke="var(--red)" /></g>}

        {/* The bar: a block for every sector on a desk, on a phone one of all stocks. The strongest at the top. */}
        {bar.blocks.map((b, n) => <Count key={b.name} b={b} f={f} faded={fades(n)} at={index >= 0 && bar.block[index] === n ? stop : null} />)}
        <path d={desk ? zeroPath(s.zero) : phoneZero(f, s.zero, bar.blocks[0]!)} fill="none" stroke="var(--text)" strokeWidth="1.6" />

        {/* How many stood above and below at each candle, with the handle of the slider on it. */}
        <path d={still.strip.up} fill="var(--green)" /><path d={still.strip.down} fill="var(--red)" />
        {desk && <text x={f.barX} y={f.stripY + 13} fill="var(--muted)"><tspan>Stocks up and down</tspan><tspan x={f.barX} dy="15">at each candle</tspan></text>}

        {desk && <Steps day={day} k={k} f={f} s={s} lit={index} />}
        <text x={desk ? f.barX : f.w} y={desk ? 24 : f.stripY + 14} textAnchor={desk ? 'start' : 'end'} fontSize={desk ? 22.5 : 15} fontWeight="700" fill="var(--text)" data-testid="stage-clock">{day.label(k)}</text>
        {desk
          ? <text x={f.barX} y="42" fontWeight="700" data-testid="stage-count"><tspan fill="var(--up-text)">{now.up} up</tspan><tspan fill="var(--muted)"> · </tspan><tspan fill="var(--down-text)">{now.down} down</tspan></text>
          : <text x={f.left} y="12" fontWeight="700" fill="var(--text)">Middle stock {move(now.middle)}</text>}

        {now.middle !== null && index < 0 && <circle cx={x} cy={s.y(now.middle)} r={desk ? 5 : 4} fill="var(--text)" stroke="var(--bg)" strokeWidth="1.5" />}

        {children}

        {index >= 0 && v !== null && stop !== null && (
          <g pointerEvents="none" data-testid="stage-lit" data-symbol={lit}>
            <path d={`M${x.toFixed(1)} ${s.y(v).toFixed(1)}H${f.x1}`} stroke={v < 0 ? 'var(--red)' : 'var(--green)'} strokeWidth="2.4" />
            <path d={gather(f, s.y(v), stop)} fill="none" stroke={v < 0 ? 'var(--red)' : 'var(--green)'} strokeWidth="2.4" />
            <circle cx={x} cy={s.y(v)} r="4.5" fill={v < 0 ? 'var(--red)' : 'var(--green)'} stroke="var(--bg)" strokeWidth="1.5" />
            <LineLight key={lit} path={`${lines[index]}L${f.x1} ${s.y(v).toFixed(1)}${gather(f, s.y(v), stop).replace(/^M[^C]*/, '')}`} end={{ x, y: s.y(v) }} colour={v < 0 ? 'var(--red)' : 'var(--green)'} arrivals={arrivals} />
            <Halo x={early ? x + 10 : x - 10} y={Math.max(f.top + 12, s.y(v) - 10)} end={!early}>{lit} {move(v)}, {nth(place + 1)} of {of}</Halo>
          </g>
        )}
        <rect x={f.left} y={f.top} width={f.barX - f.left} height={f.bottom - f.top} fill="transparent" className={index >= 0 ? 'cursor-pointer' : undefined} data-testid="stage-lines" data-lines="" onPointerMove={pick} onPointerDown={(e) => press(e, pick)} onPointerLeave={() => onHover(null)} onClick={release} />
        <rect x={f.barX} y={f.top} width={f.barW} height={f.bottom - f.top} fill="transparent" className={index >= 0 ? 'cursor-pointer' : undefined} data-testid="stage-bar" onPointerMove={onBar} onPointerDown={(e) => press(e, onBar)} onPointerLeave={() => onHover(null)} onClick={release} />
      </svg>
      {dots && <TravelDots frame={f} day={day} k={k} scale={s} panels={panels} lit={lit} set={set} filtered={filtered} colours={dots} />}
      {desk && <ScannerSweep enabled={scanner && !playing} zeroY={s.zero} />}
      {/* Words of the picture that the dots must not cover. */}
      {desk && (
        <svg viewBox={`0 0 ${f.w} ${f.h}`} className="pointer-events-none absolute inset-x-0 top-0 w-full overflow-visible">
          {bar.blocks.map((b, n) => b.name !== ALL && <Words key={b.name} b={b} f={f} faded={fades(n)} />)}
          {index < 0 && now.middle !== null && !set && <Halo x={early ? x + 10 : Math.min(x - 8, f.x1 - 6)} y={s.y(now.middle) - 9} end={!early}>Middle stock {move(now.middle)}</Halo>}
          {index < 0 && !set && day.last > 60 && k > 60 && day.moment(44).q1 !== null && <Halo x={s.x(44)} y={s.y(day.moment(44).q1!) - 7} middle light>Middle half of all stocks</Halo>}
          {index < 0 && block < 0 && twoSectors(day, k, set, index, s, desk)}
        </svg>
      )}
      <label className="contents">{range('Time of day')}
        <input type="range" min={0} max={day.last} step={1} value={k} onChange={(e) => onDrag(Number(e.target.value))} aria-valuetext={`${day.label(k)}, ${now.up} up, ${now.down} down`} disabled={day.last === 0} className="stage-time"
          style={{ left: `calc(var(--u)*${f.x0 - 7})`, top: `calc(var(--u)*${f.stripY - 4})`, width: `calc(var(--u)*${s.x(day.last) - f.x0 + 14})`, height: `calc(var(--u)*${f.stripH + 8})` }} />
      </label>
      <label className="contents">{range('Walk through the stocks by place')}
        <input type="range" min={1} max={Math.max(1, of)} step={1} value={place >= 0 ? place + 1 : 1} onChange={(e) => { const i = now.order[Number(e.target.value) - 1]; if (i !== undefined) onPin(day.stocks[i]!.symbol); }} aria-valuetext={v !== null ? `${lit}, ${nth(place + 1)} of ${of}, ${move(v)}` : 'No stock picked'} className={cn('stage-walk', bar.blocks.length > 1 && 'by-sector')}
          style={{ left: `calc(var(--u)*${f.barX - 6})`, top: `calc(var(--u)*${f.top})`, width: `calc(var(--u)*${f.barW + 12})`, height: `calc(var(--u)*${f.bottom - f.top})` }} />
      </label>
    </div>
  );
}

const Groups = memo(function Groups({ groups }: { groups: string[] }) {
  return <>{groups.map((d, i) => <path key={i} d={d} />)}</>;
});

function Halo({ x, y, end, middle, light, children }: { x: number; y: number; end?: boolean; middle?: boolean; light?: boolean; children: React.ReactNode }) {
  return <text x={x} y={y} textAnchor={middle ? 'middle' : end ? 'end' : 'start'} fontSize={light ? 12.5 : 13.5} fontWeight={light ? 400 : 700} fill="var(--text)" stroke="var(--bg)" strokeWidth="4" strokeLinejoin="round" paintOrder="stroke" pointerEvents="none">{children}</text>;
}

/** The middle line of the two sectors a step is about. */
function twoSectors(day: StageDay, k: number, set: ReadonlySet<string> | null, index: number, s: Scale, desk: boolean) {
  if (!desk || !set || index >= 0) return null;
  const names = Array.from(new Set(day.stocks.filter((q) => set.has(q.symbol)).map((q) => q.sector)));
  if (names.length !== 2 || names.includes(null)) return null;
  return names.map((name) => {
    const m = middleOf(day.stocks.flatMap((q, i) => (q.sector === name ? [day.at(i, k)] : [])).filter((v): v is number => v !== null));
    return m === null ? null : <Halo key={name} x={s.x(k) - 8} y={s.y(m) + (m < 0 ? 18 : -10)} end>{name} {move(m)}</Halo>;
  });
}

/** One block of the bar, its rising stocks over its falling ones, and the place of the lit one. */
function Count({ b, f, faded, at }: { b: Block; f: Frame; faded: boolean; at: number | null }) {
  const desk = f === DESK;
  const each = b.h / Math.max(1, b.of);
  const upTo = b.y + b.up * each;
  const downFrom = b.y + b.h - b.down * each;
  const middle = f.barX + f.barW / 2;
  return (
    <g data-testid="stage-sector" data-name={b.name} data-up={b.up} data-down={b.down} data-of={b.of} data-faded={faded || undefined}>
      <title>{`${b.name}: ${b.up} up, ${b.down} down of ${b.of}`}</title>
      <g opacity={faded ? 0.4 : 1} className="transition-opacity motion-reduce:transition-none">
        <rect x={f.barX} y={b.y} width={f.barW} height={Math.max(0, upTo - b.y)} fill="var(--green)" />
        <rect x={f.barX} y={upTo} width={f.barW} height={Math.max(0, downFrom - upTo)} fill={b.name === ALL ? 'var(--border2)' : 'var(--muted)'} />
        <rect x={f.barX} y={downFrom} width={f.barW} height={Math.max(0, b.y + b.h - downFrom)} fill="var(--red)" />
      </g>
      {at !== null && <rect data-testid="stage-stop" x={f.barX - 2} y={at - 1.5} width={f.barW + 4} height="3" fill="var(--text)" stroke="var(--bg)" strokeWidth=".8" />}
      {b.name === ALL && ([[b.up, 'up', b.y, upTo], [b.down, 'down', downFrom, b.y + b.h]] as const).map(([n, word, from, to]) => to - from > 40 && (
        <g key={word} textAnchor="middle" fill="var(--bg)"><text x={middle} y={(from + to) / 2} fontSize={desk ? 20 : 17} fontWeight="700">{n}</text><text x={middle} y={(from + to) / 2 + 17}>{word}</text></g>
      ))}
    </g>
  );
}

/** The name of a sector on its block, and how many of it are up and down. */
function Words({ b, f, faded }: { b: Block; f: Frame; faded: boolean }) {
  const [left, right] = [f.barX + 6, f.barX + f.barW - 6];
  const y = b.y + b.h / 2;
  const tall = b.h >= 31;
  const name = shortName(b.name, tall ? 13 : 11);
  /** What the count leaves for the name in a low block: a long one is set a little closer. */
  const free = right - left - 5 - `${b.up}/${b.of}`.length * 6;
  return (
    // On a block that steps back, light words are read on the light and on the dark stage.
    <g fill={faded ? 'var(--on-faded)' : 'var(--bg)'}>
      <text x={left} y={tall ? y - 1.5 : y + 4.2} fontSize={tall ? 12.5 : 11.5} fontWeight="700" textLength={!tall && name.length * 6.4 > free ? free : undefined} lengthAdjust="spacingAndGlyphs">{name}</text>
      {tall ? <text x={left} y={y + 12.5} fontSize="11.5">{b.up} up, {b.down} down</text> : <text x={right} y={y + 4.2} fontSize="11.5" textAnchor="end">{b.up}/{b.of}</text>}
    </g>
  );
}

/** On a phone yesterday's close goes on to the place on the bar between the rising and the falling stocks. */
function phoneZero(f: Frame, zero: number, b: Block): string {
  const each = b.h / Math.max(1, b.of);
  const split = (b.y + b.up * each + b.y + b.h - b.down * each) / 2;
  return `M${f.left} ${zero.toFixed(1)}H${f.x1}C${f.x1 + 26} ${zero.toFixed(1)} ${f.barX - 26} ${split.toFixed(1)} ${f.barX} ${split.toFixed(1)}h${f.barW}`;
}

/** How many stocks sit in each half percent at this moment: inside the graph, in the corner on the left with more room. It steps back for a lit line that goes through it. */
function Steps({ day, k, f, s, lit }: { day: StageDay; k: number; f: Frame; s: Scale; lit: number }) {
  const bins = new Array<number>(18).fill(0);
  day.stocks.forEach((_, i) => { const v = day.at(i, k); if (v !== null && v !== 0) bins[Math.max(0, Math.min(17, Math.floor(v / 0.5) + 9))]! += 1; });
  const most = Math.max(1, ...bins);
  const top = s.zero - f.top >= f.bottom - s.zero ? f.top : f.bottom - 84;
  const x = f.left + 12;
  const crossed = lit >= 0 && !!day.stocks[lit]!.path?.some((v, j) => v !== null && j <= k && s.x(j) < x + 150 && s.y(v) > top && s.y(v) < top + 84);
  return (
    <g data-testid="stage-steps" opacity={crossed ? 0.25 : 1}>
      <title>Stocks by % move, in half-percent steps</title>
      <text x={x} y={top + 16} fill="var(--muted)">Stocks by % move</text>
      {bins.map((n, j) => <rect key={j} x={x + j * 8} y={top + 66 - (n / most) * 38} width="7" height={(n / most) * 38} fill={j > 8 ? 'var(--green)' : 'var(--red)'} />)}
      <g fill="var(--muted)" textAnchor="middle"><text x={x + 8} y={top + 79}>−4%</text><text x={x + 72} y={top + 79}>0</text><text x={x + 136} y={top + 79}>+4%</text></g>
    </g>
  );
}

/** The three strongest and weakest as charts, the next sixteen of each side as tiles. */
function Panels({ day, k, shown, bars, lit, near, onHover, onOpen }: { day: StageDay; k: number; shown: Record<'bull' | 'bear', StageStock[]>; bars: Map<string, StageBar[]>; lit: string | null; /** The stocks of the sector that is lit as a whole. */ near: ReadonlySet<string> | null; onHover: (s: string | null) => void; onOpen: (s: string) => void }) {
  const now = day.moment(k);
  const bar = barOf(day, k, DESK);
  const of = now.order.length;
  const index = useMemo(() => new Map(day.stocks.map((s, i) => [s.symbol, i])), [day.stocks]);
  const placed = SLOTS.map((slot, n) => ({ slot, stock: shown[slot.side][n % PER_SIDE] }));
  return (
    <>
      <g fill="none">
        {placed.map(({ slot, stock }) => {
          if (!stock) return null;
          const i = index.get(stock.symbol)!;
          const place = bar.y[i] ?? null;
          if (place === null) return null;
          const v = day.at(i, k)!;
          const on = stock.symbol === lit;
          return <path key={stock.symbol} d={curveTo(place, slot)} stroke={v < 0 ? 'var(--red)' : 'var(--green)'} strokeWidth={on ? 2.4 : 1} opacity={on ? 1 : near?.has(stock.symbol) ? 0.8 : lit || near ? 0.12 : 0.5} />;
        })}
      </g>
      {placed.map(({ slot, stock }) => stock && <Panel key={stock.symbol} slot={slot} stock={stock} v={day.at(index.get(stock.symbol)!, k)} place={now.place[index.get(stock.symbol)!]!} of={of} k={k} day={day} bars={bars.get(stock.symbol)} on={stock.symbol === lit} faded={(lit !== null || near !== null) && stock.symbol !== lit && !near?.has(stock.symbol)} onHover={onHover} onOpen={onOpen} />)}
      {(['bull', 'bear'] as const).map((side) => shown[side].length === 0 && <text key={side} x="1046" y={side === 'bull' ? 170 : 480} fontSize="14" fill="var(--muted)">No {side === 'bull' ? 'stock above' : 'stock below'} yesterday’s close here</text>)}
    </>
  );
}


const Panel = memo(function Panel({ slot: g, stock: q, v, place, of, k, day, bars, on, faded, onHover, onOpen }: { slot: Slot; stock: StageStock; v: number | null; place: number; of: number; k: number; day: StageDay; bars: StageBar[] | undefined; on: boolean; faded: boolean; onHover: (s: string | null) => void; onOpen: (s: string) => void }) {
  const end = k === day.last;
  const colour = v === null || v === 0 ? 'var(--muted)' : v > 0 ? 'var(--up-text)' : 'var(--down-text)';
  const label = `${q.symbol}, ${move(v)}${place >= 0 ? `, ${nth(place + 1)} of ${of}` : ''}${end && q.state ? `, ${q.state}` : ''}${end && q.checks ? `, ${q.checks.held} of ${q.checks.of} checks hold` : ''}. Open its record`;
  return (
    <a
      href={`/intelligence?symbol=${encodeURIComponent(q.symbol)}`} aria-label={label} data-testid={`stage-${g.kind}`} data-symbol={q.symbol} className="stage-panel" style={{ opacity: faded ? 0.5 : 1 }}
      onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); onOpen(q.symbol); }}
      onPointerEnter={() => onHover(q.symbol)} onPointerLeave={() => onHover(null)} onFocus={() => onHover(q.symbol)} onBlur={() => onHover(null)}
    >
      <rect className="edge" x={g.x} y={g.y} width={g.w} height={g.h} fill={g.side === 'bull' ? 'var(--green-bg)' : 'var(--red-bg)'} stroke={on ? 'var(--text)' : 'none'} strokeWidth="1.6" />
      {g.kind === 'tile' ? <Tile g={g} q={q} v={v} colour={colour} /> : <Card g={g} q={q} v={v} colour={colour} place={place} of={of} k={k} day={day} bars={bars} end={end} />}
    </a>
  );
});

function Tile({ g, q, v, colour }: { g: Slot; q: StageStock; v: number | null; colour: string }) {
  const p = q.profile && profilePaths(q.profile, { x: g.x + 6, y: g.y + 18, w: g.w - 12, h: g.h - 22 });
  return (
    <>
      <text x={g.x + 6} y={g.y + 13} fontWeight="700" fill="var(--text)" textLength={q.symbol.length > 7 ? g.w - 58 : undefined} lengthAdjust="spacingAndGlyphs">{q.symbol}</text>
      <text x={g.x + g.w - 5} y={g.y + 13} textAnchor="end" fill={colour}>{v === null ? '–' : move(v)}</text>
      {p ? <><path d={p.up} fill="var(--green)" /><path d={p.down} fill="var(--red)" /></> : <text x={g.x + 6} y={g.y + 30} fontSize="11" fill="var(--muted)">No volume read</text>}
    </>
  );
}

function Card({ g, q, v, colour, place, of, k, day, bars, end }: { g: Slot; q: StageStock; v: number | null; colour: string; place: number; of: number; k: number; day: StageDay; bars: StageBar[] | undefined; end: boolean }) {
  const cx = g.x + 198;
  const cw = g.w - 206;
  const top = g.y + 7;
  const h = g.h - 39;
  const before = q.previousClose;
  const low = Math.min(before, q.low ?? before, ...(bars ?? []).map((b) => b.l));
  const high = Math.max(before, q.high ?? before, ...(bars ?? []).map((b) => b.h));
  const room = (high - low) * 0.03;
  const y = (n: number) => top + ((high + room - n) / (high - low + 2 * room || 1)) * h;
  const c = bars && candlePaths(bars, slotOf, end ? Infinity : k, { x: cx + 2, y: top, w: cw - 4, h }, low - room, high + room);
  const marks = end ? marksOf(q.marks) : null;
  const seen = end ? null : (bars ?? []).filter((b) => (slotOf(b.t) ?? 99) <= k);
  const lo = seen ? Math.min(...seen.map((b) => b.l)) : q.low;
  const hi = seen ? Math.max(...seen.map((b) => b.h)) : q.high;
  const price = v === null ? null : end ? q.ltp : before * (1 + v / 100);
  const inRange = lo !== null && hi !== null && Number.isFinite(lo) && Number.isFinite(hi) && hi > lo && price !== null ? Math.max(0, Math.min(1, (price - lo) / (hi - lo))) : null;
  return (
    <>
      <text x={g.x + 10} y={g.y + 18} fontSize="15" fontWeight="700" fill="var(--text)" textLength={q.symbol.length > 8 ? 104 : undefined} lengthAdjust="spacingAndGlyphs">{q.symbol}</text>
      <text x={g.x + 188} y={g.y + 18} textAnchor="end" fontSize="11.5" fill="var(--muted)">{place >= 0 ? `${nth(place + 1)} of ${of}` : ''}</text>
      <text x={g.x + 10} y={g.y + 42} fontSize="21" fontWeight="700" fill={colour}>{v === null ? '–' : move(v)}</text>
      <text x={g.x + 188} y={g.y + 42} textAnchor="end" fill="var(--text)">{price === null ? '' : `₹${rupees(price)}`}</text>
      <text x={g.x + 10} y={g.y + 59} fill="var(--text)">{end ? (q.state ?? 'No setup now') : `At ${day.label(k)}`}</text>
      {marks && <Marks groups={marks} x={g.x + 10} y={g.y + g.h - 29} colour={g.side === 'bull' ? 'var(--green)' : 'var(--red)'} />}
      <text x={g.x + 10} y={g.y + g.h - 7} fill="var(--muted)">{!end ? 'Checks: at the latest candle only' : q.checks ? `${q.checks.held} of ${q.checks.of} checks hold` : 'Checks need a setup'}</text>
      <rect x={cx} y={top} width={cw} height={h} fill="var(--card)" />
      {c && bars.length > 0 ? <><path d={c.up} fill="var(--green)" stroke="var(--green)" strokeWidth=".7" /><path d={c.down} fill="var(--red)" stroke="var(--red)" strokeWidth=".7" /></> : <text x={cx + 8} y={top + 18} fill="var(--muted)">{q.path && !bars ? 'Loading the candles' : 'No candles read'}</text>}
      <path d={`M${cx} ${y(before).toFixed(1)}h${cw}`} stroke="var(--text)" strokeWidth="1.2" />
      {inRange !== null && <><rect x={cx} y={g.y + g.h - 25} width={cw} height="4" fill="var(--border)" /><rect x={cx} y={g.y + g.h - 25} width={cw * inRange} height="4" fill={g.side === 'bull' ? 'var(--green)' : 'var(--red)'} /><rect x={cx + cw * inRange - 1.2} y={g.y + g.h - 28} width="2.4" height="10" fill="var(--text)" /><text x={cx} y={g.y + g.h - 7} fontSize="11" fill="var(--muted)">Low {whole(lo!)}</text><text x={cx + cw} y={g.y + g.h - 7} fontSize="11" textAnchor="end" fill="var(--muted)">High {whole(hi!)}</text></>}
      <text x={cx + cw / 2} y={g.y + g.h - 7} fontSize="11" textAnchor="middle" fill="var(--muted)">Prev {whole(before)}</text>
    </>
  );
}

/** Ten small squares in three groups: filled holds, empty does not, a short line could not be read. */
export function Marks({ groups, x, y, colour }: { groups: Mark[][]; x: number; y: number; colour: string }) {
  let at = x;
  return (
    <>
      {groups.flatMap((g, i) => {
        const out = g.map((m, j) => {
          const px = at + j * 9.5;
          return m === 'pass' ? <rect key={`${i}${j}`} x={px} y={y} width="7" height="7" fill={colour} /> : m === 'fail' ? <rect key={`${i}${j}`} x={px + 0.5} y={y + 0.5} width="6" height="6" fill="none" stroke="var(--muted)" /> : <rect key={`${i}${j}`} x={px} y={y + 3} width="7" height="1.4" fill="var(--muted)" />;
        });
        at += g.length * 9.5 + 6;
        return out;
      })}
    </>
  );
}

/** The day of one stock as a small line, with yesterday's close under or over it. */
export function Spark({ stock, className }: { stock: StageStock; className?: string }) {
  const path = stock.path;
  if (!path || path.length < 2) return <span className={cn('block text-[11px] text-muted', className)}>No line read</span>;
  const all = path.filter((v): v is number => v !== null);
  const lo = Math.min(0, ...all);
  const hi = Math.max(0, ...all);
  const y = (v: number) => 2 + ((hi - v) / (hi - lo || 1)) * 16;
  let pen = false;
  const d = path.map((v, i) => { if (v === null) { pen = false; return ''; } const c = `${pen ? 'L' : 'M'}${((i / 74) * 116).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; return c; }).join('');
  return <svg viewBox="0 0 116 20" preserveAspectRatio="none" className={className} aria-hidden="true"><path d={`M0 ${y(0).toFixed(1)}H116`} stroke="var(--text)" strokeWidth="1" vectorEffect="non-scaling-stroke" /><path d={d} fill="none" stroke={stock.pct < 0 ? 'var(--red)' : 'var(--green)'} strokeWidth="1.4" vectorEffect="non-scaling-stroke" /></svg>;
}

/** What the picture means, on the example of the stock that is lit. */
function Guide({ day, stock, line, opens, onClose, phone }: { day: StageDay; stock: StageStock | null; line: string; opens: 'footprint' | 'record'; onClose: () => void; phone?: boolean }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  const end = day.moment(day.last);
  const i = stock ? day.stocks.indexOf(stock) : -1;
  const first = i >= 0 && day.slots > 0 ? day.at(i, 0) : null;
  const marks = marksOf(stock?.marks);
  const busy = stock?.profile ? stock.profile.rising.map((r, n) => r + stock.profile!.falling[n]!) : null;
  const top = busy ? busy.indexOf(Math.max(...busy)) / busy.length : null;
  const items: Array<[string, string, string]> = [
    ['One line is one stock', `It starts at yesterday’s close, the ${line} line. Green means above it, red means below. The small dots travel the way each price has gone today, and on to its stock. A larger light on the line you point at: a new price has arrived. Rest the mouse on a line or a panel for its chart and its newest candle. Press the line for its ${opens}.`, stock && first !== null ? `${stock.symbol} was at ${move(first)} by ${day.label(0)} and is at ${move(stock.pct)} ${day.live ? 'now' : 'at the close'}.` : ''],
    ['Bold line: the middle stock', 'Half of all stocks did better, half did worse. The shaded band holds the middle half.', `The middle stock is at ${move(end.middle)}.`],
    [phone ? 'The bar counts them' : 'Sectors count them', phone ? 'Lines gather here in order, the strongest at the top.' : 'Lines gather here by sector, the best sector and its strongest stock at the top. A taller block has more stocks. Small sectors, and stocks whose sector is not known, are in Other.', `${end.up} up and ${end.down} down.${i >= 0 && end.place[i]! >= 0 ? ` ${stock!.symbol} is ${nth(end.place[i]! + 1)} ${phone ? 'from the top' : `of all, in ${stock!.sector ?? 'Other'}`}.` : ''}`],
    ['A curve leads to each panel', 'The three strongest and three weakest get a chart, the next sixteen on each side a tile. A tile stacks prices from the day’s low, at the bottom, to its high. A longer bar means more was traded there: green in candles that rose, red in candles that fell.', top !== null ? `${stock!.symbol} traded most in the ${top < 0.34 ? 'lower' : top < 0.67 ? 'middle' : 'upper'} third of its day.` : ''],
    ['Ten marks are ten checks', 'Three questions: is the stock itself moving this way, is anything else moving with it, is the setup still in one piece? A filled mark holds, an empty one does not, a short line could not be read. It is a count of facts. It is not a grade, and it does not say what comes next.', marks && stock?.checks ? `${stock.symbol}: ${marks.map((g) => `${g.filter((m) => m === 'pass').length} of ${g.length}`).join(', ')}. Together, ${stock.checks.held} of ${stock.checks.of} hold.` : ''],
  ];
  return (
    <section ref={box} tabIndex={-1} aria-label="How to read this" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} className={cn('flex flex-col gap-2.5 border border-t-[3px] border-border2 border-t-text bg-card p-4 shadow-elev3 outline-none', phone ? 'mt-3 rounded-b-card' : 'absolute -bottom-2 -left-1.5 -right-1.5 z-[5] rounded-b-card')}>
      <div className="flex items-center gap-3"><h2 className="text-[17px] font-bold">How to read this{!phone && ', left to right'}</h2>{stock && <span className="text-[13px] text-muted max-[760px]:hidden">Worked example: {stock.symbol}, the line that is lit</span>}<button type="button" onClick={onClose} className="ml-auto min-h-[24px] px-1 font-semibold text-accent hover:underline">Close</button></div>
      <ol className={cn('grid gap-5', !phone && 'grid-cols-[208fr_222fr_190fr_356fr_380fr]')}>
        {items.map(([title, text, example], n) => (
          <li key={title} className="flex flex-col gap-1.5 text-[13px] leading-snug">
            <b className="flex items-center gap-2 text-[14px]"><span aria-hidden="true" className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full bg-accent text-[12px] text-bg">{n + 1}</span>{title}</b>
            <p>{text}</p>
            {example && <p className="border-t border-border pt-1.5 text-muted">{example}</p>}
          </li>
        ))}
      </ol>
      <p className="text-[12px] text-muted">More about one stock: press its panel. <UiLink href="/intelligence?view=list" className="text-accent hover:underline">All of them as a list</UiLink>. <UiLink href="/settings/appearance" className="text-accent hover:underline">Change the colours of the dots, or take them away</UiLink>.</p>
    </section>
  );
}
