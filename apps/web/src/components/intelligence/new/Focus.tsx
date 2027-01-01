'use client';

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { Button, Change, KeyValue, Section, SegmentedControl, Skeleton, Tag, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import { fmt } from '@/lib/format';
import { OpenInFootprints } from '../footprint/OpenInFootprints';
import { useChartEvents, useEvidence, usePins, useTogglePin, useWorkstationAgents, type EvidenceSide } from '@/lib/intelligence/api';
import { CHART_UNAVAILABLE_TEXT, DEFAULT_HIDDEN, EVENT_KINDS, type ChartEvent, type ChartEventKind } from '@/lib/intelligence/chart';
import { preferredSide } from '@/lib/intelligence/words';
import { CHECK_WORDS, QUESTIONS, marksOf, type CheckKey } from '@/lib/intelligence/stage/checks';
import { move, nth, type StageDay } from '@/lib/intelligence/stage/day';
import { candlePaths, gridSteps, profilePaths } from '@/lib/intelligence/stage/draw';
import { SESSION_SLOTS, slotLabel, slotOf, type StageBar, type StageStock } from '@/lib/intelligence/stage/model';
import { stockStory } from '@/lib/intelligence/stage/story';
import { Marks } from './Stage';
import { useStageBars } from './useStageDay';

type Side = 'bull' | 'bear';
type Record_ = Exclude<EvidenceSide, { status: 'none' }>;
const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : null);
/** A candle is named after its end, as everywhere on the stage. */
const closed = (iso: string | null | undefined) => (iso ? time(new Date(Date.parse(iso) + 300_000).toISOString()) : null);

/**
 * One stock (board "Intelligence-Focus"): its day, the ten checks and the record.
 * It shows what was seen on closed candles; it names no zone, level, entry, stop or
 * target, and says what would change the record, never what to do.
 */
