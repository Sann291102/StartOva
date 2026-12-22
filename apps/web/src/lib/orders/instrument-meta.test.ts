import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadInstrumentMeta, lotSizeFor, type InstrumentMeta } from './instrument-meta';

/**
 * The order ticket's contract details. Two ways to get this wrong both end in
 * a wrong order: waiting for ever with no reason, and trading an option as if
 * one lot were one unit because its real lot was not known.
 */
const NIFTY: InstrumentMeta = {
  symbol: 'NIFTY',
  displayName: 'Nifty 50',
  exchange: 'NSE',
  exchangeSegment: 'IDX_I',
  instrumentType: 'INDEX',
  lotSize: 1,
  derivativeLotSize: 65,
  tickSize: 0.05,
};
const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('loadInstrumentMeta', () => {
  it('returns the details and asks only once for a symbol', async () => {
    const fetchFn = vi.fn(answer({ instrument: NIFTY }));
    // Answers are remembered per symbol, so each test uses its own symbol.
    expect(await loadInstrumentMeta('ASKED-ONCE', fetchFn)).toEqual({ status: 'ready', meta: NIFTY });
    expect(await loadInstrumentMeta('ASKED-ONCE', fetchFn)).toEqual({ status: 'ready', meta: NIFTY });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('gives up within 10 seconds when nothing answers', async () => {
    vi.useFakeTimers();
    const never = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    const pending = loadInstrumentMeta('SILENT', never);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toEqual({ status: 'unavailable', meta: null });
  });

  it('does not remember a failed answer, so the next try can succeed', async () => {
    expect(await loadInstrumentMeta('RECOVERS', answer({}, 502))).toEqual({ status: 'unavailable', meta: null });
    expect(await loadInstrumentMeta('RECOVERS', answer({ instrument: NIFTY }))).toEqual({ status: 'ready', meta: NIFTY });
  });

  it('says so when the feed answers that it does not know the symbol', async () => {
    expect(await loadInstrumentMeta('NOSUCH', answer({ instrument: null }))).toEqual({ status: 'unknown', meta: null });
  });
});

describe('lotSizeFor', () => {
  it('uses the derivative lot for an option contract and for an index', () => {
    expect(lotSizeFor(NIFTY, true)).toBe(65);
    expect(lotSizeFor(NIFTY, false)).toBe(65);
  });

  it('uses the cash lot for a share', () => {
    expect(lotSizeFor({ ...NIFTY, instrumentType: 'EQUITY', derivativeLotSize: 500 }, false)).toBe(1);
  });

  it('uses the index lot when the index has no derivatives, as the server does', () => {
    expect(lotSizeFor({ ...NIFTY, derivativeLotSize: null }, false)).toBe(1);
  });

  it('is unknown for an option whose lot is not published, never 1', () => {
    expect(lotSizeFor({ ...NIFTY, derivativeLotSize: null }, true)).toBeNull();
    expect(lotSizeFor(null, true)).toBeNull();
    expect(lotSizeFor(null, false)).toBeNull();
  });
});
