import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { SLOT_MS, pctFrom, type StageBar, type StageProfile, type StageStock } from './model';

/** GET /workstation/stage, as services/api/src/workstation/stage.ts builds it. */
export type HistoryReason = 'scan_off' | 'not_scanned' | 'candles_unreachable' | 'no_candles' | 'older_session' | 'unreadable';

export interface StageSetup {
  state: string;
  held: number;
  assessed: number;
  total: number;
  /** One mark per check, in the order of CHECK_ORDER. Absent on older API builds. */
  marks?: string;
  stale: boolean;
}

export interface StageResponseStock {
  symbol: string;
  name: string;
  previousClose: number;
  open: number;
  high: number;
  low: number;
  ltp: number;
  changePct: number;
  sector: string | null;
  /** Volume so far against the average of the last sessions to the same time. Absent on older API builds. */
  volumeRatio?: number | null;
  history:
    | { status: 'ok'; lastClosedAt: string; behind: boolean; path: (number | null)[]; profile: { rising: number[]; falling: number[] } | null }
    | { status: 'unavailable'; reason: HistoryReason };
  setup: { bull: StageSetup | null; bear: StageSetup | null };
}

export type StageResponse =
  | {
      status: 'ok';
      rulesVersion: string;
      snapshotAt: string;
      session: string;
      sessionLive: boolean;
      marketOpen: boolean;
      stale: boolean;
      slots: number;
      scan: { enabled: boolean; paused: boolean; withHistory: number; lastScanAt: string | null };
      stocks: StageResponseStock[];
      excluded: { symbol: string; reason: string }[];
    }
  | { status: 'unavailable'; reason: string }
  | { status: 'disabled'; reason: string };

export type StageCandlesResponse =
  | { status: 'ok'; stocks: { symbol: string; session: string; lastClosedAt: string; bars: number[][] }[] }
  | { status: 'disabled'; reason: string };

/** The busiest band is 1000 by construction. */
const PROFILE_MAX = 1000;
// Unchanged history keeps the same objects, so a price tick never makes the stage redraw its paths.
const profiles = new WeakMap<object, StageProfile>();
const barsCache = new WeakMap<object, StageBar[]>();

function profile(p: { rising: number[]; falling: number[] } | null): StageProfile | null {
  if (!p) return null;
  let out = profiles.get(p);
  if (!out) profiles.set(p, (out = { ...p, max: PROFILE_MAX }));
  return out;
}

function bars(session: string, rows: number[][]): StageBar[] {
  let out = barsCache.get(rows);
  if (!out) {
    const open = Date.parse(`${session}T09:15:00+05:30`);
    barsCache.set(rows, (out = rows.map(([slot, o, h, l, c, v]) => ({ t: open + slot * SLOT_MS, o, h, l, c, v }))));
  }
  return out;
}

/**
 * The API's stage with newer live prices laid over it. A live quote is used
 * only when it belongs to the same session; otherwise the API's own snapshot
 * price stands, so a path and its live end are always the same day.
 */
export function mergeStage(res: StageResponse | undefined, candles: StageCandlesResponse | undefined, quotes: readonly DhanLiveQuote[] | null): StageStock[] {
  if (res?.status !== 'ok') return [];
  const live = new Map((quotes ?? []).filter((q) => q.session === res.session && q.ltp).map((q) => [q.symbol, q]));
  const byCandles = new Map((candles?.status === 'ok' ? candles.stocks : []).filter((c) => c.session === res.session).map((c) => [c.symbol, c]));
  return res.stocks.map((s) => {
    const q = live.get(s.symbol);
    const ltp = q?.ltp || s.ltp;
    const pct = pctFrom(s.previousClose, ltp);
    const setup = pct > 0 ? s.setup.bull : pct < 0 ? s.setup.bear : null;
    const c = byCandles.get(s.symbol);
    return {
      symbol: s.symbol,
      name: s.name,
      sector: s.sector ?? null,
      ltp,
      previousClose: s.previousClose,
      open: s.open,
      high: q?.high || s.high,
      low: q?.low || s.low,
      pct,
      path: s.history.status === 'ok' ? s.history.path : null,
      profile: s.history.status === 'ok' ? profile(s.history.profile) : null,
      bars: c ? bars(c.session, c.bars) : null,
      state: setup ? (setup.stale ? `${setup.state} (older scan)` : setup.state) : null,
      checks: setup && setup.assessed > 0 ? { held: setup.held, of: setup.assessed } : null,
      marks: setup?.marks ?? null,
      volumeRatio: s.volumeRatio ?? null,
    };
  });
}

const REASON_WORDS: Record<HistoryReason, string> = {
  scan_off: 'the structure scan is switched off',
  not_scanned: 'not read by the scan yet',
  candles_unreachable: 'the market-data feed did not answer; the scan will try again',
  no_candles: 'the market-data feed has no candles for them',
  older_session: 'the last read is from an earlier session',
  unreadable: 'the stored candles could not be read',
};

/** One plain sentence when paths are missing, or null when every stock has one. */
export function missingHistory(res: StageResponse | null): string | null {
  if (res?.status !== 'ok') return null;
  // The scan retries by itself, so this is the cause to name, whatever each stock says.
  const paused = res.scan.paused ? 'The scan is paused until the market-data login is renewed. ' : '';
  const late = res.stocks.filter((s) => s.history.status === 'ok' && s.history.behind);
  const newest = late.map((s) => (s.history.status === 'ok' ? s.history.lastClosedAt : '')).sort().pop();
  const stops = newest
    ? `${late.length} of ${res.stocks.length} paths stop early, the latest at ${new Date(Date.parse(newest) + SLOT_MS).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST; the line after that runs straight to the latest price. `
    : '';
  const counts = new Map<HistoryReason, number>();
  for (const s of res.stocks) if (s.history.status !== 'ok') counts.set(s.history.reason, (counts.get(s.history.reason) ?? 0) + 1);
  if (counts.size === 0) return (paused + stops).trim() || null;
  const total = Array.from(counts.values()).reduce((a, b) => a + b, 0);
  const why = Array.from(counts).map(([r, n]) => (counts.size > 1 ? `${n}: ${REASON_WORDS[r]}` : REASON_WORDS[r]));
  return `${paused}${stops}${total === res.stocks.length ? 'No stock has' : `${total} of ${res.stocks.length} stocks have no`}${total === res.stocks.length ? ' a' : ''} path for this session (${why.join('; ')}). Positions, ranks and day ranges are real.`;
}