export function Focus({ symbol, waiting, day, marketOpen, onBack, onOpen, dark, foot, phone, agents }: { /** The plan opens the agents: their names and the way to them. */ agents: boolean; symbol: string; /** The stage has not answered yet: nothing is said about the stock before. */ waiting: boolean; day: StageDay; foot: React.ReactNode; marketOpen: boolean; onBack: () => void; onOpen: (symbol: string) => void; dark: React.ReactNode; phone: boolean }) {
  const i = day.stocks.findIndex((s) => s.symbol === symbol);
  const stock = i >= 0 ? day.stocks[i]! : null;
  const evidence = useEvidence(symbol);
  const e = evidence.data?.status === 'ok' ? evidence.data : null;
  const [wanted, setWanted] = useState<Side | null>(null);
  useEffect(() => setWanted(null), [symbol]);
  // The side of today's move, unless the person looks at the other one or only that one has a record.
  const moving: Side | null = stock && stock.pct !== 0 ? (stock.pct > 0 ? 'bull' : 'bear') : null;
  const side = e ? (wanted ?? (moving && e.sides[moving].status !== 'none' ? moving : preferredSide(e.sides, null))) : (moving ?? 'bull');
  const record = e && e.sides[side].status !== 'none' ? (e.sides[side] as Record_) : null;
  const pins = usePins();
  const toggle = useTogglePin();
  const pinned = !!pins.data?.pins.some((p) => p.symbol === symbol);
  const place = stock ? day.moment(day.last).place[i]! : -1;
  const of = day.moment(day.last).order.length;
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => { top.current?.focus({ preventScroll: true }); }, [symbol]);

  return (
    <div data-testid="intel-focus" data-symbol={symbol} data-side={side}>
      <header className="flex flex-wrap items-center gap-x-2.5 gap-y-2 pb-2 pt-2.5">
        <Button variant="outline" onClick={onBack}>Back to stage</Button>
        <h1 ref={top} tabIndex={-1} className="text-[20px] font-bold leading-7 outline-none">{symbol}</h1>
        {stock?.sector && <span className="text-[14px] text-muted">{stock.sector}</span>}
        {stock && <><b className="text-[18px] tabular-nums">₹{fmt(stock.ltp)}</b><Change value={stock.pct} className="text-[15px]" /></>}
        {place >= 0 && <Tag>{nth(place + 1)} of {of}</Tag>}
        {stock && stock.pct !== 0 && <span className={cn('text-[14px]', stock.pct > 0 ? 'text-up-text' : 'text-down-text')}>{stock.pct > 0 ? 'Bullish' : 'Bearish'} Strength</span>}
        {stock?.state && <Tag data-testid="intel-focus-state">{stock.state}</Tag>}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <Button variant="outline" aria-pressed={pinned} disabled={toggle.isPending || !pins.data} onClick={() => toggle.mutate({ symbol, pinned })}>{pinned ? 'Take off my watch' : 'Pin to my watch'}</Button>
          <UiLink href={`/trade?symbol=${encodeURIComponent(symbol)}`} className={buttonClasses()}>Open in Trade</UiLink><OpenInFootprints ask={{ symbol }} time="5m" />{dark}
        </span>
      </header>
      {toggle.isError && <p role="alert" className="pb-2 text-[13px] text-down-text">{/409|limit|most/i.test(toggle.error.message) ? `Your watch holds ${pins.data?.max ?? 20} stocks. Take one off first.` : 'Your watch could not be changed. Try again.'}</p>}

      <div className="grid grid-cols-[minmax(0,1004fr)_minmax(0,420fr)] gap-x-7 gap-y-6 max-[1000px]:grid-cols-1">
        {waiting ? <div><Skeleton className="h-16 w-full" /><Skeleton className="mt-3 h-[480px] w-full" /></div> : <DayChart symbol={symbol} stock={stock} index={i} day={day} place={place >= 0 ? `${nth(place + 1)} of ${of}` : null} phone={phone} />}
        <div>
          {evidence.isError && !e ? <Unavailable reason="The record cannot be loaded right now." onRetry={() => void evidence.refetch()} busy={evidence.isFetching} />
            : evidence.data?.status === 'disabled' ? <p className="text-[14px]">Market structure is not shown at the moment.</p>
            : !e ? <Skeleton className="h-[480px] w-full" />
            : <Checks e={e} side={side} record={record} marketOpen={marketOpen} onSide={setWanted} marks={stock && moving === side ? stock.marks : null} />}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-x-7 gap-y-5 pt-6 max-[1100px]:grid-cols-2 max-[760px]:grid-cols-1">
        <Section title="Where it traded today">
          {stock?.profile ? <Profile stock={stock} /> : <p className="text-[13px] text-muted">No volume was read for it today.</p>}
          <p className="pt-3 text-[12px] text-muted">A longer bar means more was traded there. Green in candles that rose, red in candles that fell.</p>
        </Section>
        <Section title="The record">
          <KeyValue items={[
            { label: 'Setup', value: record ? record.stateLabel : 'No setup now' },
            ...(record?.since ? [{ label: 'Opened', value: `${time(record.since)} IST` }] : []),
            ...(e?.freshness.lastCandleAt ? [{ label: 'Last read', value: `${closed(e.freshness.lastCandleAt)} candle` }] : []),
            ...(stock ? [{ label: 'Previous close', value: fmt(stock.previousClose) }, { label: 'Day low to high', value: stock.low !== null && stock.high !== null ? `${fmt(stock.low)} to ${fmt(stock.high)}` : 'Not known' }] : []),
          ]} />
          {record && <p className="pt-3 text-[13px]" data-testid="intel-record-summary">{plain(record.summary)}</p>}
          <p className="pt-2 text-[12px] text-muted">A record of what was seen. StartOva does not tell you what to do with it.</p>
        </Section>
        <Section title="What would change it">
          {record ? <><h3 className="text-[13px] font-semibold">Moves it on</h3><List items={record.moveOn} empty="Nothing: this record is closed." /><h3 className="pt-3 text-[13px] font-semibold">Ends it</h3><List items={record.invalidate} empty="Nothing: this record is closed." /></> : <p className="text-[13px] text-muted">There is no setup to change.</p>}
        </Section>
        <Section title="History and agents">
          {record && <History record={record} open={agents} />}
          {!record && <p className="text-[13px] text-muted">Nothing is recorded on this side.</p>}
        </Section>
      </div>
      <p className="pt-5 text-[12px] text-muted">{foot}</p>
      {(pins.data?.pins.length ?? 0) > 0 && (
        <p className="flex flex-wrap items-center gap-2 pt-5 text-[13px]" data-testid="intel-pins"><span className="text-muted">My watch</span>{pins.data!.pins.map((p) => <button key={p.symbol} type="button" aria-current={p.symbol === symbol ? 'true' : undefined} onClick={() => onOpen(p.symbol)} className={cn('min-h-[28px] rounded-tag border border-border2 px-2 hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]', p.symbol === symbol && 'bg-text text-bg')}>{p.symbol}</button>)}</p>
      )}
    </div>
  );
}

