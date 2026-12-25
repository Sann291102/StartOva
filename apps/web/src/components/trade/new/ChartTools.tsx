'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Vela } from '@luxalgo/vela';
import type { Candle } from '@startova/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SelectInput, Skeleton, Toggle, UiLink, Unavailable, cn } from '@startova/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { createAlert, fetchAlerts, type AlertKind } from '@/lib/alerts';
import { ApiError } from '@/lib/api';
import { fmt } from '@/lib/format';
import { useCandles } from '@/lib/hooks/useCandles';
import { qk } from '@/lib/query/keys';
import { HEADLINE_INDICES } from '@/lib/reference/instruments';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { openTime, useWorkspaceStore, type ChartTimeframe } from '@/lib/store/workspaceStore';
import { CHART_STYLES, TIMES, dayOf, isAlertLine, lineNow, placeOfDay, timeOf, weekly, type ChartStyle, type LineNow } from '@/lib/trade/charts';
import { ChooseStock } from './ChooseStock';
import type { Instrument } from './useTrade';
import { useChartEvents, useCompare } from './useChartExtras';

interface Shown { instrument: Instrument; candles: Candle[]; time: ChartTimeframe; style: ChartStyle }
const HEIGHT = 290;
const date = 'min-h-[36px] rounded-control border border-border2 bg-card px-2.5 text-[14px] text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]';
const TOOLS = [
  { tool: 'magnifier', name: 'Magnifier', does: 'Drag a box to see a shorter time inside it', action: 'Use it' },
  { tool: 'anchoredvwap', name: 'Average from a day', does: 'Volume-weighted average price from the day you pick', action: 'Use it' },
  { tool: null, name: 'Save picture', does: 'The chart as an image, with the Vela name on it', action: 'On the chart' },
  { tool: null, name: 'Undo and redo', does: 'For every drawing, until you leave the chart', action: 'On the chart' },
  { tool: null, name: 'Drawing list', does: 'Name, hide, lock or group your drawings', action: 'On the chart' },
] as const;

/** Board "Trade-Chart-Tools": every tool on candles of the open stock. What is chosen here holds on the chart of Trade too. */
export function ChartTools({ instrument, compare, onCompare, onBack, onTool }: { instrument: Instrument; compare: string | null; onCompare: (symbol: string | null) => void; onBack: () => void; onTool: (tool: string | null) => void }) {
  const time = useWorkspaceStore(openTime);
  const { interval, days } = TIMES[time];
  const { candles: read, status, reason } = useCandles(instrument.symbol, interval, days);
  const candles = useMemo(() => (read && time === '1W' ? weekly(read) : read), [read, time]);
  const charts = useSettingsStore((s) => s.prefs.charts);
  const save = useSettingsStore((s) => s.update);
  const shown = candles?.length ? { instrument, candles, time, style: charts.style } : null;
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24" data-testid="chart-tools">
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-1 py-3">
        <h1 className="text-[20px] font-bold max-[760px]:text-[18px]">Chart tools</h1>
        <p className="text-[13px] text-muted">{instrument.name}, {time} candles. What you choose here holds on your chart too.</p>
        <Button variant="outline" className="ml-auto max-[760px]:ml-0" onClick={onBack}>Back to chart</Button>
      </header>
      <div className="grid grid-cols-2 gap-3.5 max-[1000px]:grid-cols-1">
        {shown ? <><CompareTwo {...shown} symbol={compare} onSymbol={onCompare} /><Events {...shown} on={charts.events} onChange={(events) => void save('charts', { events })} /><LineAlert {...shown} /><Range {...shown} /></> : (
          <Card title={instrument.name} className="col-span-full">{status === 'loading' ? <Skeleton className="h-[290px] w-full" /> : <Unavailable reason={reason === 'api-unreachable' ? 'The candles cannot be loaded right now.' : 'There is no price history for this time.'} detail="Nothing is drawn in its place." />}</Card>
        )}
        <Card title="Nine chart styles" text="The style you choose holds on every chart of Trade.">
          <div role="group" aria-label="Chart style" className="grid grid-cols-3 gap-2 max-[480px]:grid-cols-2">
            {CHART_STYLES.map((s) => <button key={s.value} type="button" aria-pressed={charts.style === s.value} onClick={() => void save('charts', { style: s.value })} className={cn('min-h-[44px] rounded-control border px-3 text-left text-[14px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent', charts.style === s.value ? 'border-accent bg-accent-bg text-accent' : 'border-border2 hover:bg-hover')}>{s.label}</button>)}
          </div>
        </Card>
        <Card title="Also on your chart">
          <table className="w-full text-left text-[13px]">
            <caption className="sr-only">More tools of the chart</caption>
            <thead><tr className="border-b border-border2 text-[12px] text-muted"><th className="py-1.5 font-semibold">Tool</th><th className="font-semibold">What it does</th><th><span className="sr-only">Open</span></th></tr></thead>
            <tbody>{TOOLS.map((t) => <tr key={t.name} className="border-b border-border"><th scope="row" className="py-1.5 pr-3 font-semibold">{t.name}</th><td className="pr-3">{t.does}</td><td className="text-right"><button type="button" aria-label={`${t.name}: ${t.action.toLowerCase()}`} onClick={() => onTool(t.tool)} className="min-h-[24px] whitespace-nowrap text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">{t.action}</button></td></tr>)}</tbody>
          </table>
        </Card>
      </div>
      <p className="pt-3 text-[12px] text-muted">Every chart in StartOva is drawn by Vela. Its name stands under each one.</p>
    </div>
  );
}

