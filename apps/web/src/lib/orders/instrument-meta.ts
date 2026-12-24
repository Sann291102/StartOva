import { resolvePublicBase } from '../public-base';

export interface InstrumentMeta {
  symbol: string;
  displayName: string;
  exchange: string;
  exchangeSegment: string;
  instrumentType: 'INDEX' | 'EQUITY' | 'ETF' | 'COMMODITY_FUT';
  lotSize: number;
  /** Lot size for this underlying's option/future contracts (NIFTY 65,
   *  SENSEX 20, BAJAJ-AUTO 75); null when it has no derivatives market. */
  derivativeLotSize: number | null;
  tickSize: number;
}

export type InstrumentMetaState =
  | { status: 'loading' | 'unknown' | 'unavailable'; meta: null }
  | { status: 'ready'; meta: InstrumentMeta };

const DHAN_LIVE_URL = resolvePublicBase(process.env.NEXT_PUBLIC_DHAN_LIVE_URL || '/feed', '/feed');
/** The longest an order ticket waits before it says the details are missing. */
const TIME_LIMIT_MS = 9_000;

/** Lot and tick sizes are fixed by the exchange within a session, so an answer
 *  is kept. A failure is not: the next try must be able to succeed. */
const known = new Map<string, InstrumentMeta>();
const inFlight = new Map<string, Promise<InstrumentMetaState>>();

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function knownInstrumentMeta(symbol: string): InstrumentMetaState {
  const meta = known.get(symbol);
  return meta ? { status: 'ready', meta } : { status: 'loading', meta: null };
}

export function loadInstrumentMeta(symbol: string, fetchFn: Fetch = fetch): Promise<InstrumentMetaState> {
  const kept = known.get(symbol);
  if (kept) return Promise.resolve({ status: 'ready', meta: kept });
  let request = inFlight.get(symbol);
  if (!request) {
    request = ask(symbol, fetchFn).finally(() => inFlight.delete(symbol));
    inFlight.set(symbol, request);
  }
  return request;
}

async function ask(symbol: string, fetchFn: Fetch): Promise<InstrumentMetaState> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIME_LIMIT_MS);
  try {
    const res = await fetchFn(`${DHAN_LIVE_URL}/instrument?symbol=${encodeURIComponent(symbol)}`, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { instrument } = (await res.json()) as { instrument: InstrumentMeta | null };
    if (!instrument) return { status: 'unknown', meta: null };
    known.set(symbol, instrument);
    return { status: 'ready', meta: instrument };
  } catch (err) {
    // Expected when the feed is down, and the ticket says so itself: a warning, not an error.
    console.warn(`instrument details for ${symbol} did not arrive`, err);
    return { status: 'unavailable', meta: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The lot size an order must be a multiple of, or null when it is not known.
 *
 *  · an option contract: the underlying's derivative lot (NIFTY 65, SENSEX 20)
 *  · an index: the derivative lot too, or its own lot when it has no derivatives
 *  · a share, ETF or commodity: its own lot (1 for NSE equity)
 *
 * An option with no published lot is null, never 1: one unit is not a tradeable
 * option order, and guessing would show the wrong quantity, value and margin.
 */
export function lotSizeFor(meta: InstrumentMeta | null, isOptionContract: boolean): number | null {
  if (!meta) return null;
  if (isOptionContract) return meta.derivativeLotSize;
  if (meta.instrumentType === 'INDEX') return meta.derivativeLotSize ?? meta.lotSize;
  return meta.lotSize;
}
