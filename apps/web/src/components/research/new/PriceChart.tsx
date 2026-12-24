'use client';

import { useMemo, useState } from 'react';
import type { CandleInterval } from '@startova/types';
import { Section, SegmentedControl, Skeleton, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { tradeHref } from '@/components/markets/StockName';
import { useActiveChart } from '@/lib/hooks/useActiveChart';
import { useCandles } from '@/lib/hooks/useCandles';
import { usePhone } from '@/lib/hooks/usePhone';
import { instrumentBySymbol } from '@/lib/instruments/catalog';

/** How far back, and the candle that fits it. Five years have no source. */
const SPANS: Record<string, { interval: CandleInterval; reach: number; days: number; minutes?: number }> = {
  '1D': { interval: '5m', reach: 5, days: 1, minutes: 5 },
  '1W': { interval: '15m', reach: 7, days: 7, minutes: 15 },
  '1M': { interval: '1h', reach: 31, days: 31, minutes: 60 },
  '1Y': { interval: '1d', reach: 365, days: 366 },
};
const dayOf = (t: Date) => t.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export function PriceChart({ symbol }: { symbol: string }) {
  const [span, setSpan] = useState('1Y');
  const phone = usePhone();
  const { interval, reach, days, minutes } = SPANS[span]!;
  const { candles, status, reason } = useCandles(symbol, interval, reach);
  // "1D" is the last trading day there is, not the last 24 hours.
  const shown = useMemo(() => {
    const last = candles?.[candles.length - 1];
    return days === 1 && last ? candles.filter((c) => dayOf(c.timestamp) === dayOf(last.timestamp)) : candles;
  }, [candles, days]);
  useActiveChart({ seriesKey: `research:${symbol}|${span}`, symbol, venue: instrumentBySymbol(symbol)?.venue ?? null, timeframe: span, surface: 'native', dataMode: 'historical', barCount: shown ? shown.length : 0, drawable: false });
  const height = phone ? 220 : 340;
  return (
    <Section title="Price" divider={false} actions={
      <span className="flex flex-wrap items-center gap-2.5">
        <SegmentedControl label="How far back" value={span} onChange={setSpan} options={Object.keys(SPANS).map((value) => ({ value, label: value }))} />
        <UiLink href={tradeHref(symbol)} className={buttonClasses({ variant: 'outline', className: 'max-[760px]:hidden' })}>Full chart</UiLink>
      </span>
    }>
      {status === 'loading' ? <Skeleton className="w-full" style={{ height }} /> : !shown?.length ? (
        <div className="grid content-center" style={{ height }}><Unavailable reason={reason === 'api-unreachable' ? 'The chart cannot be loaded right now.' : `There is no price history for ${symbol}.`} detail="Nothing is drawn in its place." /></div>
      ) : (
        <ChartFrame candles={shown} height={height} intervalMinutes={minutes} seriesType={phone ? 'area' : 'candlestick'} fitKey={`${symbol}|${span}`} symbol={symbol} showVolume={!phone} aria-label={`${symbol}, ${span}`} />
      )}
    </Section>
  );
}