function Card({ title, text, children, className }: { title: string; text?: string; children: ReactNode; className?: string }) {
  return <section aria-label={title} className={cn('min-w-0 rounded-card border border-border bg-card p-4', className)}><h2 className="text-[16px] font-semibold">{title}</h2>{text && <p className="pb-2 pt-1 text-[13px] text-muted">{text}</p>}{children}</section>;
}

const nameOf = (symbol: string) => HEADLINE_INDICES.find((i) => i.symbol === symbol)?.name ?? symbol;
/** What moved since the first candle that both have. */
const moved = (candles: readonly Candle[], since: number) => { const first = candles.find((c) => timeOf(c) >= since), last = candles[candles.length - 1]; return first && last ? (last.close / first.close - 1) * 100 : null; };
const signed = (n: number | null) => (n === null ? '' : ` ${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`);

function CompareTwo({ instrument, candles, time, style, symbol, onSymbol }: Shown & { symbol: string | null; onSymbol: (symbol: string | null) => void }) {
  const [choosing, setChoosing] = useState(false);
  const { compare, missing } = useCompare(symbol, time);
  const since = compare ? Math.max(timeOf(candles[0]!), timeOf(compare.candles[0]!)) : 0;
  return (
    <Card title="Compare two" text="Both start at 0% at the left edge, so you see which moved more.">
      <p className="flex min-h-[28px] flex-wrap items-center gap-x-4 text-[13px]"><span><b>{instrument.name}</b>, {CHART_STYLES.find((s) => s.value === style)!.label.toLowerCase()}{compare && signed(moved(candles, since))}</span>{symbol && <span className="text-amber"><b>{nameOf(symbol)}</b>, line{compare && signed(moved(compare.candles, since))}</span>}
        <span className="ml-auto flex gap-2">{symbol && <button type="button" onClick={() => onSymbol(null)} className="min-h-[24px] text-accent hover:underline max-[760px]:min-h-[44px]">Remove</button>}<button type="button" onClick={() => setChoosing(true)} className="min-h-[24px] text-accent hover:underline max-[760px]:min-h-[44px]">{symbol ? 'Change' : 'Choose the second one'}</button></span></p>
      {missing && <p className="text-[13px] text-muted">There are no {time} candles of {nameOf(symbol!)}.</p>}
      <ChartFrame candles={candles} height={HEIGHT} compare={compare} priceStyle={style} fitKey={`compare|${instrument.symbol}|${time}`} intervalMinutes={TIMES[time].minutes} symbol={instrument.symbol} aria-label={`${instrument.symbol} compared`} />
      <ChooseStock open={choosing} title={`Compare with ${instrument.name}`} action="Compare" not={instrument.symbol} onClose={() => setChoosing(false)} onChosen={onSymbol} />
    </Card>
  );
}