/** The engine's own words for places on a chart are not shown to customers as a place to act on. */
const plain = (text: string) => text.replace(/\b(demand|supply) zone\b/gi, 'setup').replace(/\bthe zone\b/g, 'the setup').replace(/ far edge\b/g, ' far side');

const List = ({ items, empty }: { items: string[]; empty: string }) => (items.length === 0 ? <p className="pt-1 text-[13px] text-muted">{empty}</p> : <ul className="pt-1 text-[13px]">{items.map((t) => <li key={t} className="py-0.5">{plain(t)}.</li>)}</ul>);

function Checks({ e, side, record, marketOpen, onSide, marks }: { e: Extract<NonNullable<ReturnType<typeof useEvidence>['data']>, { status: 'ok' }>; side: Side; record: Record_ | null; marketOpen: boolean; onSide: (s: Side) => void; marks: string | null | undefined }) {
  const f = e.freshness;
  const colour = side === 'bull' ? 'var(--green)' : 'var(--red)';
  const other: Side = side === 'bull' ? 'bear' : 'bull';
  const byKey = new Map(record?.checks.map((c) => [c.key, c]));
  const own = record ? marksOf(marks) ?? QUESTIONS.map((q) => q.keys.map((k) => byKey.get(k)?.result ?? 'not_assessed')) : null;
  const switchSide = e.sides[other].status !== 'none' && <SegmentedControl label="Side" value={side} onChange={onSide} options={[{ value: 'bull', label: 'Rising side' }, { value: 'bear', label: 'Falling side' }]} />;
  if (!record) {
    const none = e.sides[side];
    return <div data-testid="intel-checks" data-status="none"><h2 className="text-[16px] font-semibold">No setup to check</h2><p className="py-2 text-[14px]">{none.status === 'none' ? plain(none.note) : ''}</p>{switchSide}</div>;
  }
  return (
    <div data-testid="intel-checks" data-status={record.status} data-state={record.state} data-held={record.tally.pass}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 className="text-[16px] font-semibold">{record.tally.pass} of {record.tally.assessed} checks hold</h2>{own && <svg width="128" height="9" viewBox="0 0 108 8" aria-hidden="true"><Marks groups={own} x={0} y={0} colour={colour} /></svg>}<span className="ml-auto">{switchSide}</span></div>
      <p className="pt-1 text-[12px] text-muted">{f.stale && f.staleSince ? <Tag tone="amber">Not read since {f.staleSince} IST</Tag> : record.candleAt ? `Read at ${closed(record.candleAt)}${marketOpen ? '' : ', the market is closed'}.` : ''} A count of facts. It is not a grade, and it does not say what comes next.</p>
      {QUESTIONS.map((q) => {
        const list = q.keys.map((key) => ({ key, c: byKey.get(key) }));
        return (
          <section key={q.title} aria-label={q.title} className="pt-3">
            <h3 className="flex justify-between text-[13px] font-semibold">{q.title}<span className="font-normal text-muted">{list.filter((x) => x.c?.result === 'pass').length} of {list.length}</span></h3>
            <ul>{list.map(({ key, c }) => <Check key={key} name={key} result={c?.result ?? 'not_assessed'} detail={c?.detail ?? 'Not read'} colour={colour} />)}</ul>
          </section>
        );
      })}
    </div>
  );
}

