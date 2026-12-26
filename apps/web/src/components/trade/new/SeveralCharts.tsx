'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Vela } from '@luxalgo/vela';
import { Button, Change, FreshnessStamp, SegmentedControl, Skeleton, Unavailable, cn } from '@startova/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { fmt } from '@/lib/format';
import { useCandles } from '@/lib/hooks/useCandles';
import { usePhone } from '@/lib/hooks/usePhone';
import { usePrices } from '@/lib/hooks/usePrices';
import { eachOnce } from '@/lib/markets/stocks';
import { freshnessOf, useFreshness } from '@/lib/markets/useFreshness';
import { HEADLINE_INDICES } from '@/lib/reference/instruments';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { COUNTS, MANY_TIMES, TIMES, withSymbol, withTime, type ManyCharts } from '@/lib/trade/charts';
import { ChooseStock } from './ChooseStock';
import { useChartStyle } from './useChartExtras';

const WORDS = { 1: 'One chart', 2: 'Two charts', 4: 'Four charts', 8: 'Eight charts' } as const;
const NUMBERS = COUNTS.map((n) => ({ value: String(n), label: String(n) }));

/** Board "Trade-Multi-Chart": up to eight charts side by side. There is no order form on this page. */
export function SeveralCharts({ onBack }: { onBack: () => void }) {
  const kept = useSettingsStore((s) => s.prefs.charts);
  const loaded = useSettingsStore((s) => s.loaded);
  const save = useSettingsStore((s) => s.replace);
  const phone = usePhone();
  const [chosen, setChosen] = useState(0);
  const [changing, setChanging] = useState<number | null>(null);
  const at = Math.min(chosen, kept.count - 1);
  const put = (next: ManyCharts) => void save('charts', next);
  const shown = kept.charts.slice(0, kept.count);

  // Only the chart under the hand moves the others, so two charts never push each other in a circle.
  const charts = useRef<Array<Vela | null>>([]);
  const leader = useRef(-1);
  const together = useRef(kept.together);
  together.current = kept.together;
  const others = (i: number, run: (c: Vela) => void) => charts.current.forEach((c, j) => { if (c && j !== i) try { run(c); } catch { /* being taken down */ } });
  const ready = useCallback((i: number, chart: Vela | null) => {
    charts.current[i] = chart;
    if (!chart) return;
    chart.on('viewport:changed', (view) => { if (leader.current === i && together.current.time) others(i, (c) => c.setVisibleRange(view)); });
    chart.renderer.onCrosshairMove((e) => { if (leader.current === i && together.current.pointer) others(i, (c) => c.renderer.setExternalCrosshair(e.time)); });
  }, []);
  const lead = useCallback((i: number) => {
    leader.current = i;
    try { charts.current[i]?.renderer.setExternalCrosshair(null); } catch { /* being taken down */ }
  }, []);
  const leave = useCallback((i: number) => others(i, (c) => c.renderer.setExternalCrosshair(null)), []);
  useEffect(() => { if (!kept.together.pointer) others(-1, (c) => c.renderer.setExternalCrosshair(null)); }, [kept.together.pointer]);

  const box = (key: keyof ManyCharts['together'], label: string) => (
    <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-[14px] text-text max-[760px]:min-h-[44px]"><input type="checkbox" checked={kept.together[key]} onChange={(e) => put({ ...kept, together: { ...kept.together, [key]: e.target.checked } })} className="h-4 w-4 accent-[var(--fill)]" />{label}</label>
  );
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24" data-testid="several-charts">
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-3">
        <Button variant="outline" onClick={onBack}>Back to one chart</Button>
        <h1 className="text-[20px] font-bold max-[760px]:text-[18px]">{WORDS[kept.count]}</h1>
        <SegmentedControl label="How many charts" value={String(kept.count)} onChange={(v) => put({ ...kept, count: COUNTS.find((n) => String(n) === v)! })} options={NUMBERS} />
        <span role="group" aria-label="Move together" className="ml-auto flex flex-wrap items-center gap-x-4 text-[13px] text-muted max-[760px]:ml-0">Move together: {box('time', 'Time')}{box('pointer', 'Pointer')}{box('symbol', 'Symbol')}</span>
        <SegmentedControl label={kept.together.time ? 'Time of one candle, all charts' : 'Time of one candle, the chosen chart'} value={kept.charts[at]!.time} onChange={(t) => put(withTime(kept, at, t))} options={MANY_TIMES.map((value) => ({ value, label: value }))} />
      </header>
      {!loaded ? <Skeleton className="h-[640px] w-full" /> : (
        <div className={cn('grid gap-3', kept.count === 1 || phone ? 'grid-cols-1' : kept.count === 8 ? 'grid-cols-4 max-[1500px]:grid-cols-2' : 'grid-cols-2 max-[1000px]:grid-cols-1')}>
          {shown.map((c, i) => <One key={i} at={i} symbol={c.symbol} time={c.time} height={phone ? 230 : kept.count === 1 ? 560 : kept.count === 2 ? 480 : 270} chosen={i === at && kept.count > 1} onChoose={setChosen} onReady={ready} onLead={lead} onLeave={leave} onChange={setChanging} />)}
        </div>
      )}
      <p className="pt-3 text-[13px] text-muted">{kept.count > 1 && kept.together.pointer && !phone ? 'Point at one chart and the same time is marked on all of them. ' : ''}{kept.together.time ? '' : 'Press a chart to choose it, then its time. '}Eight charts are the most offered here.</p>
      <ChooseStock open={changing !== null} title={kept.together.symbol ? 'Change every chart' : `Change chart ${(changing ?? 0) + 1}`} action="Show it" onClose={() => setChanging(null)} onChosen={(symbol) => put(withSymbol(kept, changing ?? 0, symbol))} />
    </div>
  );
}

