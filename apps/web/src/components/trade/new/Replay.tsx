'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import type { Candle } from '@startova/types';
import { Button, SegmentedControl, Skeleton, UiLink, Unavailable, cn } from '@startova/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { useCandles } from '@/lib/hooks/useCandles';
import { usePhone } from '@/lib/hooks/usePhone';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { openTime, useWorkspaceStore, type ChartTimeframe } from '@/lib/store/workspaceStore';
import { NOTE_MOST, SPEEDS, TIMES, dayOf, pauseOf, placeOfDay, timeOf, weekly, withNote, type Speed } from '@/lib/trade/charts';
import type { Instrument } from './useTrade';
import { useChartStyle } from './useChartExtras';

/**
 * Board "Trade-Replay": a past market, one candle at a time. The candles are held as they
 * were when the page opened, so no new price can show what is still covered. It has no
 * order form and calls nothing of the paper account.
 */
export function Replay({ instrument, onBack, onStock }: { instrument: Instrument; onBack: () => void; onStock: (symbol: string) => void }) {
  const time = useWorkspaceStore(openTime);
  const { interval, days, minutes } = TIMES[time];
  const { symbol } = instrument;
  const { candles, status, reason } = useCandles(symbol, interval, days);
  const key = `${symbol}|${time}`;
  const held = useRef<{ key: string; candles: Candle[] } | null>(null);
  if (candles && candles.length > 1 && held.current?.key !== key) held.current = { key, candles: time === '1W' ? weekly(candles) : candles };
  const past = held.current?.key === key ? held.current.candles : null;
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24" data-testid="replay">
      {past ? <Player key={key} instrument={instrument} candles={past} time={time} minutes={minutes} onBack={onBack} onStock={onStock} /> : (
        <>
          <header className="flex flex-wrap items-center gap-3 py-3"><Button variant="outline" onClick={onBack}>Back to chart</Button><h1 className="text-[20px] font-bold">Replay, {instrument.name}</h1></header>
          {status === 'loading' ? <Skeleton className="h-[480px] w-full" /> : <Unavailable reason={reason === 'api-unreachable' ? 'The candles cannot be loaded right now.' : 'There is no price history to replay for this time.'} detail="Nothing is drawn in its place." />}
        </>
      )}
    </div>
  );
}