function Events({ instrument, candles, time, style, on, onChange }: Shown & { on: boolean; onChange: (on: boolean) => void }) {
  const [chart, setChart] = useState<Vela | null>(null);
  const { count, failed } = useChartEvents(chart, instrument.symbol);
  return (
    <Card title="Events on the time line" text="Board meetings and news sit under the day they happened. Press one to read it.">
      <div className="flex min-h-[28px] flex-wrap items-center gap-x-4 text-[13px]"><Toggle label="Also on my chart" checked={on} onChange={onChange} /><span className="ml-auto text-muted" data-testid="chart-events">{failed ? 'The events cannot be loaded right now.' : count === null ? '' : count === 0 ? `No event is known for ${instrument.name}.` : `${count} known`}</span></div>
      <ChartFrame candles={candles} height={HEIGHT} priceStyle={style} fitKey={`events|${instrument.symbol}|${time}`} intervalMinutes={TIMES[time].minutes} symbol={instrument.symbol} onChartReady={setChart} aria-label={`${instrument.symbol} with events`} />
    </Card>
  );
}

const said = (err: unknown) => (err instanceof ApiError && err.status !== 500 && err.message ? err.message : 'No answer arrived. Look at your alerts before you try again.');

function LineAlert({ instrument, candles, time, style }: Shown) {
  const client = useQueryClient();
  const person = useSessionStore((s) => s.user?.id ?? 'local');
  const [chart, setChart] = useState<Vela | null>(null);
  const [lines, setLines] = useState<Array<{ id: string; now: LineNow | null }>>([]);
  const [picked, setPicked] = useState('');
  const [kind, setKind] = useState<AlertKind>('LINE_ABOVE');
  const list = useQuery({ queryKey: qk.alerts(), queryFn: fetchAlerts });
  const times = useMemo(() => candles.map(timeOf), [candles]);
  const at = useRef(times);
  at.current = times;
  useEffect(() => {
    if (!chart) return undefined;
    // The newest line first.
    const read = () => setLines(chart.drawings.all().filter((d) => isAlertLine(d) && d.visible).sort((a, b) => b.createdAt - a.createdAt).map((d) => ({ id: d.id, now: lineNow(d, at.current) })));
    read();
    const off = [chart.on('drawing:created', read), chart.on('drawing:edited', read), chart.on('drawing:removed', read), chart.on('drawing:history', read), chart.on('drawing:replaced', read)];
    return () => off.forEach((f) => f());
  }, [chart, times.length]);
  const line = lines.find((l) => l.id === picked) ?? lines[0] ?? null;
  const send = useMutation({
    mutationFn: (now: LineNow) => createAlert({ symbol: instrument.symbol, kind, value: now.value, byEmail: false, line: { from: new Date(now.from).toISOString(), step: now.step, minutes: TIMES[time].minutes } }),
    onSettled: () => client.invalidateQueries({ queryKey: qk.alerts() }),
  });
  const full = !!list.data && list.data.used >= list.data.limit;
  const week = time === '1W';
  return (
    <Card title="An alert on your own line" text="Draw a line. StartOva tells you when the price crosses it.">
      <ChartFrame key={person} candles={candles} height={HEIGHT} priceStyle={style} fitKey={`${instrument.symbol}|${time}`} intervalMinutes={TIMES[time].minutes} symbol={instrument.symbol} showDrawingToolbar toolsOpen={false} persistenceScope={person} persistenceKey={`${instrument.symbol}|${time}`} onChartReady={setChart} aria-label={`${instrument.symbol} with my lines`} />
      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2.5 text-[13px]" data-testid="line-alert">
        <Button variant="outline" disabled={!chart} onClick={() => chart?.drawings.setTool('trendline')}>Draw a line</Button>
        {week ? <span className="text-muted">Choose daily or shorter candles on the chart to set an alert.</span> : !line ? <span className="text-muted">Press it, then two places on the chart.</span> : (
          <>
            {lines.length > 1 && <SelectInput aria-label="Which line" value={line.id} onChange={(e) => { setPicked(e.target.value); chart?.drawings.select(e.target.value); }}>{lines.map((l, i) => <option key={l.id} value={l.id}>{i === 0 ? 'The newest line' : `Line ${i + 1}`}{l.now ? `, now ${fmt(l.now.value)}` : ''}</option>)}</SelectInput>}
            <SelectInput aria-label="Tell me when" value={kind} onChange={(e) => { setKind(e.target.value as AlertKind); send.reset(); }}><option value="LINE_ABOVE">Price goes above my line</option><option value="LINE_BELOW">Price goes below my line</option></SelectInput>
            <Button disabled={!line.now || send.isPending || full} onClick={() => line.now && send.mutate(line.now)}>{send.isPending ? 'Saving…' : 'Set alert'}</Button>
            {list.data && <span className="text-muted">{list.data.used} of {list.data.limit} used</span>}
          </>
        )}
      </div>
      {!week && line && <p className="pt-1.5 text-[12px] text-muted">{line.now ? `Your line stands at ${fmt(line.now.value)} now and is carried on to the right. The alert keeps the line as it is when you set it.` : 'Both ends of this line must stand on candles, one after the other.'}</p>}
      {send.isError && <p role="alert" className="pt-1.5 text-[13px] text-down-text">{said(send.error)}</p>}
      {send.isSuccess && <p role="status" className="pt-1.5 text-[13px] text-up-text">The alert is on. <UiLink href="/notifications?view=alerts" className="text-accent hover:underline">See my alerts</UiLink></p>}
      {full && <p className="pt-1.5 text-[12px] text-muted">All your alerts are in use. <UiLink href="/notifications?view=alerts" className="text-accent hover:underline">Delete one first</UiLink></p>}
    </Card>
  );
}