function Check({ name, result, detail, colour }: { name: CheckKey; result: 'pass' | 'fail' | 'not_assessed'; detail: string; colour: string }) {
  return (
    <li data-testid="intel-check" data-key={name} data-result={result} className="flex gap-3 border-b border-border py-[7px] text-[13px]">
      <svg width="15" height="15" viewBox="0 0 15 15" className="mt-0.5 shrink-0" aria-hidden="true">{result === 'pass' ? <><rect width="15" height="15" rx="1.5" fill={colour} /><path d="M3.5 7.5l2.800 2.800 5-5.600" fill="none" stroke="var(--bg)" strokeWidth="1.8" /></> : <><rect x=".75" y=".75" width="13.500" height="13.500" rx="1.5" fill="none" stroke="var(--muted)" />{result === 'not_assessed' && <path d="M4 7.500h7" stroke="var(--muted)" strokeWidth="1.500" />}</>}</svg>
      <span>{CHECK_WORDS[name]}{result !== 'pass' && <span className="text-muted">: {result === 'fail' ? 'no' : 'not read'}</span>}<span className="block text-[12px] text-muted">{plain(detail)}</span></span>
    </li>
  );
}

function History({ record, open }: { record: Record_; open: boolean }) {
  const agents = useWorkstationAgents(open).data;
  const name = (key: string) => agents?.find((a) => a.name === key)?.label ?? 'An agent';
  const c = record.consensus;
  const against = c?.votes.filter((v) => v.vote === 'disagree') ?? [];
  const silent = c?.votes.filter((v) => v.vote === 'abstain') ?? [];
  return (
    <>
      {record.history.length === 0 ? <p className="text-[13px] text-muted">The latest read, not recorded yet.</p> : (
        <ol data-testid="intel-history">{[...record.history].reverse().slice(0, 8).map((h) => <li key={h.seq} className="grid min-h-[30px] grid-cols-[44px_minmax(0,1fr)] items-center border-b border-border text-[13px]"><span className="text-muted">{time(h.at)}</span><span title={plain(h.reasonLabel)}>{h.stateLabel}</span></li>)}</ol>
      )}
      {c && (
        <div data-testid="intel-votes" data-agree={c.agree} data-disagree={c.disagree} className="pt-3 text-[13px]">
          <p>{c.agree} of {c.agree + c.disagree} checks agree{against.length === 0 ? '.' : `, ${against.length} ${against.length === 1 ? 'does' : 'do'} not.`}{silent.length > 0 && ` ${silent.length} could not be read.`}{open && <>{' '}<UiLink href="/intelligence?view=agents" className="text-accent hover:underline">See the agents</UiLink></>}</p>
          {open && against.length > 0 && <details className="pt-1"><summary className="cursor-pointer text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">Which agents do not agree</summary><ul className="pt-1">{against.map((v) => <li key={`${v.agent}${v.check}`} className="py-0.5">{name(v.agent)}, {CHECK_WORDS[v.check as CheckKey]?.toLowerCase() ?? v.label}: {plain(v.detail)}.</li>)}</ul></details>}
        </div>
      )}
    </>
  );
}

function Profile({ stock }: { stock: StageStock }) {
  const p = profilePaths(stock.profile!, { x: 34, y: 2, w: 250, h: 134 });
  return <svg viewBox="0 0 290 140" className="w-full max-w-[300px]" role="img" aria-label={`Where ${stock.symbol} traded today, from the low to the high of its day`} fontSize="11"><text x="28" y="12" textAnchor="end" fill="var(--muted)">High</text><text x="28" y="136" textAnchor="end" fill="var(--muted)">Low</text><path d={p.up} fill="var(--green)" /><path d={p.down} fill="var(--red)" /></svg>;
}

