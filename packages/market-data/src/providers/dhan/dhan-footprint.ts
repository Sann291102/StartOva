import type { ExchangeSegment } from '../../contracts/instrument-ref';
import type { MarketTick } from '../../contracts/tick';
import {
  DEFAULT_PINNED_OPTION_RADIUS,
  DEFAULT_PINNED_STOCK_OPTION_RADIUS,
  FOOTPRINT_TIER,
  selectAtmStrikes,
  type FootprintPriorityTier,
} from '../../footprint/budget';
import { FOOTPRINT_EXCHANGES, type FootprintExchange, type FootprintInstrumentType, type FootprintOptionSide, type FootprintSegment, type FootprintTick } from '../../footprint/footprint';
import type { FootprintInstrument } from '../../footprint/recorder';
import type { ScripMasterRow } from './dhan-scrip-master';

/**
 * Everything the footprint knows about Dhan: its stock/F&O ids, its packets and its
 * token check. A licensed vendor replaces this file, not the ones it feeds.
 */

export interface DhanFootprintInstrument extends FootprintInstrument {
  exchangeSegment: ExchangeSegment;
  securityId: string;
  instrumentType: FootprintInstrumentType;
  priorityTier: FootprintPriorityTier;
  rank?: number;
}

/** Major Indian F&O indices prioritised for futures and always-on ATM ± 5 options. */
export const MAJOR_FNO_INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX'] as const;

/** Liquid Indian F&O stocks (top 50) whose current-expiry ATM ± N options are pinned alongside major indices. */
export const DEFAULT_PINNED_FNO_STOCKS = [
  'HDFCBANK',
  'ICICIBANK',
  'RELIANCE',
  'INFY',
  'TCS',
  'SBIN',
  'AXISBANK',
  'KOTAKBANK',
  'LT',
  'BHARTIARTL',
  'ITC',
  'BAJFINANCE',
  'HINDUNILVR',
  'MARUTI',
  'SUNPHARMA',
  'M&M',
  'NTPC',
  'POWERGRID',
  'ULTRACEMCO',
  'ASIANPAINT',
  'HCLTECH',
  'WIPRO',
  'TECHM',
  'TITAN',
  'BAJAJFINSV',
  'ADANIENT',
  'ADANIPORTS',
  'TATASTEEL',
  'HINDALCO',
  'JSWSTEEL',
  'ONGC',
  'COALINDIA',
  'BPCL',
  'GRASIM',
  'DRREDDY',
  'CIPLA',
  'DIVISLAB',
  'APOLLOHOSP',
  'EICHERMOT',
  'HEROMOTOCO',
  'BAJAJ-AUTO',
  'INDUSINDBK',
  'SHRIRAMFIN',
  'TRENT',
  'BEL',
  'HAL',
  'SIEMENS',
  'DLF',
  'TATAPOWER',
  'VEDL',
] as const;

/** Parses `FOOTPRINT_PINNED_OPTION_STOCKS` (comma-separated symbols, or `NONE` to disable). */
export function pinnedStockOptionSetting(raw: string | undefined): string[] {
  const trimmed = (raw ?? '').trim().toUpperCase();
  if (trimmed === 'NONE' || trimmed === 'OFF') return [];
  if (!trimmed) return [...DEFAULT_PINNED_FNO_STOCKS];
  return [...new Set(trimmed.split(',').map((s) => s.trim()).filter(Boolean))];
}

const DEFAULT_STOCKS = 'RELIANCE,HDFCBANK,ICICIBANK,INFY,TCS,SBIN,BHARTIARTL,ITC,LT,AXISBANK';
const SEGMENT: Record<FootprintExchange, ExchangeSegment> = { NSE: 'NSE_EQ', BSE: 'BSE_EQ' };
/** NSE lists bonds and funds in the same segment; the shares are EQ and BE. BSE has its own letters, so there the instrument type decides. */
const NSE_SERIES = new Set(['EQ', 'BE']);
const MAJOR_INDEX_SET = new Set<string>(MAJOR_FNO_INDICES);

/** True when `FOOTPRINT_SYMBOLS` asks for dynamic discovery of all supported stocks. */
export function footprintDiscoverAll(raw: string | undefined): boolean {
  const trimmed = (raw ?? '').trim().toUpperCase();
  return trimmed === '*' || trimmed === 'ALL';
}

/**
 * `FOOTPRINT_SYMBOLS`: "RELIANCE" is the share on both exchanges, "BSE:RELIANCE" on one.
 * No arbitrary 20-stock cap is enforced here; connection capacity is managed by
 * `allocateFootprintBudget()`.
 */