function Range({ instrument, candles, time, style }: Shown) {
  const [chart, setChart] = useState<Vela | null>(null);
  const times = useMemo(() => candles.map(timeOf), [candles]);
  const [from, setFrom] = useState(() => dayOf(times[Math.floor(times.length * 0.6)]!));
  const [to, setTo] = useState(() => dayOf(times[times.length - 1]!));
  const volume = useMemo(() => candles.some((c) => c.volume > 0), [candles]);
  const [i, j] = [placeOfDay(times, from), placeOfDay(times, to)];
  const possible = volume && i < j;
  const now = useRef(candles);
  now.current = candles;
  useEffect(() => {
    if (!chart || !possible) return undefined;
    const part = now.current.slice(i, j + 1);
    const drawn = chart.drawings.add('fixedrangevp', { anchors: [{ time: timeOf(part[0]!), price: Math.max(...part.map((c) => c.high)) }, { time: timeOf(part[part.length - 1]!), price: Math.min(...part.map((c) => c.low)) }] });
    return () => { try { if (drawn) chart.drawings.remove(drawn.id); } catch { /* being taken down */ } };
  }, [chart, possible, i, j]);
  return (
    <Card title="Volume over a range" text="Pick two dates. The bars show at which prices the most shares changed hands.">
      {volume ? (
        <div className="flex min-h-[36px] flex-wrap items-center gap-x-3 gap-y-1 pb-2 text-[13px] text-muted">
          <label className="flex items-center gap-2">From <input type="date" className={date} min={dayOf(times[0]!)} max={dayOf(times[times.length - 1]!)} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className="flex items-center gap-2">to <input type="date" className={date} min={dayOf(times[0]!)} max={dayOf(times[times.length - 1]!)} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
          {i >= j && <span role="alert" className="text-down-text">The first date must be before the second.</span>}
        </div>
      ) : <p className="pb-2 text-[13px]">{instrument.name} has no volume of its own. Open a stock to see this.</p>}
      <ChartFrame candles={candles} height={HEIGHT} priceStyle={style} fitKey={`range|${instrument.symbol}|${time}`} intervalMinutes={TIMES[time].minutes} symbol={instrument.symbol} hasVolume={volume} onChartReady={setChart} aria-label={`${instrument.symbol}, volume over a range`} />
    </Card>
  );
}
