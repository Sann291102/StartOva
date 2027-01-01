import type { Candle } from '@startova/types';
import {
  annualisedVolatilityPct,
  atr,
  cci,
  classicPivots,
  macd,
  roc,
  rsi,
  sessionsOnSameSideOfSma,
  sma,
  stochasticK,
  williamsR,
} from '@startova/strategy-core';
import { isRefusal, supportResistance } from '@startova/indicators';
import type { EvidenceItem, SupportResistanceLevel, TechnicalsReport } from './technicals.types';

/**
 * Builds the Research technicals report from COMPLETE daily bars. Pure: no
 * I/O, so every reading here is unit-tested against known inputs.
 *
 * All indicator math comes from `@startova/strategy-core` and support and
 * resistance from `@startova/indicators`, the same code Intelligence, Tara and
 * the paper agents use (Task 3, 2026-12-22). Nothing is computed in the browser.
 */

export const MIN_BARS = 30;
const SERIES_BARS = 60;
const YEAR_BARS = 252;

const fmt = (n: number, digits = 2) => n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (n: number, digits = 1) => `${Math.abs(n).toFixed(digits)}%`;
const day = (d: Date) => d.toISOString().slice(0, 10);

function unavailable(id: string, label: string, unit: EvidenceItem['unit'], method: string, reason: string): EvidenceItem {
  return { id, label, kind: 'unavailable', value: null, unit, method, reading: null, reason };
}

function needBars(n: number, bars: number) {
  return `Needs ${n} complete daily bars; ${bars} are available.`;
}

export interface ReportMeta {
  symbol: string;
  market: 'INDIA' | 'US' | 'CRYPTO';
  source: string;
  formingBarExcluded: boolean;
  now: Date;
}