export function footprintSetting(raw: string | undefined): string[] {
  const names = (raw?.trim() || DEFAULT_STOCKS).toUpperCase().split(',').map((s) => s.trim()).filter(Boolean);
  const keys = names.flatMap((n) => (/^(NSE|BSE|NSE_FNO|BSE_FNO):/.test(n) ? [n] : FOOTPRINT_EXCHANGES.map((e) => `${e}:${n}`)));
  return [...new Set(keys)];
}

export function footprintInstruments(rows: readonly ScripMasterRow[], keys: readonly string[]): { instruments: DhanFootprintInstrument[]; missing: string[] } {
  const found = new Map<string, ScripMasterRow>();
  for (const row of rows) {
    const exchange = FOOTPRINT_EXCHANGES.find((e) => SEGMENT[e] === row.exchangeSegment);
    if (!exchange || row.instrumentType !== 'ES' || (exchange === 'NSE' && !NSE_SERIES.has(row.series ?? ''))) continue;
    const key = `${exchange}:${row.tradingSymbol.toUpperCase()}`;
    if (!found.has(key)) found.set(key, row);
  }
  const instruments: DhanFootprintInstrument[] = [];
  const missing: string[] = [];
  for (const key of keys) {
    const row = found.get(key);
    if (!row) { missing.push(key); continue; }
    const [exchange, symbol] = key.split(':') as [FootprintExchange, string];
    // Dhan's list gives the price step in paise.
    instruments.push({
      key,
      exchange,
      symbol,
      name: row.displayName || row.symbolName,
      tickSize: row.tickSize && row.tickSize > 0 ? row.tickSize / 100 : 0.05,
      exchangeSegment: SEGMENT[exchange],
      securityId: row.securityId,
      instrumentType: 'EQUITY',
      priorityTier: FOOTPRINT_TIER.REMAINING_EQUITIES,
    });
  }
  return { instruments, missing };
}

export interface DiscoverFootprintUniverseOptions {
  /** Security IDs already subscribed by the core live-feed bridge (Tier 0). */
  protectedSecurityIds?: ReadonlySet<string>;
  /** Exchanges to include for cash equities. Defaults to `['NSE', 'BSE']`. */
  equityExchanges?: readonly FootprintExchange[];
  /** Live (or last-known) spot prices keyed by underlying symbol (e.g. `NIFTY`) for ATM ± N selection. */
  indexSpots?: ReadonlyMap<string, number>;
  /** Live (or last-known) spot prices keyed by stock symbol (e.g. `HDFCBANK`) for ATM ± N stock options. */
  stockSpots?: ReadonlyMap<string, number>;
  /** Stock underlyings whose current-expiry ATM ± N options should be pinned. Defaults to `DEFAULT_PINNED_FNO_STOCKS`. */
  pinnedStockUnderlyings?: readonly string[];
  /** Strike radius around ATM for pinned current-expiry index options. Defaults to 5 (ATM ± 5). */
  pinnedOptionRadius?: number;
  /** Strike radius around ATM for pinned current-expiry stock options. Defaults to 3 (ATM ± 3). */
  pinnedStockOptionRadius?: number;
  /** Number of nearest expiries to include for index futures. Defaults to 2 (current + next). */
  indexFutureExpiries?: number;
  /** Explicit equity filter; when absent or `*`/`ALL`, all supported equities are discovered. */
  symbols?: string;
}

