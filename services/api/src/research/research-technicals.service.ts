import { Injectable, Logger } from '@nestjs/common';
import type { Candle } from '@startova/types';
import { CryptoDataUnavailableError, FxDataUnavailableError, fetchCryptoCandles, fetchFxCandles } from '@startova/market-data';
import { DhanBridgeSource } from '../autonomous/dhan-bridge.source';
import { MarketDataUnavailable } from '../autonomous/market-data.port';
import { buildTechnicalsReport } from './technicals';
import type { TechnicalsReport } from './technicals.types';

/**
 * Serves `GET /research/:symbol/technicals`.
 *
 * Candles come from the same sources the rest of the platform reads: Indian
 * symbols through the Dhan bridge (`DhanBridgeSource`, as the paper agents
 * use), US symbols through Twelve Data (`fetchFxCandles`, as `/us-stocks`
 * uses) and crypto pairs through Binance (`fetchCryptoCandles`, as `/crypto`
 * uses). The report itself is built by the pure `buildTechnicalsReport`.
 *
 * A source that fails gives an `unavailable` report with a plain reason. The
 * provider's own error text is logged, never sent to the browser, and no
 * value is ever filled in.
 */

/** Exchanges whose symbols are priced by the US source. */
const US_EXCHANGE = /^(NASDAQ|NYSE|AMEX)/i;

/** About 400 calendar days gives 252+ sessions for the 52-week and 200-day reads. */
const INDIA_LOOKBACK_DAYS = 400;
const US_BARS = 300;
const CRYPTO_BARS = 400;

const OK_TTL_MS = 10 * 60_000;
/** Short, so a recovered source shows quickly, but long enough to spare the vendor quota. */
const UNAVAILABLE_TTL_MS = 60_000;
const CACHE_MAX = 500;

export type ResearchMarket = 'INDIA' | 'US' | 'CRYPTO';

/**
 * Which source prices the symbol. An explicit `market` (india, us, crypto)
 * wins; otherwise a US exchange name means US; anything else is India.
 */
export function marketFor(exchange: string | undefined, market?: string): ResearchMarket {
  const m = (market ?? '').trim().toUpperCase();
  if (m === 'INDIA' || m === 'US' || m === 'CRYPTO') return m;
  return US_EXCHANGE.test((exchange ?? '').trim()) ? 'US' : 'INDIA';
}

const SOURCE: Record<ResearchMarket, string> = {
  INDIA: 'Dhan (daily bars)',
  US: 'Twelve Data (daily bars)',
  CRYPTO: 'Binance (daily bars, UTC)',
};

/** Calendar date and minutes past midnight in a time zone. */
function wallClock(at: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

/**
 * Drops today's bar while its session is still open, so every reading is on
 * complete sessions. India closes 15:30 IST; US 16:00 ET. Crypto trades all
 * day, and a Binance daily bar covers one UTC day, so today's UTC bar is
 * always still forming.
 *
 * Bar dates: Dhan daily bars are stamped in IST, so their IST date is the
 * session date. Twelve Data daily bars are the session date at 00:00 UTC.
 */
export function dropFormingBar(candles: Candle[], market: ResearchMarket, now: Date): { candles: Candle[]; dropped: boolean } {
  const last = candles[candles.length - 1];
  if (!last) return { candles, dropped: false };
  if (market === 'CRYPTO') {
    return last.timestamp.toISOString().slice(0, 10) === now.toISOString().slice(0, 10)
      ? { candles: candles.slice(0, -1), dropped: true }
      : { candles, dropped: false };
  }
  const zone = market === 'INDIA' ? 'Asia/Kolkata' : 'America/New_York';
  const closeMinutes = market === 'INDIA' ? 15 * 60 + 30 : 16 * 60;
  const today = wallClock(now, zone);
  const barDate = market === 'INDIA' ? wallClock(last.timestamp, zone).date : last.timestamp.toISOString().slice(0, 10);
  if (barDate === today.date && today.minutes < closeMinutes) {
    return { candles: candles.slice(0, -1), dropped: true };
  }
  return { candles, dropped: false };
}

@Injectable()
export class ResearchTechnicalsService {
  private readonly logger = new Logger(ResearchTechnicalsService.name);

  /**
   * PER-PROCESS cache, safe to lose (scaling rule 1): a cold replica simply
   * fetches again. It exists to spare the Twelve Data quota (8 calls a minute)
   * and the bridge, and holds public market data only, nothing per user.
   */
  private readonly cache = new Map<string, { until: number; report: TechnicalsReport }>();

  constructor(private readonly bridge: DhanBridgeSource) {}

  async report(symbol: string, exchange: string | undefined, marketHint?: string, now = new Date()): Promise<TechnicalsReport> {
    const market = marketFor(exchange, marketHint);
    const key = `${market}:${symbol}`;
    const hit = this.cache.get(key);
    if (hit && hit.until > now.getTime()) return hit.report;

    const report = await this.build(symbol, market, now);
    if (this.cache.size >= CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { until: now.getTime() + (report.status === 'ok' ? OK_TTL_MS : UNAVAILABLE_TTL_MS), report });
    return report;
  }

  private async build(symbol: string, market: ResearchMarket, now: Date): Promise<TechnicalsReport> {
    const source = SOURCE[market];
    let raw: Candle[];
    try {
      raw = market === 'INDIA'
        ? (await this.bridge.read(symbol, '1d', INDIA_LOOKBACK_DAYS)).candles
        : market === 'US'
          ? await fetchFxCandles(symbol, '1d', US_BARS)
          : await fetchCryptoCandles(symbol, '1d', CRYPTO_BARS);
    } catch (err) {
      if (!(err instanceof MarketDataUnavailable) && !(err instanceof FxDataUnavailableError) && !(err instanceof CryptoDataUnavailableError)) {
        this.logger.error(`technicals ${market}:${symbol} failed: ${err instanceof Error ? err.message : String(err)}`);
      } else {
        this.logger.warn(`technicals ${market}:${symbol}: ${err.message}`);
      }
      const unavailable = buildTechnicalsReport([], { symbol, market, source, formingBarExcluded: false, now });
      return {
        ...unavailable,
        reason: market === 'INDIA'
          ? 'The market-data bridge did not return daily candles for this symbol just now.'
          : market === 'US'
            ? 'The US market-data provider did not return daily candles for this symbol just now.'
            : 'The crypto market-data provider did not return daily candles for this pair just now.',
      };
    }

    const clean = raw
      .filter((c) => c.timestamp instanceof Date && !Number.isNaN(c.timestamp.getTime()) && [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0))
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    const { candles, dropped } = dropFormingBar(clean, market, now);
    return buildTechnicalsReport(candles, { symbol, market, source, formingBarExcluded: dropped, now });
  }
}