/** Left and right edge of the chart in units of the drawing; a phone has a narrow drawing of its own. */
interface Box { w: number; x0: number; x1: number; marks: number }
const WIDE: Box = { w: 1004, x0: 48, x1: 912, marks: 12 };
const NARROW: Box = { w: 460, x0: 42, x1: 410, marks: 4 };
const TOP = 40;
const BOTTOM = 372;
const VOLUME = { y: 396, h: 30 };

/** Its candles or its line on the scale of the whole market, with what the engine saw on closed candles. */
function DayChart({ symbol, stock, index, day, place, phone }: { symbol: string; stock: StageStock | null; index: number; day: StageDay; place: string | null; phone: boolean }) {
  const id = useId();
  const box = phone ? NARROW : WIDE;
  const { w: W, x0: X0, x1: X1 } = box;
  const bars: StageBar[] | undefined = useStageBars([symbol], true).get(symbol);
  const events = useChartEvents(symbol);
  const [as, setAs] = useState<'candles' | 'line'>('candles');
  const [band, setBand] = useState(true);
  const [marks, setMarks] = useState(true);
  const [hidden, setHidden] = useState<ReadonlySet<ChartEventKind>>(() => new Set([...Array.from(DEFAULT_HIDDEN), 'sweep' as const]));
  const [at, setAt] = useState<number | null>(null);
  const [point, setPoint] = useState<number | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { setAt(null); setStep(null); setPlaying(false); return () => clearTimeout(timer.current); }, [symbol]);

  const path = stock?.path ?? null;
  const last = (path?.length ?? 1) - 1;
  const live = day.live;
  const steps = useMemo(() => (stock && path ? stockStory(path, stock.pct, live, place, slotLabel) : []), [stock, path, live, place]);
  const k = at === null ? last : Math.min(at, last);
  const current = step === null || step >= steps.length ? steps.length - 1 : step;
  const by = useMemo(() => new Map((bars ?? []).map((b) => [slotOf(b.t), b])), [bars]);
  if (!stock) return <div><h2 className="text-[20px] font-bold">{symbol} is not among the stocks of the stage</h2><p className="pt-1 text-[14px]">The stage ranks the F&amp;O stocks of NSE. What the agents recorded for {symbol} is beside this.</p></div>;
  if (!path) return <div data-testid="intel-day-missing"><h2 className="text-[20px] font-bold">{move(stock.pct)} from yesterday’s close</h2><p className="pt-1 text-[14px]">Its candles of today were not read, so there is no chart. Nothing is drawn in its place.</p></div>;

  const play = (i: number, on: boolean) => {
    clearTimeout(timer.current);
    const s = steps[i];
    if (!s) return;
    setStep(i);
    const more = () => { if (on && i < steps.length - 1) timer.current = setTimeout(() => play(i + 1, true), 3_000); else setPlaying(false); };
    if (s.from === s.to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setAt(s.to >= last ? null : s.to); setPlaying(on && i < steps.length - 1); more(); return; }
    let n = s.from;
    setPlaying(true);
    const next = () => { setAt(n >= last ? null : n); if (n < Math.min(s.to, last)) { n += 1; timer.current = setTimeout(next, 72); } else more(); };
    next();
  };
  const press = () => { if (playing) { clearTimeout(timer.current); setPlaying(false); } else play(current >= steps.length - 1 ? 0 : current + 1, true); };

  const before = stock.previousClose;
  const pct = (n: number) => (n / before - 1) * 100;
  const moments = Array.from({ length: Math.max(1, day.last + 1) }, (_, n) => day.moment(n));
  const inBand = band ? moments.flatMap((m) => [m.q1, m.q3]).filter((v): v is number => v !== null) : [];
  const own = [...path.filter((v): v is number => v !== null), stock.pct, ...(as === 'candles' ? (bars ?? []).flatMap((b) => [pct(b.h), pct(b.l)]) : [])];
  const high = Math.max(0.3, ...own, ...inBand) * 1.08;
  const low = Math.min(-0.3, ...own, ...inBand) * 1.08;
  const y = (v: number) => TOP + ((high - v) / (high - low)) * (BOTTOM - TOP);
  const x = (n: number) => X0 + ((n + 0.5) / SESSION_SLOTS) * (X1 - X0);
  const line = (list: ReadonlyArray<number | null>) => { let pen = false; return list.map((v, n) => { if (v === null) { pen = false; return ''; } const d = `${pen ? 'L' : 'M'}${x(n).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; return d; }).join(''); };
  const c = bars && candlePaths(bars.map((b) => ({ ...b, o: pct(b.o), h: pct(b.h), l: pct(b.l), c: pct(b.c) })), slotOf, k, { x: X0, y: TOP, w: X1 - X0, h: BOTTOM - TOP }, low, high);
  const shown = Math.max(0, Math.min(point ?? k, k));
  const bar = by.get(shown);
  const ok = events.data?.status === 'ok' ? events.data : null;
  const today = (ok?.events ?? []).filter((ev) => { const n = slotOf(Date.parse(ev.at)); return n !== null && n <= k && by.get(n)?.t === Date.parse(ev.at); });
  const counts = new Map(EVENT_KINDS.map((g) => [g.kind, today.filter((ev) => ev.kind === g.kind).length]));
  const drawn = marks ? spread(today.filter((ev) => !hidden.has(ev.kind)), x, (n) => y(Math.max(by.get(n) ? pct(by.get(n)!.h) : (path[n] ?? 0), path[n] ?? -Infinity)), box) : [];
  const bw = ((X1 - X0) / SESSION_SLOTS) * 0.7;
  const volume = Math.max(1, ...(bars ?? []).map((b) => b.v));
  // One step for both sides, taken from the larger one.
  const grid = gridSteps(Math.max(high, -low));
  const ticks = [...grid.filter((g) => g < high), ...grid.filter((g) => g < -low).map((g) => -g)];
  const middle = moments[k]?.middle ?? null;
  const story = steps[current]!;
  const over = (e: MouseEvent<SVGRectElement>) => { const r = e.currentTarget.getBoundingClientRect(); setPoint(Math.max(0, Math.min(k, Math.floor(((e.clientX - r.left) / r.width) * SESSION_SLOTS)))); };
  const on = (v: boolean) => cn(v && '!bg-text !text-bg');

  return (
    <div>
      <h2 className="text-[20px] font-bold leading-tight" aria-live="polite" data-testid="focus-headline">{story.title}</h2>
      <p className="max-w-[640px] pt-1 text-[13px]">{story.text}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-2 text-[13px]" data-testid="focus-candle">
        <b className="tabular-nums">{slotLabel(shown)}</b>
        {bar ? ([['Open', bar.o], ['High', bar.h], ['Low', bar.l], ['Close', bar.c]] as const).map(([l, n]) => <span key={l} className="tabular-nums"><span className="text-muted">{l}</span> {fmt(n)}</span>) : <span className="text-muted">{bars ? 'No candle was read here' : 'Loading the candles'}</span>}
        <Change value={path[shown] ?? null} missing="" />
        <span className="ml-auto flex flex-wrap gap-2">
          <SegmentedControl label="Draw as" value={as} onChange={setAs} options={[{ value: 'candles', label: 'Candles' }, { value: 'line', label: 'Session path' }]} />
          <Button variant="outline" aria-pressed={band} className={on(band)} onClick={() => setBand(!band)}>Market band</Button>
          <Button variant="outline" aria-pressed={marks} className={on(marks)} onClick={() => setMarks(!marks)}>Marks</Button>
        </span>
      </div>
      <div className="[container-type:inline-size]">
        <div className="relative" style={{ '--u': `calc(100cqw / ${W})` } as CSSProperties}>
          <svg viewBox={`0 0 ${W} 456`} className="block w-full" role="img" aria-label={`${symbol} today in 5-minute candles: ${move(stock.pct)} from yesterday’s close. ${drawn.map((d) => `${d.label} at ${slotLabel(d.n)}`).join('. ')}`} fontSize={phone ? 14 : 12.5} data-testid="focus-chart" data-marks={drawn.length}>
            <defs><clipPath id={id}><rect x={X0} y="0" width={x(k) - X0 + 6} height="456" /></clipPath></defs>
            {ticks.map((g) => <g key={g}><path d={`M${X0} ${y(g).toFixed(1)}H${X1}`} stroke="var(--border)" /><text x={X0 - 6} y={y(g) + 4} textAnchor="end" fill="var(--muted)">{g > 0 ? '+' : '−'}{Math.abs(g)}%</text><text x={X1 + 8} y={y(g) + 4} fill="var(--muted)">{fmt(before * (1 + g / 100)).replace(/\.\d+$/, before < 200 ? '$&' : '')}</text></g>)}
            {band && moments.length > 1 && (
              <g clipPath={`url(#${id})`}>
                <path d={`${line(moments.map((m) => m.q3))}${moments.map((m, n) => (m.q1 === null ? '' : `L${x(n).toFixed(1)} ${y(m.q1).toFixed(1)}`)).reverse().join('')}z`} fill="var(--text)" opacity=".11" />
                <path d={line(moments.map((m) => m.middle))} fill="none" stroke="var(--text)" strokeWidth="2" opacity=".75" />
              </g>
            )}
            <path d={`M${X0} ${y(0).toFixed(1)}H${X1}`} stroke="var(--text)" strokeWidth="1.4" /><text x={X0 - 6} y={y(0) + 4} textAnchor="end" fontWeight="700" fill="var(--text)">0%</text><text x={X1 + 8} y={y(0) + 4} fill="var(--text)">{phone ? Math.round(before).toLocaleString('en-IN') : fmt(before)}</text><text x={X0 + 4} y={y(0) + 15} fill="var(--text)" stroke="var(--bg)" strokeWidth="3" paintOrder="stroke">Yesterday’s close</text>
            {as === 'candles' && c ? <><path d={c.up} fill="var(--green)" stroke="var(--green)" /><path d={c.down} fill="var(--red)" stroke="var(--red)" /></> : <path clipPath={`url(#${id})`} d={line(path)} fill="none" stroke={stock.pct < 0 ? 'var(--red)' : 'var(--green)'} strokeWidth="2.4" strokeLinejoin="round" />}
            {band && middle !== null && k > 20 && <text x={x(k)} y={y(middle) - 10} textAnchor="end" fontWeight="700" fill="var(--text)" stroke="var(--bg)" strokeWidth="4" paintOrder="stroke">Middle stock {move(middle)}</text>}
            {drawn.map((d) => <g key={`${d.n}${d.label}`} data-testid="focus-mark"><path d={`M${x(d.n).toFixed(1)} ${d.y + 6}V${d.to.toFixed(1)}`} stroke="var(--accent)" /><circle cx={x(d.n)} cy={d.y} r="4.5" fill="var(--accent)" /><text x={d.tx} y={d.y - 9} textAnchor="middle" fill="var(--text)" stroke="var(--bg)" strokeWidth="4" paintOrder="stroke">{d.label} {slotLabel(d.n)}</text></g>)}
            {(bars ?? []).map((b) => { const n = slotOf(b.t); return n === null ? null : <rect key={b.t} x={x(n) - bw / 2} y={VOLUME.y + VOLUME.h - (b.v / volume) * VOLUME.h} width={bw} height={Math.max(0.5, (b.v / volume) * VOLUME.h)} fill={b.c >= b.o ? 'var(--green)' : 'var(--red)'} opacity={n > k ? 0.25 : 1} />; })}
            {!phone && <text x={X1 + 8} y={VOLUME.y + 12} fill="var(--muted)"><tspan>Volume at</tspan><tspan x={X1 + 8} dy="14">each candle</tspan></text>}
            {[8, 20, 32, 44, 56, 68].filter((n) => !phone || n % 24 === 8).map((n) => <text key={n} x={x(n)} y="448" textAnchor="middle" fill="var(--muted)">{`${9 + Math.floor((n + 4) / 12)}:00`.padStart(5, '0')}</text>)}
            {point !== null && <path d={`M${x(shown).toFixed(1)} ${TOP}V${BOTTOM}`} stroke="var(--text)" strokeDasharray="3 3" />}
            <rect x={X0} y={TOP - 10} width={X1 - X0} height={BOTTOM - TOP + 10} fill="transparent" onPointerMove={over} onPointerDown={over} onPointerLeave={() => setPoint(null)} />
          </svg>
          <input type="range" min={0} max={last} value={k} aria-label="Time of day" aria-valuetext={`${slotLabel(k)}, ${move(path[k] ?? null)}`} onChange={(e) => { clearTimeout(timer.current); setPlaying(false); setStep(null); const n = Number(e.target.value); setAt(n >= last ? null : n); }} disabled={last === 0} className="stage-time" style={{ left: `calc(var(--u)*${x(0) - 7})`, top: `calc(var(--u)*${VOLUME.y - 4})`, width: `calc(var(--u)*${x(last) - x(0) + 14})`, height: `calc(var(--u)*${VOLUME.h + 8})` }} />
        </div>
      </div>
      {marks && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-[12px]" role="group" aria-label="Which marks">
          {events.data?.status === 'unavailable' ? <span className="text-muted">{CHART_UNAVAILABLE_TEXT[events.data.reason]}</span> : events.isError ? <span className="text-muted">The marks cannot be loaded right now.</span> : EVENT_KINDS.filter((g) => counts.get(g.kind)).map((g) => (
            <label key={g.kind} className="flex min-h-[24px] cursor-pointer items-center gap-1.5 max-[760px]:min-h-[44px]"><input type="checkbox" checked={!hidden.has(g.kind)} onChange={() => setHidden((h) => { const n = new Set(h); if (n.has(g.kind)) n.delete(g.kind); else n.add(g.kind); return n; })} className="accent-[var(--accent)]" />{MARK_WORDS[g.kind]}, {counts.get(g.kind)}</label>
          ))}
          {ok && today.length === 0 && <span className="text-muted">Nothing was seen on its candles {k < last ? 'up to here' : 'today'}.</span>}
          {ok?.stale && <Tag tone="amber">Marks read until {closed(ok.lastClosedAt)}</Tag>}
        </div>
      )}
      {steps.length > 1 && (
        <div className="flex flex-wrap items-center gap-[7px] pt-3">
          <Button className="min-w-[104px]" onClick={press}>{playing ? 'Pause' : current >= steps.length - 1 ? 'Play its day' : 'Carry on'}</Button>
          {!phone && steps.map((s, i) => <Button key={s.name} variant="outline" size="sm" className="!px-3 !text-[13px]" aria-current={current === i ? 'step' : undefined} onClick={() => play(i, false)}>{i + 1}. {s.name}</Button>)}
        </div>
      )}
      <span className="sr-only">Place {index + 1}</span>
    </div>
  );
}

