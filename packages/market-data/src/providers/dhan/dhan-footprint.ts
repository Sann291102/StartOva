import type { ExchangeSegment } from '../../contracts/instrument-ref';
import type { MarketTick } from '../../contracts/tick';
import { FootprintCatalogue } from '../../footprint/catalogue';
import type { FootprintInstrumentType, FootprintSegment, FootprintTick } from '../../footprint/footprint';
import type { FootprintInstrument } from '../../footprint/recorder';
import type { ScripMasterRow } from './dhan-scrip-master';

/**
 * Everything the footprint knows about Dhan: its share and F&O ids, its packets and
 * its token check. A licensed vendor replaces this file, not the ones it feeds.
 */

export interface DhanFootprintInstrument extends FootprintInstrument {
  exchangeSegment: ExchangeSegment;
  securityId: string;
  instrumentType: FootprintInstrumentType;
}

const SEGMENT: Partial<Record<ExchangeSegment, FootprintSegment>> = { NSE_EQ: 'NSE', BSE_EQ: 'BSE', NSE_FNO: 'NSE_FNO', BSE_FNO: 'BSE_FNO' };
/** NSE lists bonds and funds in the same segment; the shares are EQ and BE. BSE has its own letters, so there the instrument type decides. */
const NSE_SERIES = new Set(['EQ', 'BE']);
const CONTRACT: Partial<Record<string, FootprintInstrumentType>> = { FUTIDX: 'INDEX_FUT', FUTSTK: 'STOCK_FUT', OPTIDX: 'OPTIDX', OPTSTK: 'OPTSTK' };
/** What Dhan calls the instrument when candles are asked for. */
export const DHAN_INSTRUMENT: Record<FootprintInstrumentType, string> = { EQUITY: 'EQUITY', INDEX_FUT: 'FUTIDX', STOCK_FUT: 'FUTSTK', OPTIDX: 'OPTIDX', OPTSTK: 'OPTSTK' };
/** Contracts the exchanges list to test their systems. */
const EXCHANGE_TEST = /^\d*(?:NSE|BSE)TEST/;
const MONTH = /-(\d{0,2})([A-Z]{3})(\d{4})-/;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** The underlying of a contract. It may hold a hyphen itself, so it ends where the month begins: BAJAJ-AUTO-Jan2027-FUT. */
export function dhanUnderlying(row: Pick<ScripMasterRow, 'tradingSymbol' | 'underlyingSymbol'>): string | null {
  const named = row.underlyingSymbol?.trim().toUpperCase();
  if (named) return named;
  const symbol = row.tradingSymbol.toUpperCase(), month = MONTH.exec(symbol);
  return month && month.index > 0 ? symbol.slice(0, month.index) : null;
}

/**
 * Dhan's list as a catalogue of footprints.
 *
 * Dhan gives every weekly option of a month the same name: NIFTY-Jan2027-25000-CE is
 * four contracts. Where an underlying has such names, or weekly contracts at all, the
 * day of the expiry goes into the key, so that two contracts never share one record.
 * All others keep Dhan's name, and with it what was recorded of them before.
 *
 * NSE and BSE both list futures and options of the same stocks, with other expiries.
 * The ones of NSE are taken, where the stock is traded, and those of BSE only without them.
 */
export function dhanFootprintCatalogue(rows: readonly ScripMasterRow[]): FootprintCatalogue<DhanFootprintInstrument> {
  const contracts: Array<{ row: ScripMasterRow; type: FootprintInstrumentType; underlying: string; symbol: string }> = [];
  const onNse = new Set<string>(), used = new Set<string>(), dated = new Set<string>();
  const shares: DhanFootprintInstrument[] = [];
  const common = (row: ScripMasterRow, symbol: string) => {
    const exchange = SEGMENT[row.exchangeSegment]!;
    // Dhan's list gives the price step in paise.
    return { key: `${exchange}:${symbol}`, exchange, symbol, name: row.displayName || row.symbolName, tickSize: row.tickSize && row.tickSize > 0 ? row.tickSize / 100 : 0.05, exchangeSegment: row.exchangeSegment, securityId: row.securityId };
  };

  for (const row of rows) {
    if (!SEGMENT[row.exchangeSegment]) continue;
    const symbol = row.tradingSymbol.toUpperCase();
    if (EXCHANGE_TEST.test(symbol)) continue;
    const type = CONTRACT[row.instrument ?? ''];
    if (!type) {
      if (row.instrumentType !== 'ES' || row.exchangeSegment.endsWith('_FNO') || (row.exchangeSegment === 'NSE_EQ' && !NSE_SERIES.has(row.series ?? ''))) continue;
      shares.push({ ...common(row, symbol), instrumentType: 'EQUITY' });
      continue;
    }
    const underlying = dhanUnderlying(row), option = type === 'OPTIDX' || type === 'OPTSTK';
    if (!underlying || !row.expiryDate || (option && (!row.strikePrice || !row.optionType))) continue;
    contracts.push({ row, type, underlying, symbol });
    if (row.exchangeSegment === 'NSE_FNO') onNse.add(underlying);
    const name = `${row.exchangeSegment}:${symbol}`;
    if (option && (used.has(name) || row.expiryFlag === 'W')) dated.add(underlying);
    used.add(name);
  }

  function* all(): Generator<DhanFootprintInstrument> {
    yield* shares;
    for (const { row, type, underlying, symbol } of contracts) {
      if (row.exchangeSegment === 'BSE_FNO' && onNse.has(underlying)) continue;
      const expiry = isoDay(row.expiryDate!);
      if (type === 'INDEX_FUT' || type === 'STOCK_FUT') {
        yield { ...common(row, symbol), instrumentType: type, underlying, expiry, lotSize: row.lotSize };
        continue;
      }
      const optionType = row.optionType!.toUpperCase().startsWith('C') ? ('CE' as const) : ('PE' as const);
      const day = `${expiry.slice(8)}${MONTHS[row.expiryDate!.getUTCMonth()]}${expiry.slice(0, 4)}`;
      const own = dated.has(underlying) ? `${underlying}-${day}-${row.strikePrice}-${optionType}` : symbol;
      yield { ...common(row, own), instrumentType: type, underlying, expiry, strike: row.strikePrice, optionType, lotSize: row.lotSize };
    }
  }
  return new FootprintCatalogue(all());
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