export function buildTechnicalsReport(candles: Candle[], meta: ReportMeta): TechnicalsReport {
  const base = {
    symbol: meta.symbol,
    market: meta.market,
    source: meta.source,
    interval: '1d' as const,
    generatedAt: meta.now.toISOString(),
    formingBarExcluded: meta.formingBarExcluded,
    note: 'Descriptive only: what the data shows and how each number is calculated. Nothing here says what to trade.',
  };
  const bars = candles.length;
  if (bars < MIN_BARS) {
    return {
      ...base,
      status: 'unavailable',
      reason: bars === 0 ? 'No complete daily candles were returned for this symbol.' : `Only ${bars} complete daily bars are available; at least ${MIN_BARS} are needed.`,
      asOf: bars ? candles[bars - 1].timestamp.toISOString() : null,
      bars,
      verified: [],
      indicators: [],
      observations: [],
      supportResistance: { kind: 'unavailable', method: SR_METHOD, levels: [], reason: 'Not enough history.' },
      floorPivots: { kind: 'unavailable', method: PIVOT_METHOD, basedOn: null, values: null },
      series: [],
    };
  }

  const closes = candles.map((c) => c.close);
  const last = candles[bars - 1];
  const prev = candles[bars - 2];
  const close = last.close;

  // ── Verified: as the data source reported them ─────────────────────────
  const change = prev.close ? ((close - prev.close) / prev.close) * 100 : null;
  const verified: EvidenceItem[] = [
    {
      id: 'close',
      label: 'Last close',
      kind: 'verified',
      value: close,
      unit: 'price',
      method: `Close of the daily bar dated ${day(last.timestamp)}, as reported by ${meta.source}.`,
      reading: change == null ? `Closed at ${fmt(close)}.` : `Closed at ${fmt(close)}, ${change >= 0 ? 'up' : 'down'} ${pct(change, 2)} from the previous close of ${fmt(prev.close)}.`,
    },
    {
      id: 'range',
      label: 'Session range',
      kind: 'verified',
      value: last.high - last.low,
      unit: 'price',
      method: 'High minus low of the last complete daily bar.',
      reading: `Traded between ${fmt(last.low)} and ${fmt(last.high)}.`,
    },
    last.volume > 0
      ? { id: 'volume', label: 'Volume', kind: 'verified', value: last.volume, unit: 'volume', method: 'Volume of the last complete daily bar.', reading: `${last.volume.toLocaleString('en-IN')} traded.` }
      : unavailable('volume', 'Volume', 'volume', 'Volume of the last complete daily bar.', 'The data source reported no volume for this bar (indices carry none).'),
  ];

  // ── Calculated: formulas over the closes ───────────────────────────────
  const indicators: EvidenceItem[] = [];
  for (const period of [20, 50, 100, 200]) {
    const v = sma(closes, period);
    const method = `Mean of the last ${period} daily closes.`;
    indicators.push(
      v == null
        ? unavailable(`sma-${period}`, `${period}-day average`, 'price', method, needBars(period, bars))
        : {
            id: `sma-${period}`,
            label: `${period}-day average`,
            kind: 'calculated',
            value: v,
            unit: 'price',
            method,
            reading: close === v ? `Close equals the ${period}-day average.` : `Close is ${pct(((close - v) / v) * 100)} ${close > v ? 'above' : 'below'} the ${period}-day average.`,
          },
    );
  }

  const rsiV = rsi(closes, 14);
  const rsiMethod = 'Relative Strength Index over 14 closes: average gain against average loss, scaled 0 to 100.';
  indicators.push(
    rsiV == null
      ? unavailable('rsi-14', 'RSI (14)', 'index', rsiMethod, needBars(15, bars))
      : {
          id: 'rsi-14',
          label: 'RSI (14)',
          kind: 'calculated',
          value: rsiV,
          unit: 'index',
          method: rsiMethod,
          reading:
            rsiV > 70
              ? `${fmt(rsiV, 1)}: above 70, the level conventionally called overbought.`
              : rsiV < 30
                ? `${fmt(rsiV, 1)}: below 30, the level conventionally called oversold.`
                : `${fmt(rsiV, 1)}: between the conventional 30 and 70 bounds.`,
        },
  );

  const m = macd(closes);
  const macdMethod = 'MACD (12, 26, 9): 12-close EMA minus 26-close EMA, compared with a 9-period EMA of that line.';
  indicators.push(
    m == null
      ? unavailable('macd', 'MACD (12, 26, 9)', 'price', macdMethod, needBars(35, bars))
      : {
          id: 'macd',
          label: 'MACD (12, 26, 9)',
          kind: 'calculated',
          value: m.histogram,
          unit: 'price',
          method: macdMethod,
          reading: `MACD line ${fmt(m.macd)} is ${m.histogram >= 0 ? 'above' : 'below'} its signal line ${fmt(m.signal)} (difference ${m.histogram >= 0 ? '+' : ''}${fmt(m.histogram)}).`,
        },
  );

  const k = stochasticK(candles, 14);
  const kMethod = 'Stochastic %K over 14 bars: where the close sits between the lowest low and highest high, 0 to 100.';
  indicators.push(
    k == null
      ? unavailable('stoch-k', 'Stochastic %K (14)', 'index', kMethod, bars < 14 ? needBars(14, bars) : 'The 14-bar range is zero.')
      : { id: 'stoch-k', label: 'Stochastic %K (14)', kind: 'calculated', value: k, unit: 'index', method: kMethod, reading: `Close sits ${fmt(k, 0)}% of the way up its 14-day range.` },
  );

  const wr = williamsR(candles, 14);
  const wrMethod = 'Williams %R over 14 bars: the same range position as %K, on a −100 to 0 scale.';
  indicators.push(
    wr == null
      ? unavailable('williams-r', 'Williams %R (14)', 'index', wrMethod, bars < 14 ? needBars(14, bars) : 'The 14-bar range is zero.')
      : { id: 'williams-r', label: 'Williams %R (14)', kind: 'calculated', value: wr, unit: 'index', method: wrMethod, reading: `${fmt(wr, 1)} on the −100 to 0 scale.` },
  );

  const r = roc(closes, 12);
  const rocMethod = 'Rate of change: percent change of the close over 12 sessions.';
  indicators.push(
    r == null
      ? unavailable('roc-12', 'Rate of change (12)', 'percent', rocMethod, needBars(13, bars))
      : { id: 'roc-12', label: 'Rate of change (12)', kind: 'calculated', value: r, unit: 'percent', method: rocMethod, reading: `Close is ${pct(r)} ${r >= 0 ? 'higher' : 'lower'} than 12 sessions ago.` },
  );

  const c = cci(candles, 20);
  const cciMethod = 'Commodity Channel Index over 20 bars: distance of the typical price from its 20-bar mean, in units of 0.015 mean deviations.';
  indicators.push(
    c == null
      ? unavailable('cci-20', 'CCI (20)', 'index', cciMethod, bars < 20 ? needBars(20, bars) : 'The 20-bar mean deviation is zero.')
      : {
          id: 'cci-20',
          label: 'CCI (20)',
          kind: 'calculated',
          value: c,
          unit: 'index',
          method: cciMethod,
          reading:
            Math.abs(c) > 100
              ? `${fmt(c, 0)}: beyond ±100, the band conventionally treated as an unusually large move from the 20-day mean.`
              : `${fmt(c, 0)}: inside the conventional ±100 band.`,
        },
  );

  const a = atr(candles, 14);
  const atrMethod = 'Average True Range over 14 bars: the mean daily range including gaps from the previous close.';
  indicators.push(
    a == null
      ? unavailable('atr-14', 'ATR (14)', 'price', atrMethod, needBars(2, bars))
      : { id: 'atr-14', label: 'ATR (14)', kind: 'calculated', value: a, unit: 'price', method: atrMethod, reading: `A typical day moves ${fmt(a)}, about ${pct((a / close) * 100)} of the close.` },
  );

  const vol = annualisedVolatilityPct(closes, 20);
  const volMethod = 'Sample standard deviation of 20 daily log returns, annualised by √252.';
  indicators.push(
    vol == null
      ? unavailable('volatility-20', 'Volatility (20-day, annualised)', 'percent', volMethod, needBars(21, bars))
      : { id: 'volatility-20', label: 'Volatility (20-day, annualised)', kind: 'calculated', value: vol, unit: 'percent', method: volMethod, reading: `${fmt(vol, 1)}% annualised over the last 20 sessions.` },
  );

  // ── Observations: what the history shows ───────────────────────────────
  const observations: EvidenceItem[] = [];
  const year = candles.slice(-YEAR_BARS);
  const covered = year.length >= YEAR_BARS ? '52-week' : `${year.length}-session`;
  let hi = year[0];
  let lo = year[0];
  for (const b of year) {
    if (b.high >= hi.high) hi = b;
    if (b.low <= lo.low) lo = b;
  }
  observations.push(
    {
      id: 'period-high',
      label: `${covered} high`,
      kind: 'observation',
      value: hi.high,
      unit: 'price',
      method: `Highest high of the last ${year.length} complete daily bars.`,
      reading: `${fmt(hi.high)} on ${day(hi.timestamp)}; the close is ${pct(((hi.high - close) / hi.high) * 100)} below it.`,
      at: hi.timestamp.toISOString(),
    },
    {
      id: 'period-low',
      label: `${covered} low`,
      kind: 'observation',
      value: lo.low,
      unit: 'price',
      method: `Lowest low of the last ${year.length} complete daily bars.`,
      reading: `${fmt(lo.low)} on ${day(lo.timestamp)}; the close is ${pct(((close - lo.low) / lo.low) * 100)} above it.`,
      at: lo.timestamp.toISOString(),
    },
  );

  const run = sessionsOnSameSideOfSma(closes, 200);
  const runMethod = 'Consecutive most recent sessions whose close is on the same side of its own 200-day average.';
  observations.push(
    run == null
      ? unavailable('sma-200-run', 'Sessions versus the 200-day average', 'count', runMethod, needBars(201, bars))
      : {
          id: 'sma-200-run',
          label: 'Sessions versus the 200-day average',
          kind: 'observation',
          value: run.sessions,
          unit: 'count',
          method: runMethod,
          reading: `Closed ${run.side} the 200-day average for the last ${run.sessions} session${run.sessions === 1 ? '' : 's'}.`,
        },
  );

  const volumes = candles.slice(-21, -1).map((b) => b.volume);
  const avgVol = volumes.length === 20 ? volumes.reduce((s, v) => s + v, 0) / 20 : 0;
  const rvMethod = 'Last session volume divided by the mean volume of the 20 sessions before it.';
  observations.push(
    avgVol > 0 && last.volume > 0
      ? { id: 'relative-volume', label: 'Relative volume', kind: 'observation', value: last.volume / avgVol, unit: 'ratio', method: rvMethod, reading: `Last session traded ${fmt(last.volume / avgVol)}× its 20-session average volume.` }
      : unavailable('relative-volume', 'Relative volume', 'ratio', rvMethod, volumes.length < 20 ? needBars(21, bars) : 'The data source reported no volume for these bars.'),
  );

  // ── Support and resistance: prices the market turned at before ─────────
  const sr = supportResistance.run(candles);
  const supportResistanceBlock: TechnicalsReport['supportResistance'] = isRefusal(sr)
    ? { kind: 'unavailable', method: SR_METHOD, levels: [], reason: sr.reason }
    : {
        kind: 'observation',
        method: SR_METHOD,
        levels: nearestLevels(
          sr.measurements.filter((l): l is Extract<typeof l, { kind: 'level' }> => l.kind === 'level').map((l) => ({
            price: l.price,
            touches: l.touches.length,
            lastTouched: l.touches.length ? candles[l.touches[l.touches.length - 1]]?.timestamp.toISOString() ?? null : null,
            role: l.role,
          })),
          close,
        ),
        validity: sr.readout.validity,
      };

  // Pivots for the NEXT session, from the newest complete one.
  const pivots = classicPivots(last.high, last.low, last.close);

  return {
    ...base,
    status: 'ok',
    asOf: last.timestamp.toISOString(),
    bars,
    verified,
    indicators,
    observations,
    supportResistance: supportResistanceBlock,
    floorPivots: {
      kind: 'calculated',
      method: PIVOT_METHOD,
      basedOn: last.timestamp.toISOString(),
      values: { pivot: pivots.pivot, r1: pivots.r1, r2: pivots.r2, s1: pivots.s1, s2: pivots.s2 },
    },
    series: candles.slice(-SERIES_BARS).map((b) => ({ t: b.timestamp.toISOString(), c: b.close, v: b.volume })),
  };
}

/** Levels per side of the close that the report keeps: the nearest ones. */
export const SR_LEVELS_PER_SIDE = 5;

/** The nearest levels above and below the close, highest price first. */
function nearestLevels(levels: SupportResistanceLevel[], close: number): SupportResistanceLevel[] {
  const above = levels.filter((l) => l.price >= close).sort((x, y) => x.price - y.price).slice(0, SR_LEVELS_PER_SIDE);
  const below = levels.filter((l) => l.price < close).sort((x, y) => y.price - x.price).slice(0, SR_LEVELS_PER_SIDE);
  return [...above, ...below].sort((x, y) => y.price - x.price);
}

const SR_METHOD =
  'Confirmed swing highs and lows (2 bars either side) clustered by price; a price turned at twice or more is a level, at the mean of its touches. The grouping width is measured in ATR and fitted on older bars, then checked on newer ones. The five nearest levels on each side of the last close are listed.';
const PIVOT_METHOD =
  'Classic floor pivots for the next session: a formula on the last complete session’s high, low and close (pivot = (H+L+C)/3). A formula, not prices the market turned at.';