const MARK_WORDS: Record<ChartEventKind, string> = { zone_formed: 'Setup formed', zone_retest: 'Price came back', zone_broken: 'Setup broken', bos: 'Break of structure', sweep: 'Sweep of a swing', fvg: 'Gap left' };

/** Marks one above the other where they would touch; at most the newest twelve, on a phone four. */
function spread(events: readonly ChartEvent[], x: (n: number) => number, top: (n: number) => number, { x0: X0, x1: X1, marks }: Box) {
  const placed: Array<{ n: number; label: string; y: number; to: number; tx: number; l: number; r: number }> = [];
  const once = new Map(events.map((e) => [`${e.at}${e.kind}`, e]));
  for (const e of Array.from(once.values()).slice(-marks)) {
    const n = slotOf(Date.parse(e.at))!;
    const label = MARK_WORDS[e.kind];
    const half = (label.length + 6) * 3.3;
    const tx = Math.max(X0 + half, Math.min(X1 - half, x(n)));
    let y = Math.max(22, top(n) - 28);
    while (y > 22 && placed.some((p) => tx - half < p.r && tx + half > p.l && Math.abs(p.y - y) < 20)) y = Math.max(22, y - 20);
    placed.push({ n, label, y, to: top(n) - 2, tx, l: tx - half, r: tx + half });
  }
  return placed;
}
