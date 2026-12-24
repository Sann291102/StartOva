'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Change, KeyValue, Section, SegmentedControl, Skeleton, Unavailable } from '@startova/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { TradingViewWidget, type TvInterval } from '@/components/charts/TradingViewWidget';
import { useActiveChart } from '@/lib/hooks/useActiveChart';
import { useCandles } from '@/lib/hooks/useCandles';
import { instrumentBySymbol } from '@/lib/instruments/catalog';
import { fxTradingViewSymbol } from '@/lib/markets/tradingViewSymbols';

export interface Pair {
  symbol: string;
  displayName: string;
  ltp: number;
  change: number;
  changePct: number;
  high: number;
  low: number;
}

const CRYPTO_TIMES = { '5m': ['5m', 2, 5], '15m': ['15m', 5, 15], '1H': ['1h', 20, 60], '1D': ['1d', 365, undefined] } as const;
type CryptoTime = keyof typeof CRYPTO_TIMES;
const FX_TIMES: TvInterval[] = ['5m', '15m', '1H', '1D', '1W'];

/** Our own chart, from the candles of the exchange the prices come from. */
function CryptoChart({ symbol, time }: { symbol: string; time: CryptoTime }) {
  const [interval, days, minutes] = CRYPTO_TIMES[time];
  const { candles, status } = useCandles(symbol, interval, days);
  useActiveChart({
    seriesKey: `markets:${symbol}|${time}`,
    symbol,
    venue: instrumentBySymbol(symbol)?.venue ?? 'BINANCE',
    timeframe: time,
    surface: 'native',
    dataMode: 'historical',
    barCount: candles?.length ?? 0,
    drawable: false,
  });
  if (status === 'loading') return <Skeleton className="h-[360px] w-full" />;
  if (!candles) return <Unavailable reason="The chart cannot be loaded right now." detail="The exchange sent no price history. Nothing is drawn in its place." />;
  return <ChartFrame candles={candles} height={360} intervalMinutes={minutes} fitKey={`${symbol}|${time}`} symbol={symbol} showVolume aria-label={`${symbol} chart`} />;
}

/** No candles of ours exist for currencies; TradingView draws them. Tara cannot draw in it and is told so. */
function CurrencyChart({ symbol, time }: { symbol: string; time: TvInterval }) {
  const tv = fxTradingViewSymbol(symbol);
  useActiveChart({ seriesKey: `embed:${tv}|${time}`, symbol, venue: instrumentBySymbol(symbol)?.venue ?? null, timeframe: time, surface: 'embed', dataMode: 'live', barCount: 0, drawable: false });
  return <TradingViewWidget symbol={tv} interval={time} sourceNote="Chart by TradingView. The prices on this page come from Twelve Data, so the two can differ a little." className="min-h-[400px]" />;
}

/**
 * One pair, opened on the page (board "Markets-Crypto"). It never leads to Trade:
 * neither crypto nor currencies can be ordered here, not even on paper.
 */
export function PairChart({ kind, symbol, pair, digits, onClose }: { kind: 'crypto' | 'forex'; symbol: string; pair: Pair | undefined; digits: number; onClose: () => void }) {
  const [cryptoTime, setCryptoTime] = useState<CryptoTime>('1H');
  const [fxTime, setFxTime] = useState<TvInterval>('1H');
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { void top.current?.scrollIntoView({ block: 'nearest' }); }, [symbol]);
  const name = pair?.displayName ?? symbol;
  const figure = (n: number | undefined) => (n == null ? 'No price' : n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  return (
    <div ref={top} className="mb-5 grid scroll-mt-4 grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 max-[1000px]:grid-cols-1">
      <Section
        title={name}
        meta={kind === 'crypto' ? '24 hours, in US dollars' : 'Exchange rate'}
        divider={false}
        actions={
          <>
            {kind === 'crypto'
              ? <SegmentedControl label="Time of one candle" value={cryptoTime} onChange={setCryptoTime} options={(Object.keys(CRYPTO_TIMES) as CryptoTime[]).map((value) => ({ value, label: value }))} />
              : <SegmentedControl label="Time of one candle" value={fxTime} onChange={setFxTime} options={FX_TIMES.map((value) => ({ value, label: value }))} />}
            <Button variant="outline" onClick={onClose}>Close chart</Button>
          </>
        }
      >
        {kind === 'crypto' ? <CryptoChart symbol={symbol} time={cryptoTime} /> : <CurrencyChart symbol={symbol} time={fxTime} />}
      </Section>
      <div>
        <Section title="Pair details" divider={false}>
          <KeyValue
            items={[
              { label: 'Last', value: figure(pair?.ltp) },
              { label: 'Change', value: pair ? `${pair.change > 0 ? '+' : pair.change < 0 ? '−' : ''}${figure(Math.abs(pair.change))}` : 'No price' },
              { label: 'Change %', value: <Change value={pair?.changePct} missing="No price" /> },
              { label: 'High', value: figure(pair?.high) },
              { label: 'Low', value: figure(pair?.low) },
              { label: 'Symbol', value: symbol },
            ]}
          />
        </Section>
        <Section title="Trading" className="mt-5">
          <p className="text-[14px] text-text">Crypto and forex cannot be traded here, not even on paper. The chart opens on this page and never in Trade.</p>
        </Section>
      </div>
    </div>
  );
}