function One({ at, symbol, time, height, chosen, onChoose, onReady, onLead, onLeave, onChange }: { at: number; symbol: string; time: ManyCharts['charts'][number]['time']; height: number; chosen: boolean; onChoose: (i: number) => void; onReady: (i: number, chart: Vela | null) => void; onLead: (i: number) => void; onLeave: (i: number) => void; onChange: (i: number) => void }) {
  const { interval, days, minutes } = TIMES[time];
  const { candles, status, reason } = useCandles(symbol, interval, days);
  const { quotes, stocks, etfs, commodities } = usePrices();
  const quote = useMemo(() => [...(quotes ?? []), ...eachOnce(stocks), ...(etfs ?? []), ...(commodities ?? [])].find((q) => q.symbol === symbol), [quotes, stocks, etfs, commodities, symbol]);
  const feed = useFreshness();
  const style = useChartStyle();
  const name = HEADLINE_INDICES.find((x) => x.symbol === symbol)?.name ?? symbol;
  const price = quote?.ltp ?? null;
  return (
    <section aria-label={`Chart ${at + 1}, ${name}`} onPointerEnter={() => onLead(at)} onPointerLeave={() => onLeave(at)} onPointerDown={() => { onLead(at); onChoose(at); }} onFocus={() => onChoose(at)} className={cn('min-w-0 rounded-card border bg-card px-3 pb-2 pt-2.5', chosen ? 'border-accent' : 'border-border')}>
      <header className="flex flex-wrap items-center gap-x-2.5 pb-1.5 text-[14px]">
        <h2 className="font-bold">{name}</h2><span className="tabular-nums">{price !== null ? fmt(price) : 'No price'}</span><Change value={quote?.changePct} missing="" />
        <span className="ml-auto flex items-center gap-2 text-[12px] text-muted">{time}<FreshnessStamp {...freshnessOf(feed, quote)} /><button type="button" aria-label={`Change chart ${at + 1}`} onClick={() => onChange(at)} className="min-h-[24px] rounded-tag px-1 text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">Change</button></span>
      </header>
      {candles?.length ? (
        <ChartFrame candles={candles} height={height} liveLast={price ?? undefined} fitKey={`several|${at}|${symbol}|${time}`} intervalMinutes={minutes} symbol={symbol} priceStyle={style} showVolume={candles.some((c) => c.volume > 0)} onChartReady={(c) => onReady(at, c)} aria-label={`${symbol}, ${time} candles`} />
      ) : status === 'loading' ? <Skeleton className="w-full"><span className="block" style={{ height }} /></Skeleton> : <div className="grid place-items-center" style={{ height }}><Unavailable className="items-center text-center" reason={reason === 'api-unreachable' ? 'This chart cannot be loaded right now.' : 'There is no price history for this time.'} /></div>}
    </section>
  );
}