export interface DiscoveredFootprintUniverse {
  equities: DhanFootprintInstrument[];
  indexFutures: DhanFootprintInstrument[];
  pinnedIndexOptions: DhanFootprintInstrument[];
  pinnedStockOptions: DhanFootprintInstrument[];
  /** Unavailable expected major indices/stocks with explicit reason (never silently dropped). */
  unavailable: Array<{ key: string; exchange: FootprintSegment; symbol: string; instrumentType: FootprintInstrumentType; reason: string }>;
  /** All candidates combined, ready for `allocateFootprintBudget()`. */
  candidates: DhanFootprintInstrument[];
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const tickRupees = (tickSize?: number) => (tickSize && tickSize > 0 ? tickSize / 100 : 0.05);

/**
 * Dynamically discovers every supported equity and major F&O index future/option
 * from Dhan's scrip master rows. No arbitrary 20-stock limit is applied.
 */
export function discoverFootprintUniverse(
  rows: readonly ScripMasterRow[],
  options: DiscoverFootprintUniverseOptions = {},
): DiscoveredFootprintUniverse {
  const protectedIds = options.protectedSecurityIds ?? new Set<string>();
  const equityExchanges = new Set<FootprintExchange>(options.equityExchanges ?? FOOTPRINT_EXCHANGES);
  const pinnedRadius = options.pinnedOptionRadius ?? DEFAULT_PINNED_OPTION_RADIUS;
  const pinnedStockRadius = options.pinnedStockOptionRadius ?? DEFAULT_PINNED_STOCK_OPTION_RADIUS;
  const pinnedStockUnderlyings = options.pinnedStockUnderlyings ?? DEFAULT_PINNED_FNO_STOCKS;
  const futExpiriesCount = Math.max(1, options.indexFutureExpiries ?? 2);
  const indexSpots = options.indexSpots ?? new Map<string, number>();
  const stockSpots = options.stockSpots ?? new Map<string, number>();
  const filterKeys = options.symbols && !footprintDiscoverAll(options.symbols) ? new Set(footprintSetting(options.symbols)) : null;

  const equities: DhanFootprintInstrument[] = [];
  const seenEq = new Set<string>();
  const futByUnderlying = new Map<string, ScripMasterRow[]>();
  const optByUnderlying = new Map<string, ScripMasterRow[]>();

  for (const row of rows) {
    // 1. Equities (NSE_EQ EQ/BE, BSE_EQ ES)
    if (row.exchangeSegment === 'NSE_EQ' || row.exchangeSegment === 'BSE_EQ') {
      const exchange: FootprintExchange = row.exchangeSegment === 'NSE_EQ' ? 'NSE' : 'BSE';
      if (!equityExchanges.has(exchange)) continue;
      if (row.instrumentType !== 'ES') continue;
      if (exchange === 'NSE' && !NSE_SERIES.has(row.series ?? '')) continue;
      const symbol = row.tradingSymbol.toUpperCase();
      const key = `${exchange}:${symbol}`;
      if (seenEq.has(key)) continue;
      if (filterKeys && !filterKeys.has(key)) continue;
      seenEq.add(key);
      const isProtected = protectedIds.has(`${row.exchangeSegment}:${row.securityId}`) || protectedIds.has(row.securityId);
      equities.push({
        key,
        exchange,
        symbol,
        name: row.displayName || row.symbolName,
        tickSize: tickRupees(row.tickSize),
        exchangeSegment: row.exchangeSegment,
        securityId: row.securityId,
        instrumentType: 'EQUITY',
        priorityTier: isProtected ? FOOTPRINT_TIER.PROTECTED_BRIDGE : FOOTPRINT_TIER.REMAINING_EQUITIES,
        // NSE before BSE when budget is tight inside Tier 4.
        rank: exchange === 'NSE' ? 0 : 1,
      });
      continue;
    }

    // 2. Index Futures & Options (NSE_FNO / BSE_FNO)
    if (row.exchangeSegment === 'NSE_FNO' || row.exchangeSegment === 'BSE_FNO') {
      const underlying = (row.underlyingSymbol || row.tradingSymbol.split(/[\s-]/)[0] || '').toUpperCase();
      if (!underlying || !row.expiryDate) continue;
      if (row.instrument === 'FUTIDX') {
        const list = futByUnderlying.get(underlying) ?? [];
        list.push(row);
        futByUnderlying.set(underlying, list);
      } else if ((row.instrument === 'OPTIDX' || row.instrument === 'OPTSTK') && row.strikePrice != null && row.optionType) {
        const list = optByUnderlying.get(underlying) ?? [];
        list.push(row);
        optByUnderlying.set(underlying, list);
      }
    }
  }

  const indexFutures: DhanFootprintInstrument[] = [];
  const pinnedIndexOptions: DhanFootprintInstrument[] = [];
  const pinnedStockOptions: DhanFootprintInstrument[] = [];
  const unavailable: DiscoveredFootprintUniverse['unavailable'] = [];

  // Process all discovered index futures (major indices ranked first, then any other FUTIDX).
  const allFutUnderlyings = [...futByUnderlying.keys()].sort((a, b) => {
    const majA = MAJOR_INDEX_SET.has(a) ? 0 : 1;
    const majB = MAJOR_INDEX_SET.has(b) ? 0 : 1;
    return majA !== majB ? majA - majB : a.localeCompare(b);
  });

  for (const underlying of allFutUnderlyings) {
    const list = futByUnderlying.get(underlying)!;
    const byExpiry = [...list].sort((a, b) => a.expiryDate!.getTime() - b.expiryDate!.getTime());
    const chosen = byExpiry.slice(0, futExpiriesCount);
    const isMajor = MAJOR_INDEX_SET.has(underlying);
    chosen.forEach((row, idx) => {
      const seg = row.exchangeSegment as FootprintSegment;
      const symbol = row.tradingSymbol.toUpperCase();
      indexFutures.push({
        key: `${seg}:${symbol}`,
        exchange: seg,
        symbol,
        name: row.displayName || row.symbolName,
        tickSize: tickRupees(row.tickSize),
        exchangeSegment: row.exchangeSegment,
        securityId: row.securityId,
        instrumentType: 'INDEX_FUT',
        underlying,
        expiry: isoDay(row.expiryDate!),
        lotSize: row.lotSize,
        priorityTier: FOOTPRINT_TIER.PINNED_INDEX_FUTURES,
        rank: (isMajor ? 0 : 100) + idx,
      });
    });
  }

  // Always-on current-expiry ATM ± N options for major indices (and report any missing major index).
  for (const major of MAJOR_FNO_INDICES) {
    if (!futByUnderlying.has(major)) {
      unavailable.push({
        key: `${major === 'SENSEX' || major === 'BANKEX' ? 'BSE_FNO' : 'NSE_FNO'}:${major}-FUT`,
        exchange: major === 'SENSEX' || major === 'BANKEX' ? 'BSE_FNO' : 'NSE_FNO',
        symbol: `${major}-FUT`,
        instrumentType: 'INDEX_FUT',
        reason: `No active FUTIDX contract found for ${major} in provider scrip master.`,
      });
    }
    const optRows = optByUnderlying.get(major);
    if (!optRows || !optRows.length) {
      unavailable.push({
        key: `${major === 'SENSEX' || major === 'BANKEX' ? 'BSE_FNO' : 'NSE_FNO'}:${major}-OPT`,
        exchange: major === 'SENSEX' || major === 'BANKEX' ? 'BSE_FNO' : 'NSE_FNO',
        symbol: `${major}-OPT`,
        instrumentType: 'OPTIDX',
        reason: `No active OPTIDX contract found for ${major} in provider scrip master.`,
      });
      continue;
    }
    const sortedExpiries = [...new Set(optRows.map((r) => isoDay(r.expiryDate!)))].sort();
    const currentExpiry = sortedExpiries[0]!;
    const currentRows = optRows.filter((r) => isoDay(r.expiryDate!) === currentExpiry);
    const strikes = currentRows.map((r) => r.strikePrice!);
    const spot = indexSpots.get(major);
    if (spot === undefined || !Number.isFinite(spot) || spot <= 0) {
      // Without a real spot price, do not guess ATM — report plainly and skip pinning until spot arrives.
      unavailable.push({
        key: `${major === 'SENSEX' || major === 'BANKEX' ? 'BSE_FNO' : 'NSE_FNO'}:${major}-${currentExpiry}-ATM`,
        exchange: major === 'SENSEX' || major === 'BANKEX' ? 'BSE_FNO' : 'NSE_FNO',
        symbol: `${major}-${currentExpiry}-ATM`,
        instrumentType: 'OPTIDX',
        reason: `Live spot price for ${major} is not yet available to select ATM ± ${pinnedRadius} strikes.`,
      });
      continue;
    }
    const selected = new Set(selectAtmStrikes(strikes, spot, pinnedRadius));
    const majorRank = MAJOR_FNO_INDICES.indexOf(major);
    for (const row of currentRows) {
      if (!selected.has(row.strikePrice!)) continue;
      const seg = row.exchangeSegment as FootprintSegment;
      const symbol = row.tradingSymbol.toUpperCase();
      const optionType: FootprintOptionSide = row.optionType!.toUpperCase().startsWith('C') ? 'CE' : 'PE';
      pinnedIndexOptions.push({
        key: `${seg}:${symbol}`,
        exchange: seg,
        symbol,
        name: row.displayName || row.symbolName,
        tickSize: tickRupees(row.tickSize),
        exchangeSegment: row.exchangeSegment,
        securityId: row.securityId,
        instrumentType: 'OPTIDX',
        underlying: major,
        expiry: currentExpiry,
        strike: row.strikePrice,
        optionType,
        lotSize: row.lotSize,
        priorityTier: FOOTPRINT_TIER.PINNED_INDEX_OPTIONS,
        rank: majorRank * 1000 + Math.abs(row.strikePrice! - spot),
      });
    }
  }

  // Always-on current-expiry ATM ± N stock options for major liquid F&O stocks (HDFCBANK, ICICIBANK, etc.).
  pinnedStockUnderlyings.forEach((rawStock, stockIdx) => {
    const stock = rawStock.toUpperCase();
    const optRows = optByUnderlying.get(stock)?.filter((r) => r.instrument === 'OPTSTK');
    if (!optRows || !optRows.length) return;
    const sortedExpiries = [...new Set(optRows.map((r) => isoDay(r.expiryDate!)))].sort();
    const currentExpiry = sortedExpiries[0]!;
    const currentRows = optRows.filter((r) => isoDay(r.expiryDate!) === currentExpiry);
    const strikes = currentRows.map((r) => r.strikePrice!);
    const spot = stockSpots.get(stock) ?? indexSpots.get(stock);
    if (spot === undefined || !Number.isFinite(spot) || spot <= 0) {
      unavailable.push({
        key: `NSE_FNO:${stock}-${currentExpiry}-ATM`,
        exchange: 'NSE_FNO',
        symbol: `${stock}-${currentExpiry}-ATM`,
        instrumentType: 'OPTSTK',
        reason: `Live spot price for ${stock} is not yet available to select ATM ± ${pinnedStockRadius} strikes.`,
      });
      return;
    }
    const selected = new Set(selectAtmStrikes(strikes, spot, pinnedStockRadius));
    for (const row of currentRows) {
      if (!selected.has(row.strikePrice!)) continue;
      const seg = row.exchangeSegment as FootprintSegment;
      const symbol = row.tradingSymbol.toUpperCase();
      const optionType: FootprintOptionSide = row.optionType!.toUpperCase().startsWith('C') ? 'CE' : 'PE';
      pinnedStockOptions.push({
        key: `${seg}:${symbol}`,
        exchange: seg,
        symbol,
        name: row.displayName || row.symbolName,
        tickSize: tickRupees(row.tickSize),
        exchangeSegment: row.exchangeSegment,
        securityId: row.securityId,
        instrumentType: 'OPTSTK',
        underlying: stock,
        expiry: currentExpiry,
        strike: row.strikePrice,
        optionType,
        lotSize: row.lotSize,
        priorityTier: FOOTPRINT_TIER.ON_DEMAND_OPTIONS,
        rank: stockIdx * 1000 + Math.abs(row.strikePrice! - spot),
      });
    }
  });

  return {
    equities,
    indexFutures,
    pinnedIndexOptions,
    pinnedStockOptions,
    unavailable,
    candidates: [...indexFutures, ...pinnedIndexOptions, ...pinnedStockOptions, ...equities],
  };
}

/** `keys` maps "NSE_EQ:2885" to "NSE:RELIANCE" (or "NSE_FNO:12345" to "NSE_FNO:NIFTY-..."). Only a Full packet carries the quote. */
export function dhanFootprintTick(tick: MarketTick, keys: ReadonlyMap<string, string>): FootprintTick | null {
  const key = keys.get(`${tick.ref.exchangeSegment}:${tick.ref.securityId}`);
  if (!key || !tick.depth || tick.ltp === undefined || tick.volume === undefined) return null;
  const isFno = tick.ref.exchangeSegment?.endsWith('_FNO') ?? false;
  return {
    key,
    price: tick.ltp,
    dayVolume: tick.volume,
    bid: tick.bid,
    ask: tick.ask,
    ...(isFno && tick.openInterest !== undefined ? { openInterest: tick.openInterest } : {}),
    tradedAt: tick.at.getTime(),
  };
}

export type DhanProfileCheck = { ok: true } | { ok: false; kind: 'token' | 'plan' | 'unreachable'; reason: string };

/**
 * Dhan closes the live feed without a reason when the token is bad, so it is asked
 * here first. The answer never holds the token, the client id or Dhan's own text.
 */
export async function checkDhanProfile(token: string, clientId: string, fetcher: typeof fetch = fetch): Promise<DhanProfileCheck> {
  if (!token || !clientId) return { ok: false, kind: 'token', reason: 'DHAN_CLIENT_ID or DHAN_ACCESS_TOKEN is not set on the server.' };
  try {
    const res = await fetcher('https://api.dhan.co/v2/profile', { headers: { 'access-token': token, 'client-id': clientId, Accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (res.status === 400 || res.status === 401 || res.status === 403) return { ok: false, kind: 'token', reason: `Dhan refused the access token (${res.status}). It lasts one day: make a new one and set DHAN_ACCESS_TOKEN.` };
    if (!res.ok) return { ok: false, kind: 'unreachable', reason: `Dhan did not answer the token check (${res.status}).` };
    const plan = ((await res.json()) as { dataPlan?: string }).dataPlan;
    if (plan && plan.toLowerCase() !== 'active') return { ok: false, kind: 'plan', reason: 'The Dhan account has no active Data API plan, so the live feed sends nothing.' };
    return { ok: true };
  } catch {
    return { ok: false, kind: 'unreachable', reason: 'Dhan could not be reached for the token check.' };
  }
}
