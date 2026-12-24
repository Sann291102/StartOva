import type { ExchangeSegment } from '../../contracts/instrument-ref';
import type { MarketTick } from '../../contracts/tick';
import { FOOTPRINT_EXCHANGES, type FootprintExchange, type FootprintTick } from '../../footprint/footprint';
import type { FootprintInstrument } from '../../footprint/recorder';
import type { ScripMasterRow } from './dhan-scrip-master';

/**
 * Everything the footprint knows about Dhan: its stock ids, its packets and its
 * token check. A licensed vendor replaces this file, not the ones it feeds.
 */

export interface DhanFootprintInstrument extends FootprintInstrument {
  exchangeSegment: ExchangeSegment;
  securityId: string;
}

const DEFAULT_STOCKS = 'RELIANCE,HDFCBANK,ICICIBANK,INFY,TCS,SBIN,BHARTIARTL,ITC,LT,AXISBANK';
/** Twenty stocks, each on two exchanges. */
const MAX_KEYS = 40;
const SEGMENT: Record<FootprintExchange, ExchangeSegment> = { NSE: 'NSE_EQ', BSE: 'BSE_EQ' };
/** NSE lists bonds and funds in the same segment; the shares are EQ and BE. BSE has its own letters, so there the instrument type decides. */
const NSE_SERIES = new Set(['EQ', 'BE']);

/** `FOOTPRINT_SYMBOLS`: "RELIANCE" is the share on both exchanges, "BSE:RELIANCE" on one. */
export function footprintSetting(raw: string | undefined): string[] {
  const names = (raw?.trim() || DEFAULT_STOCKS).toUpperCase().split(',').map((s) => s.trim()).filter(Boolean);
  const keys = names.flatMap((n) => (/^(NSE|BSE):/.test(n) ? [n] : FOOTPRINT_EXCHANGES.map((e) => `${e}:${n}`)));
  return [...new Set(keys)].slice(0, MAX_KEYS);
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
    instruments.push({ key, exchange, symbol, name: row.displayName || row.symbolName, tickSize: row.tickSize && row.tickSize > 0 ? row.tickSize / 100 : 0.05, exchangeSegment: SEGMENT[exchange], securityId: row.securityId });
  }
  return { instruments, missing };
}

/** `keys` maps "NSE_EQ:2885" to "NSE:RELIANCE". Only a Full packet carries the quote, so only that is used. */
export function dhanFootprintTick(tick: MarketTick, keys: ReadonlyMap<string, string>): FootprintTick | null {
  const key = keys.get(`${tick.ref.exchangeSegment}:${tick.ref.securityId}`);
  if (!key || !tick.depth || tick.ltp === undefined || tick.volume === undefined) return null;
  return { key, price: tick.ltp, dayVolume: tick.volume, bid: tick.bid, ask: tick.ask, tradedAt: tick.at.getTime() };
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
