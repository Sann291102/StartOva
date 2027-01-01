import type { Candle } from '@startova/types';
import { atr, ema, macd, rsi, vwap } from '@startova/strategy-core';
import type { IndicatorOutcome, IndicatorSpec, SeriesMeasurement, SeriesPoint } from '../contract';

const refuse = (id: IndicatorSpec['id'], reason: string, steps: string[]): IndicatorOutcome => ({ id, refused: true, reason, steps });

function series(id: IndicatorSpec['id'], name: string, pane: SeriesMeasurement['pane'], points: SeriesPoint[], period: number, because: string, readout: { construct: string; anchoring: string; validity: string; readingFrame: string }, steps: string[]): IndicatorOutcome {
  if (points.length === 0) return refuse(id, `These bars cannot support ${name}.`, steps);
  if (points.some((p) => !Number.isFinite(p.value) || p.bar < 0)) return refuse(id, `${name} produced a value that is not a number.`, steps);
  return {
    id,
    source: `${id}@${period}`,
    measurements: [{ kind: 'series', name, pane, points }],
    settings: { period: { value: period, origin: 'convention', conclusive: true, because } },
    readout,
    steps,
  };
}

function closes(candles: readonly Candle[]): number[] {
  return candles.map((c) => c.close);
}

export const emaIndicator: IndicatorSpec = {
  id: 'ema',
  label: 'Draw the exponential moving average',
  run(candles) {
    const period = 21;
    const steps = [`Scanned ${candles.length} bars for EMA ${period}`];
    if (candles.length < period) return refuse('ema', `EMA ${period} needs at least ${period} bars; these have ${candles.length}.`, steps);
    const values = ema(closes(candles), period);
    const points = values.map((value, bar) => ({ bar, value })).slice(period - 1);
    return series('ema', `EMA ${period}`, 'price', points, period, `${period} is the conventional span used elsewhere in StartOva.`, {
      construct: `Each point is the exponential average of closes with span ${period}.`,
      anchoring: 'The closes of these bars.',
      validity: 'Wrong if a close in the input is missing or the span is not 21.',
      readingFrame: 'Where the average of recent closes sits. It does not say what price will do next.',
    }, steps);
  },
};

export const rsiIndicator: IndicatorSpec = {
  id: 'rsi',
  label: 'Draw RSI',
  run(candles) {
    const period = 14;
    const steps = [`Scanned ${candles.length} bars for RSI ${period}`];
    if (candles.length < period + 1) return refuse('rsi', `RSI ${period} needs more than ${period} bars; these have ${candles.length}.`, steps);
    const points: SeriesPoint[] = [];
    const values = closes(candles);
    for (let i = period; i < values.length; i++) {
      const value = rsi(values.slice(0, i + 1), period);
      if (value !== null) points.push({ bar: i, value });
    }
    return series('rsi', `RSI ${period}`, 'oscillator', points, period, `${period} is the published RSI period.`, {
      construct: `Wilder-style RSI over ${period} closes, using strategy-core.`,
      anchoring: 'The closes of these bars.',
      validity: 'Wrong if fewer than 15 closes are present.',
      readingFrame: 'How one-sided recent closes have been, from 0 to 100. It is not a buy or sell line.',
    }, steps);
  },
};

export const vwapIndicator: IndicatorSpec = {
  id: 'vwap',
  label: 'Draw VWAP',
  run(candles) {
    const steps = [`Scanned ${candles.length} bars for VWAP`];
    if (candles.length < 1) return refuse('vwap', 'VWAP needs at least one bar.', steps);
    if (candles.every((c) => c.volume === 0)) return refuse('vwap', 'VWAP needs volume; these bars have none.', steps);
    const points: SeriesPoint[] = [];
    for (let i = 0; i < candles.length; i++) {
      const value = vwap([...candles.slice(0, i + 1)]);
      if (value !== null) points.push({ bar: i, value });
    }
    return series('vwap', 'VWAP', 'price', points, 0, 'VWAP uses every bar passed in, which is the session the caller loaded.', {
      construct: 'The volume-weighted average of typical price over the bars so far.',
      anchoring: 'High, low, close and volume of these bars.',
      validity: 'Wrong if volume is missing.',
      readingFrame: 'Where volume has traded on these bars. It does not say what to do.',
    }, steps);
  },
};

export const macdIndicator: IndicatorSpec = {
  id: 'macd',
  label: 'Draw MACD',
  run(candles) {
    const steps = [`Scanned ${candles.length} bars for MACD`];
    if (candles.length < 35) return refuse('macd', `MACD needs at least 35 bars; these have ${candles.length}.`, steps);
    const points: SeriesPoint[] = [];
    const values = closes(candles);
    for (let i = 34; i < values.length; i++) {
      const row = macd(values.slice(0, i + 1));
      if (row) points.push({ bar: i, value: row.histogram });
    }
    return series('macd', 'MACD histogram', 'oscillator', points, 12, '12, 26 and 9 are the published MACD periods.', {
      construct: 'The MACD histogram: 12-period EMA minus 26-period EMA, minus its 9-period signal.',
      anchoring: 'The closes of these bars.',
      validity: 'Wrong below 35 bars.',
      readingFrame: 'How far the fast average is from the slow one, after the signal line. It is not a trade.',
    }, steps);
  },
};

export const atrIndicator: IndicatorSpec = {
  id: 'atr',
  label: 'Draw ATR',
  run(candles) {
    const period = 14;
    const steps = [`Scanned ${candles.length} bars for ATR ${period}`];
    if (candles.length < period + 1) return refuse('atr', `ATR ${period} needs more than ${period} bars; these have ${candles.length}.`, steps);
    const points: SeriesPoint[] = [];
    for (let i = period; i < candles.length; i++) {
      const value = atr([...candles.slice(0, i + 1)], period);
      if (value !== null) points.push({ bar: i, value });
    }
    return series('atr', `ATR ${period}`, 'oscillator', points, period, `${period} is the conventional ATR lookback.`, {
      construct: `Average true range over ${period} bars, including gaps.`,
      anchoring: 'High, low and previous close of these bars.',
      validity: 'Wrong below 15 bars.',
      readingFrame: 'How wide a typical bar has been, in price points. It is not a stop and not a target.',
    }, steps);
  },
};
