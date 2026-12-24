'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CandleInterval } from '@startova/types';
import { Button, Section, SegmentedControl, Skeleton, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { tradeHref } from '@/components/markets/StockName';
import { useActiveChart } from '@/lib/hooks/useActiveChart';
import { useCandles } from '@/lib/hooks/useCandles';
import { instrumentBySymbol } from '@/lib/instruments/catalog';
import { groupCandles } from '@/lib/markets/candles';
import { DAILY_SPAN, HOME_INDICES } from './useHome';

/** The candle, how many days back, and what several days are put together to. */
const TIMES: Record<string, { interval: CandleInterval; days: number; minutes?: number; by?: 'week' | 'month' }> = {
  '5m': { interval: '5m', days: 5, minutes: 5 },
  '15m': { interval: '15m', days: 15, minutes: 15 },
  '1H': { interval: '1h', days: 60, minutes: 60 },
  '1D': { interval: '1d', days: DAILY_SPAN },
  '1W': { interval: '1d', days: 365, by: 'week' },
  '1M': { interval: '1d', days: 365, by: 'month' },
  '1Y': { interval: '1d', days: 365 },
};

/** The chart of one index. With `onIndex` another one can be chosen in it. */
export function HomeChart({ symbol, name, small, onIndex }: { symbol: string; name: string; small?: boolean; onIndex?: (symbol: string) => void }) {
  const [time, setTime] = useState('1D');
  const [line, setLine] = useState(false);
  const [large, setLarge] = useState(false);
  const { interval, days, minutes, by } = TIMES[time]!;
  const { candles, status, reason } = useCandles(symbol, interval, days);
  const shown = useMemo(() => (candles && by ? groupCandles(candles, by) : candles), [candles, by]);
  useActiveChart({ seriesKey: `home:${symbol}|${time}`, symbol, venue: instrumentBySymbol(symbol)?.venue ?? null, timeframe: time, surface: 'native', dataMode: 'historical', barCount: shown?.length ?? 0, drawable: false });
  useEffect(() => {
    if (!large) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setLarge(false); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [large]);

  return (
    <Section
      title={name}
      meta={small ? undefined : 'Market overview'}
      className={cn(large && 'fixed inset-0 z-50 overflow-auto bg-bg p-5')}
      actions={small ? <UiLink href={tradeHref(symbol)} className="text-[12px] text-accent hover:underline">Open in Trade</UiLink> : (
        <span className="flex flex-wrap items-center gap-2.5">
          {onIndex && <SegmentedControl label="Index" value={symbol} onChange={onIndex} options={HOME_INDICES.map((i) => ({ value: i.symbol as string, label: i.name }))} />}
          <SegmentedControl label="Time" value={time} onChange={setTime} options={Object.keys(TIMES).map((value) => ({ value, label: value }))} />
          <SegmentedControl label="Kind of chart" value={line ? 'line' : 'candles'} onChange={(v) => setLine(v === 'line')} options={[{ value: 'candles', label: 'Candles' }, { value: 'line', label: 'Line' }]} />
          <Button variant="outline" aria-pressed={large} onClick={() => setLarge(!large)}>{large ? 'Smaller' : 'Larger'}</Button>
          <UiLink href={tradeHref(symbol)} className={buttonClasses()}>Open in Trade</UiLink>
        </span>
      )}
    >
      {status === 'loading' ? (
        <Skeleton className="h-[340px] w-full" />
      ) : !shown ? (
        <div className="grid h-[340px] content-center"><Unavailable reason={reason === 'api-unreachable' ? 'The chart cannot be loaded right now.' : `There is no price history for ${name} at this time step.`} detail="Nothing is drawn in its place." /></div>
      ) : (
        <ChartFrame candles={shown} height={large ? 640 : 340} intervalMinutes={minutes} seriesType={line ? 'area' : 'candlestick'} fitKey={`${symbol}|${time}|${line}`} symbol={symbol} showVolume aria-label={`${name}, ${time}`} />
      )}
    </Section>
  );
}