function Player({ instrument, candles, time, minutes, onBack, onStock }: { instrument: Instrument; candles: Candle[]; time: ChartTimeframe; minutes?: number; onBack: () => void; onStock: (symbol: string) => void }) {
  const phone = usePhone();
  const style = useChartStyle();
  const times = useMemo(() => candles.map(timeOf), [candles]);
  const last = times.length - 1;
  const first = Math.max(0, Math.floor(last / 2));
  const [chart, setChart] = useState<Vela | null>(null);
  const [at, setAt] = useState(first);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>('1');
  /** Until the later candles are covered the chart is not shown. */
  const [covered, setCovered] = useState(false);
  const begun = useRef(first);
  const volume = useMemo(() => candles.some((c) => c.volume > 0), [candles]);

  /** Shows the candles up to this one. The last one of all ends the replay: everything is shown. */
  const go = useCallback(async (to: number) => {
    if (!chart) return;
    const next = Math.min(last, Math.max(0, to));
    setPlaying(false);
    setAt(next);
    try { if (next >= last) chart.replay.stop(); else await chart.replay.start({ from: times[next]! }); } catch { /* the chart is being taken down */ }
  }, [chart, last, times]);

  useEffect(() => {
    if (!chart) return undefined;
    const mark = (t: number) => { try { chart.renderer.setExternalCrosshair(t); } catch { /* being taken down */ } };
    const place = (t: number) => { const i = times.indexOf(t); if (i >= 0) setAt(i); mark(t); };
    const off = [
      chart.on('replay:start', (e) => { place(e.cursorTime); setCovered(true); }),
      chart.on('replay:step', (e) => place(e.cursorTime)),
      chart.on('replay:end', (e) => { setPlaying(false); chart.renderer.setExternalCrosshair(null); if (e.reason === 'finished') setAt(last); }),
    ];
    void chart.replay.start({ from: times[begun.current]! }).catch(() => undefined);
    return () => off.forEach((f) => f());
  }, [chart, times, last]);

  const play = async () => {
    if (!chart) return;
    if (playing) { chart.replay.pause(); setPlaying(false); return; }
    if (!chart.replay.state.active) return;
    chart.replay.play(pauseOf(speed));
    setPlaying(true);
  };
  const faster = (s: Speed) => { setSpeed(s); if (playing) chart?.replay.play(pauseOf(s)); };
  const next = () => { chart?.replay.pause(); setPlaying(false); chart?.replay.step(); };
  const from = (day: string) => { if (!day) return; begun.current = Math.min(last - 1, placeOfDay(times, day)); void go(begun.current); };
  const done = at >= last;

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-3">
        <Button variant="outline" onClick={onBack}>Back to chart</Button>
        <h1 className="text-[20px] font-bold max-[760px]:text-[18px]">Replay, {instrument.name}</h1>
        <p className="text-[13px] text-muted">Uncover a past market one candle at a time.</p>
        <label className="ml-auto flex items-center gap-2 text-[13px] text-muted max-[760px]:ml-0">Start from
          <input type="date" min={dayOf(times[0]!)} max={dayOf(times[last - 1]!)} defaultValue={dayOf(times[first]!)} disabled={!chart} onChange={(e) => from(e.target.value)} className="min-h-[36px] rounded-control border border-border2 bg-card px-2.5 text-[14px] text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]" />
        </label>
      </header>
      <div className="flex gap-x-8 gap-y-6 max-[1000px]:flex-col">
        <div className="min-w-0 flex-1">
          <p className="pb-2 text-[13px] font-semibold" data-testid="replay-count">{done ? `All ${times.length} candles shown` : `${at + 1} of ${times.length} candles shown`}<span className="pl-2 font-normal text-muted">{time} candles, up to {new Date(times[at]!).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(minutes ? { hour: '2-digit', minute: '2-digit' } : {}), timeZone: 'Asia/Kolkata' })}</span></p>
          <div className="relative">
            <div className={cn(!covered && 'invisible')}>
              <ChartFrame candles={candles} height={phone ? 330 : 500} fitKey={`replay|${instrument.symbol}|${time}`} intervalMinutes={minutes} symbol={instrument.symbol} showVolume={volume} priceStyle={style} onChartReady={setChart} aria-label={`${instrument.symbol}, ${time} candles, replay`} />
            </div>
            {!covered && <Skeleton className="absolute inset-0" />}
          </div>
          <div role="group" aria-label="Replay" className="mt-3 flex flex-wrap items-center gap-2.5 rounded-card border border-border bg-card px-3.5 py-2.5">
            <Button variant="outline" disabled={!covered || at <= 0} onClick={() => void go(at - 1)}>Back 1</Button>
            <Button disabled={!covered || done} onClick={() => void play()} className="min-w-[88px]">{playing ? 'Pause' : 'Play'}</Button>
            <Button variant="outline" disabled={!covered || done} onClick={next}>Next 1</Button>
            <input type="range" aria-label="Candles shown" aria-valuetext={`${at + 1} of ${times.length}`} min={1} max={times.length} value={at + 1} disabled={!covered} onChange={(e) => void go(Number(e.target.value) - 1)} className="h-6 min-w-[140px] flex-1 accent-[var(--fill)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" />
            <SegmentedControl label="Speed" value={speed} onChange={faster} options={SPEEDS} />
            <Button variant="outline" disabled={!covered} onClick={() => void go(begun.current)}>Start again</Button>
          </div>
        </div>
        <aside aria-label="Beside the replay" className="flex w-[300px] shrink-0 flex-col gap-5 pt-1 max-[1000px]:w-full">
          <section>
            <h2 className="pb-2 text-[14px] font-semibold">Watch for</h2>
            <ul className="flex flex-col gap-2 text-[13px]"><li>Where did the last two lows form?</li>{volume && <li>Did volume grow when the price moved?</li>}<li>Did the candle close, or only touch?</li></ul>
          </section>
          <Notes symbol={instrument.symbol} time={time} onStock={onStock} />
          <section className="border-t border-border pt-4 text-[13px]">
            <h2 className="pb-2 text-[14px] font-semibold">Good to know</h2>
            <p>Replay uses candles that are already loaded. It never touches your paper account. Your price alerts go on watching the real price.</p>
            <UiLink href="/learning" className="mt-2 inline-block text-accent hover:underline">Open Learning</UiLink>
          </section>
        </aside>
      </div>
    </>
  );
}

function Notes({ symbol, time, onStock }: { symbol: string; time: string; onStock: (symbol: string) => void }) {
  const loaded = useSettingsStore((s) => s.loaded);
  const notes = useSettingsStore((s) => s.prefs.replay.notes);
  const save = useSettingsStore((s) => s.replace);
  const mine = notes.find((n) => n.symbol === symbol && n.time === time)?.text ?? '';
  const [text, setText] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const now = text ?? mine;
  const others = Array.from(new Set(notes.filter((n) => n.symbol !== symbol).map((n) => n.symbol)));
  const keep = async () => {
    const next = withNote(notes, { symbol, time, text: now, at: new Date().toISOString() });
    if (!next) { setSaid('Your notes are full. Shorten this one, or empty one you no longer need.'); return; }
    setBusy(true);
    const ok = await save('replay', { notes: next });
    setBusy(false);
    if (ok) setText(null);
    setSaid(ok ? 'Saved.' : 'Not saved. Try again.');
  };
  return (
    <section className="border-t border-border pt-4">
      <h2 className="pb-2 text-[14px] font-semibold"><label htmlFor="replay-notes">Your notes</label></h2>
      <textarea id="replay-notes" rows={5} maxLength={NOTE_MOST} value={now} disabled={!loaded} placeholder="What did you expect, and what happened?" onChange={(e) => { setText(e.target.value); setSaid(''); }} className="w-full rounded-control border border-border2 bg-card px-2.5 py-2 text-[14px] text-text placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" />
      <Button variant="outline" className="mt-1.5 w-full" disabled={!loaded || busy || now === mine} onClick={() => void keep()}>{busy ? 'Saving…' : 'Save my notes'}</Button>
      <p role="status" className="pt-1 text-[12px] text-muted">{said}</p>
      {others.length > 0 && <p className="text-[12px] text-muted">Also noted: {others.map((s, i) => <span key={s}>{i > 0 && ', '}<button type="button" onClick={() => onStock(s)} className="text-accent hover:underline">{s}</button></span>)}</p>}
    </section>
  );
}
