import { CANDLE_MS, sessionKey, type Candle, type Side } from './structure-engine';

/**
 * Context signals the structure scan adds to each stock (pure functions, no
 * I/O): relative volume, higher-timeframe trend and sector breadth.
 *
 * All three are computed from data the scan already holds: the closed 5-minute
 * candles it reads from the live-feed bridge, the bridge's quote snapshot, and
 * the stock-to-sector map (Dhan company info, see SectorMapService). None of
 * them is a level or an instruction; each is a fact with its working, and each
 * returns null (not assessed) rather than a guess when its inputs are short.
 */
export const CONTEXT_RULES_VERSION = 'context-v1';

const IST_OFFSET_MS = 330 * 60_000;
/** NSE cash session opens 09:15 IST: higher-timeframe buckets are aligned to it, as exchange charts are. */
const SESSION_OPEN_MIN = 9 * 60 + 15;
/** Prior sessions needed before relative volume is shown. */
export const RVOL_MIN_SESSIONS = 2;
/** EMA length for the higher-timeframe trend read. */
export const TREND_EMA = 20;

/** Minutes since 00:00 IST of an instant. */
function istMinute(t: number): number {
  const d = new Date(t + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

// ------------------------------------------------------------ relative volume

export interface RelativeVolume {
  /** Today's volume up to the last closed candle, over the prior sessions' mean up to the same time. 2 dp. */
  ratio: number;
  /** Prior sessions in the baseline. */
  sessions: number;
  /** Open time of the last closed candle the ratio is measured to. */
  asOf: number;
}

/**
 * Today's cumulative volume to the last closed candle against the mean
 * cumulative volume of the prior sessions in the window to the same minute of
 * the day. Null with fewer than RVOL_MIN_SESSIONS prior sessions, or no volume
 * reported (indices).
 */
export function relativeVolume(closed: ReadonlyArray<Candle>): RelativeVolume | null {
  if (closed.length === 0) return null;
  const last = closed[closed.length - 1];
  const today = sessionKey(last.t);
  const cutoff = istMinute(last.t);
  const bySession = new Map<string, number>();
  for (const c of closed) {
    if (istMinute(c.t) > cutoff) continue;
    const k = sessionKey(c.t);
    bySession.set(k, (bySession.get(k) ?? 0) + c.v);
  }
  const todayVol = bySession.get(today) ?? 0;
  const prior = [...bySession.entries()].filter(([k, v]) => k < today && v > 0).map(([, v]) => v);
  if (prior.length < RVOL_MIN_SESSIONS || todayVol <= 0) return null;
  const base = prior.reduce((a, b) => a + b, 0) / prior.length;
  if (!(base > 0)) return null;
  return { ratio: Math.round((todayVol / base) * 100) / 100, sessions: prior.length, asOf: last.t };
}

// ------------------------------------------------------- higher timeframes

/**
 * Closed 5-minute candles folded into `minutes`-wide bars aligned to the 09:15
 * IST open, one session at a time. A bar is kept only when every 5-minute
 * candle it spans is present and closed, so the forming bar never counts.
 */
export function aggregate(closed: ReadonlyArray<Candle>, minutes: number): Candle[] {
  const per = minutes / (CANDLE_MS / 60_000);
  const buckets = new Map<string, Candle[]>();
  for (const c of closed) {
    const offset = istMinute(c.t) - SESSION_OPEN_MIN;
    if (offset < 0) continue;
    const key = `${sessionKey(c.t)}|${Math.floor(offset / minutes)}`;
    const arr = buckets.get(key);
    if (arr) arr.push(c);
    else buckets.set(key, [c]);
  }
  const out: Candle[] = [];
  for (const arr of buckets.values()) {
    if (arr.length !== per) continue;
    arr.sort((a, b) => a.t - b.t);
    out.push({
      t: arr[0].t,
      o: arr[0].o,
      h: Math.max(...arr.map((c) => c.h)),
      l: Math.min(...arr.map((c) => c.l)),
      c: arr[arr.length - 1].c,
      v: arr.reduce((a, c) => a + c.v, 0),
    });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Exponential moving average of the last value; null below `period` values. */
export function ema(values: ReadonlyArray<number>, period: number): number | null {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let e = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}

export interface TimeframeRead {
  tf: '15m' | '1h';
  /** Last complete bar's close above ('up') or below ('down') its EMA-20; null without enough bars. */
  trend: 'up' | 'down' | null;
  /** Open time of the last complete bar, or null. */
  barAt: number | null;
  bars: number;
}

function readTimeframe(closed: ReadonlyArray<Candle>, tf: '15m' | '1h'): TimeframeRead {
  const bars = aggregate(closed, tf === '15m' ? 15 : 60);
  const e = ema(
    bars.map((b) => b.c),
    TREND_EMA,
  );
  const last = bars[bars.length - 1];
  if (e === null || !last || last.c === e) return { tf, trend: null, barAt: last?.t ?? null, bars: bars.length };
  return { tf, trend: last.c > e ? 'up' : 'down', barAt: last.t, bars: bars.length };
}

export function higherTimeframes(closed: ReadonlyArray<Candle>): { m15: TimeframeRead; h1: TimeframeRead } {
  return { m15: readTimeframe(closed, '15m'), h1: readTimeframe(closed, '1h') };
}

export type CheckOutcome = { result: 'pass' | 'fail' | 'not_assessed'; detail: string };

/** Both higher timeframes must point the side's way to pass; either unknown is not assessed. */
export function timeframeAgreement(side: Side, tfs: { m15: TimeframeRead; h1: TimeframeRead } | null | undefined): CheckOutcome {
  if (!tfs || tfs.m15.trend === null || tfs.h1.trend === null) {
    return { result: 'not_assessed', detail: 'Not enough closed 15-minute and 1-hour bars to read the trend' };
  }
  const want = side === 'bull' ? 'up' : 'down';
  const word = (t: 'up' | 'down') => (t === 'up' ? 'above' : 'below');
  const detail = `15-minute close ${word(tfs.m15.trend)} its 20-bar average; 1-hour close ${word(tfs.h1.trend)} its 20-bar average`;
  return { result: tfs.m15.trend === want && tfs.h1.trend === want ? 'pass' : 'fail', detail };
}

// ---------------------------------------------------------------- sectors

export interface SectorRead {
  sector: string;
  /** F&O stocks in this sector with a change today. */
  members: number;
  advancing: number;
  declining: number;
  /** Median change of those stocks, %, 2 dp. */
  medianChangePct: number | null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Breadth of each sector from its own stocks' changes today. */
export function sectorBreadth(
  sectorOf: ReadonlyMap<string, string>,
  changes: ReadonlyArray<{ symbol: string; changePct: number }>,
): Map<string, SectorRead> {
  const groups = new Map<string, number[]>();
  for (const c of changes) {
    const s = sectorOf.get(c.symbol);
    if (!s || !Number.isFinite(c.changePct)) continue;
    const arr = groups.get(s);
    if (arr) arr.push(c.changePct);
    else groups.set(s, [c.changePct]);
  }
  const out = new Map<string, SectorRead>();
  for (const [sector, arr] of groups) {
    const med = median(arr);
    out.set(sector, {
      sector,
      members: arr.length,
      advancing: arr.filter((x) => x > 0).length,
      declining: arr.filter((x) => x < 0).length,
      medianChangePct: med === null ? null : Math.round(med * 100) / 100,
    });
  }
  return out;
}

/** Fewest stocks a sector needs before its breadth is read. */
export const SECTOR_MIN_MEMBERS = 3;

/** The stock's sector agrees when most of its sector's F&O stocks move the side's way today. */
export function sectorAgreement(side: Side, read: SectorRead | null | undefined): CheckOutcome {
  if (!read) return { result: 'not_assessed', detail: 'No sector on record for this stock' };
  if (read.members < SECTOR_MIN_MEMBERS) {
    return { result: 'not_assessed', detail: `${read.sector}: only ${read.members} F&O stock${read.members === 1 ? '' : 's'} in the sector, too few to read` };
  }
  const up = read.advancing;
  const down = read.declining;
  const detail = `${read.sector}: ${up} of ${read.members} F&O stocks up, ${down} down today`;
  const pass = side === 'bull' ? up > down : down > up;
  return { result: pass ? 'pass' : 'fail', detail };
}

/** Relative-volume vote: participation at or above the prior sessions' pace. */
export function volumeParticipation(rv: RelativeVolume | null | undefined): CheckOutcome {
  if (!rv) return { result: 'not_assessed', detail: 'Fewer than two prior sessions of volume in the window' };
  const detail = `Volume so far today is ${rv.ratio.toFixed(1)}× the average of the prior ${rv.sessions} sessions to the same time`;
  return { result: rv.ratio >= 1 ? 'pass' : 'fail', detail };
}
