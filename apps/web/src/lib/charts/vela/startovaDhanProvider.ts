'use client';

import type { BarRange, DataProvider, OHLCV, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela';
import { DataUnavailableError } from '@luxalgo/vela';
import { fetchDhanCandles, fetchDhanOptionCandles, type DhanCandle } from '@/lib/dhanLiveFeed';
import { fetchCryptoCandles } from '@/lib/externalMarkets';
import { instrumentBySymbol } from '@/lib/instruments/catalog';
import { bucketStart, istDayStart } from '@/lib/hooks/liveCandle';
import { subscribeQuote } from './feedHub';
import {
  INTRADAY_MINUTES_MAP,
  aggregateDailyToWeekly,
  clampDaysForDhan,
  isDailyOrHigherTimeframe,
  isWeeklyTimeframe,
  normalizeDailyBarTime,
  toBackendInterval,
} from './timeframeMap';

/**
 * StartOva's `DataProvider` adapter for Vela Charts.
 *
 * Strictly preserves existing market-data architecture:
 *  - Reads historical bars through the existing allowlisted `/feed/*` proxy
 *    (`fetchDhanCandles` / `fetchDhanOptionCandles`) or Binance (`fetchCryptoCandles`).
 *  - Streams forming-bar updates from StartOva's SINGLETON `/feed/stream` SSE
 *    connection via `feedHub.ts` (1 SSE connection total per tab).
 *  - NEVER fabricates, rescales, or fills missing market prices.
 *  - Enforces monotonic intra-session tick timestamps and `volume: 0` honesty
 *    on newly opened live intraday bars.
 *  - Uses `Asia/Kolkata` timezone and NSE/BSE/MCX session bounds.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const INDEX_NO_VOLUME = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'INDIAVIX']);
const MCX_SYMBOLS = new Set(['GOLD', 'GOLDTEN', 'SILVER', 'CRUDEOIL', 'NATURALGAS', 'COPPER']);
const BSE_INDICES = new Set(['SENSEX', 'BANKEX']);

export interface ParsedOptionTicker {
  underlying: string;
  expiry: string;
  strike: number;
  optionType: 'CE' | 'PE';
  securityId?: string;
}

/**
 * Canonical option ticker format for Vela:
 * `OPT:UNDERLYING:YYYY-MM-DD:STRIKE:CE|PE` (optional `:SECURITYID`).
 */
export function formatOptionTicker(opt: ParsedOptionTicker): string {
  const base = `OPT:${opt.underlying.toUpperCase()}:${opt.expiry}:${opt.strike}:${opt.optionType}`;
  return opt.securityId ? `${base}:${opt.securityId}` : base;
}

export function parseOptionTicker(ticker: string): ParsedOptionTicker | null {
  const parts = ticker.split(':');
  if (parts.length < 5 || parts[0].toUpperCase() !== 'OPT') return null;
  const underlying = parts[1].toUpperCase();
  const expiry = parts[2];
  const strike = Number(parts[3]);
  const optionType = parts[4].toUpperCase();
  if (!underlying || !expiry || !Number.isFinite(strike) || (optionType !== 'CE' && optionType !== 'PE')) {
    return null;
  }
  const securityId = parts[5] || undefined;
  return { underlying, expiry, strike, optionType, securityId };
}

function stripVenuePrefix(ticker: string): string {
  if (ticker.toUpperCase().startsWith('OPT:')) return ticker;
  const idx = ticker.indexOf(':');
  return idx >= 0 ? ticker.slice(idx + 1) : ticker;
}

function dhanToOhlcv(bars: readonly DhanCandle[], isDaily: boolean): OHLCV[] {
  const byTime = new Map<number, OHLCV>();
  for (const b of bars) {
    if (!Number.isFinite(b.timestamp) || !Number.isFinite(b.open) || !Number.isFinite(b.high) || !Number.isFinite(b.low) || !Number.isFinite(b.close)) {
      continue;
    }
    const time = isDaily ? normalizeDailyBarTime(b.timestamp) : b.timestamp;
    byTime.set(time, {
      time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: Number.isFinite(b.volume) && b.volume >= 0 ? b.volume : 0,
    });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

const BARS_PER_DAY: Record<string, number> = {
  '1m': 1440,
  '5m': 288,
  '15m': 96,
  '1h': 24,
  '1d': 1,
};

function computeRequestedDays(range: BarRange, isDaily: boolean): number {
  if (typeof range.from === 'number' && typeof range.to === 'number' && Number.isFinite(range.from) && Number.isFinite(range.to) && range.to > range.from) {
    return Math.max(1, Math.ceil((range.to - range.from) / DAY_MS));
  }
  return isDaily ? 365 : 30;
}

export class StartOvaDhanProvider implements DataProvider {
  private readonly lastBarByKey = new Map<string, OHLCV>();
  private readonly lastTickAtByKey = new Map<string, number>();

  info(): ProviderInfo {
    return {
      name: 'startova',
      displayName: 'StartOva (Dhan)',
      requiresApiKey: false,
      supportedTimeframes: ['1', '5', '15', '60', '1D', '1W'],
      capabilities: {
        enumerate: true,
        stream: true,
        symbolInfo: true,
      },
    };
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    const indices: SymbolDescriptor[] = [
      { ticker: 'NIFTY', description: 'NIFTY 50 Index', type: 'index', prefix: 'NSE' },
      { ticker: 'BANKNIFTY', description: 'NIFTY Bank Index', type: 'index', prefix: 'NSE' },
      { ticker: 'FINNIFTY', description: 'NIFTY Financial Services', type: 'index', prefix: 'NSE' },
      { ticker: 'MIDCPNIFTY', description: 'NIFTY Midcap Select', type: 'index', prefix: 'NSE' },
      { ticker: 'INDIAVIX', description: 'India VIX', type: 'index', prefix: 'NSE' },
      { ticker: 'SENSEX', description: 'BSE SENSEX', type: 'index', prefix: 'BSE' },
      { ticker: 'BANKEX', description: 'BSE BANKEX', type: 'index', prefix: 'BSE' },
    ];
    const commodities: SymbolDescriptor[] = Array.from(MCX_SYMBOLS).map((sym) => ({
      ticker: sym,
      description: `${sym} Futures`,
      type: 'futures',
      prefix: 'MCX',
    }));
    const equities: SymbolDescriptor[] = ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'ICICIBANK', 'SBIN', 'LT', 'ITC'].map((sym) => ({
      ticker: sym,
      description: sym,
      type: 'stock',
      prefix: 'NSE',
    }));
    return [...indices, ...equities, ...commodities];
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const clean = stripVenuePrefix(ticker).toUpperCase();
    const opt = parseOptionTicker(clean);
    if (opt) {
      return {
        ticker: clean,
        timezone: 'Asia/Kolkata',
        session: '0915-1530',
        session_extended: '0900-1530',
        mintick: 0.05,
        volume: true,
        ohlc: true,
        timeframes: { finest: '1', default: '5', list: ['1', '5', '15', '60', '1D'] },
      };
    }

    const ref = instrumentBySymbol(clean);
    if (ref?.candleSource === 'binance') {
      return {
        ticker: clean,
        timezone: 'Etc/UTC',
        session: '24x7',
        mintick: 0.01,
        volume: true,
        ohlc: true,
        timeframes: { finest: '1', default: '15', list: ['1', '5', '15', '60', '1D'] },
      };
    }

    const isMcx = MCX_SYMBOLS.has(clean);
    const isIndex = INDEX_NO_VOLUME.has(clean) || BSE_INDICES.has(clean);
    return {
      ticker: clean,
      timezone: 'Asia/Kolkata',
      session: isMcx ? '0900-2330' : '0915-1530',
      session_extended: isMcx ? '0900-2330' : '0900-1530',
      mintick: 0.05,
      volume: !isIndex,
      ohlc: true,
      timeframes: { finest: '1', default: '15', list: ['1', '5', '15', '60', '1D', '1W'] },
    };
  }

  async getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    const clean = stripVenuePrefix(ticker).toUpperCase();
    const interval = toBackendInterval(timeframe);
    const isDaily = isDailyOrHigherTimeframe(timeframe);
    const rawDays = computeRequestedDays(range, isDaily);
    const days = clampDaysForDhan(interval, rawDays);
    const cacheKey = `${clean}|${timeframe}`;

    const opt = parseOptionTicker(clean);
    if (opt) {
      const bars = await fetchDhanOptionCandles(
        opt.underlying,
        opt.expiry,
        opt.strike,
        opt.optionType,
        interval,
        days,
        opt.securityId,
      );
      if (bars.length === 0) {
        throw new DataUnavailableError({ reason: 'empty', symbol: opt.underlying, timeframe });
      }
      const out = dhanToOhlcv(bars, isDaily);
      if (out.length > 0) this.lastBarByKey.set(cacheKey, out[out.length - 1]);
      return isWeeklyTimeframe(timeframe) ? aggregateDailyToWeekly(out) : out;
    }

    const ref = instrumentBySymbol(clean);
    if (ref?.candleSource === 'binance') {
      const limit = Math.min(1000, Math.max(1, Math.round((BARS_PER_DAY[interval] ?? 96) * rawDays)));
      const bars = await fetchCryptoCandles(clean, interval, limit);
      const out = dhanToOhlcv(
        bars.map((b) => ({
          timestamp: new Date(b.timestamp).getTime(),
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        })),
        isDaily,
      );
      if (out.length > 0) this.lastBarByKey.set(cacheKey, out[out.length - 1]);
      return isWeeklyTimeframe(timeframe) ? aggregateDailyToWeekly(out) : out;
    }

    const bars = await fetchDhanCandles(clean, interval, days);
    const daily = dhanToOhlcv(bars, isDaily);
    const out = isWeeklyTimeframe(timeframe) ? aggregateDailyToWeekly(daily) : daily;
    if (out.length > 0) this.lastBarByKey.set(cacheKey, out[out.length - 1]);
    return out;
  }

  subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): () => void {
    const clean = stripVenuePrefix(ticker).toUpperCase();
    // Options and Binance streams are patched by the host's dedicated hooks;
    // live SSE snapshot here streams Dhan indices, equities, ETFs & MCX.
    if (parseOptionTicker(clean) || instrumentBySymbol(clean)?.candleSource === 'binance') {
      return () => {};
    }

    const cacheKey = `${clean}|${timeframe}`;
    const minutes = INTRADAY_MINUTES_MAP[timeframe] ?? 0;
    const isWeekly = isWeeklyTimeframe(timeframe);
    const isDaily = isDailyOrHigherTimeframe(timeframe);

    const unsub = subscribeQuote(clean, (quote, marketOpen) => {
      if (!marketOpen || quote.marketStatus !== 'open') return;
      if (typeof quote.ltp !== 'number' || !Number.isFinite(quote.ltp) || quote.ltp <= 0) return;

      const tickMs = quote.updatedAt ? Date.parse(quote.updatedAt) : Date.now();
      const safeTickMs = Number.isFinite(tickMs) ? tickMs : Date.now();
      const prevTickMs = this.lastTickAtByKey.get(cacheKey) ?? 0;
      if (safeTickMs < prevTickMs) return; // Monotonic guard against out-of-order updates.
      this.lastTickAtByKey.set(cacheKey, safeTickMs);

      const last = this.lastBarByKey.get(cacheKey);
      if (!last) return;

      let currentBucket: number;
      if (isWeekly) {
        const istDate = new Date(safeTickMs + 5.5 * 60 * 60 * 1000);
        const dow = istDate.getUTCDay();
        const offsetDays = dow === 0 ? 6 : dow - 1;
        currentBucket =
          Date.UTC(istDate.getUTCFullYear(), istDate.getUTCMonth(), istDate.getUTCDate() - offsetDays) -
          5.5 * 60 * 60 * 1000;
      } else if (isDaily) {
        currentBucket = istDayStart(safeTickMs);
      } else {
        currentBucket = minutes > 0 ? bucketStart(safeTickMs, last.time, minutes) : last.time;
      }
      if (currentBucket < last.time) return;

      const ltp = quote.ltp;
      let next: OHLCV;
      if (currentBucket === last.time) {
        next = {
          ...last,
          close: ltp,
          high: Math.max(last.high, ltp),
          low: Math.min(last.low, ltp),
        };
      } else {
        const open = isDaily && quote.open != null && Number.isFinite(quote.open) ? quote.open : ltp;
        const high = isDaily && quote.high != null && Number.isFinite(quote.high) ? Math.max(quote.high, ltp) : Math.max(open, ltp);
        const low = isDaily && quote.low != null && Number.isFinite(quote.low) ? Math.min(quote.low, ltp) : Math.min(open, ltp);
        next = {
          time: currentBucket,
          open,
          high,
          low,
          close: ltp,
          // Honest zero: quote.volume is session cumulative, not per-bar volume.
          volume: 0,
        };
      }

      this.lastBarByKey.set(cacheKey, next);
      onBar(next);
    });

    return () => {
      unsub();
      this.lastBarByKey.delete(cacheKey);
      this.lastTickAtByKey.delete(cacheKey);
    };
  }
}
