/**
 * Options positioning (Task 3D-2): the put/call ratio and open interest by
 * strike, read once a day after the NSE close and stored, so Research can
 * show how positioning in a symbol's option chain moved across sessions.
 *
 * Pure functions only. The daily job (`options-positioning-snapshot.service.ts`)
 * fetches the chain from the live-feed bridge and stores what `computePositioning`
 * returns; the read route (`research-options.service.ts`) turns stored rows back
 * into the wire shape.
 *
 * ── WHAT THIS IS AND IS NOT ────────────────────────────────────────────────
 *
 * It describes where option open interest sits and how it changed. It does not
 * say what to trade, and no string here says where price will go. A large call
 * OI strike is "the strike with the most call open interest", nothing more.
 *
 * ── MISSING IS MISSING ─────────────────────────────────────────────────────
 *
 * The bridge builds each leg as `oi ?? 0`, `previous_oi ?? 0`, `volume ?? 0`,
 * so a zero can mean "the feed sent nothing". The rules that follow from that:
 *
 *   - A ratio with a zero denominator is null, never 0 or Infinity.
 *   - When no strike on either side carries a previous-day OI, the feed did
 *     not publish it: previous OI (totals and per strike) is stored as null,
 *     so no change in OI is shown, rather than a change equal to all of today's OI.
 *   - Max pain needs open interest; a chain with none has no max pain.
 *   - A malformed row is dropped, never repaired.
 */

import { istMidnightUtc, nextTradingDay } from '@startova/market-data';

/** Bumped whenever a stored number would be computed differently. */
export const POSITIONING_RULES_VERSION = 'options-positioning-v1';

/** Strikes kept on each side of the strike nearest spot in the stored ladder. */
export const LADDER_STRIKES_EACH_SIDE = 15;

/** Hard cap on strikes read from one chain (NIFTY lists a few hundred). */
const MAX_CHAIN_STRIKES = 1_000;

/** One leg as the snapshot reads it. */
export interface PositioningLeg {
  oi: number;
  prevOi: number;
  volume: number;
}

export interface PositioningStrike {
  strike: number;
  call: PositioningLeg | null;
  put: PositioningLeg | null;
}

export interface ParsedChain {
  spot: number | null;
  resolvedExpiry: string | null;
  /** When the bridge fetched the chain body from Dhan; null when it did not say. */
  chainAt: Date | null;
  strikes: PositioningStrike[];
  /** The bridge's fault label, when it answered with one. */
  fault: string | null;
}

/** One stored ladder row: [strike, callOi, callPrevOi|null, callVolume, putOi, putPrevOi|null, putVolume]. */
export type LadderRow = [number, number, number | null, number, number, number | null, number];

export interface PositioningSummary {
  spot: number | null;
  totalCallOi: number;
  totalPutOi: number;
  prevCallOi: number | null;
  prevPutOi: number | null;
  callVolume: number;
  putVolume: number;
  pcrOi: number | null;
  pcrVolume: number | null;
  maxPain: number | null;
  maxCallOiStrike: number | null;
  maxPutOiStrike: number | null;
  strikeCount: number;
  strikes: LadderRow[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function nonNegative(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseLeg(raw: unknown): PositioningLeg | null {
  if (!raw || typeof raw !== 'object') return null;
  const x = raw as Record<string, unknown>;
  const oi = nonNegative(x.oi);
  if (oi === null) return null;
  return { oi, prevOi: nonNegative(x.previousOi) ?? 0, volume: nonNegative(x.volume) ?? 0 };
}

/** Parse the bridge's `/optionchain` body. Anything malformed is dropped. */
export function parseBridgeChain(body: unknown): ParsedChain {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const spotN = nonNegative(b.spot);
  const at = typeof b.chainAt === 'string' ? new Date(b.chainAt) : null;
  const rows = Array.isArray(b.strikes) ? b.strikes.slice(0, MAX_CHAIN_STRIKES) : [];
  const seen = new Set<number>();
  const strikes: PositioningStrike[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    const strike = nonNegative(x.strike);
    if (strike === null || strike === 0 || seen.has(strike)) continue;
    const call = parseLeg(x.ce);
    const put = parseLeg(x.pe);
    if (!call && !put) continue;
    seen.add(strike);
    strikes.push({ strike, call, put });
  }
  strikes.sort((a, b2) => a.strike - b2.strike);
  return {
    spot: spotN !== null && spotN > 0 ? spotN : null,
    resolvedExpiry: typeof b.resolvedExpiry === 'string' && ISO_DATE.test(b.resolvedExpiry) ? b.resolvedExpiry : null,
    chainAt: at && Number.isFinite(at.getTime()) ? at : null,
    strikes,
    fault: typeof b.fault === 'string' ? b.fault.slice(0, 40) : null,
  };
}

function ratio(num: number, den: number): number | null {
  return den > 0 ? Math.round((num / den) * 10_000) / 10_000 : null;
}

/**
 * The expiry price at which option writers would pay out least, given today's
 * open interest: for each listed strike K, the sum over every strike s of
 * callOi(s)·max(0, K − s) + putOi(s)·max(0, s − K); the lowest-total K wins
 * (the lower strike on a tie). Null when the chain carries no open interest.
 */
export function maxPain(strikes: ReadonlyArray<PositioningStrike>): number | null {
  const total = strikes.reduce((s, r) => s + (r.call?.oi ?? 0) + (r.put?.oi ?? 0), 0);
  if (total <= 0) return null;
  let best: { strike: number; pain: number } | null = null;
  for (const k of strikes) {
    let pain = 0;
    for (const s of strikes) {
      if (s.call && k.strike > s.strike) pain += s.call.oi * (k.strike - s.strike);
      if (s.put && s.strike > k.strike) pain += s.put.oi * (s.strike - k.strike);
    }
    if (!best || pain < best.pain) best = { strike: k.strike, pain };
  }
  return best?.strike ?? null;
}

function heaviest(strikes: ReadonlyArray<PositioningStrike>, side: 'call' | 'put'): number | null {
  let best: { strike: number; oi: number } | null = null;
  for (const s of strikes) {
    const oi = s[side]?.oi ?? 0;
    if (oi > 0 && (!best || oi > best.oi)) best = { strike: s.strike, oi };
  }
  return best?.strike ?? null;
}

/** Index of the strike nearest `price` (the lower one on a tie); -1 for an empty list. */
function nearestIndex(strikes: ReadonlyArray<PositioningStrike>, price: number): number {
  let idx = -1;
  let gap = Infinity;
  strikes.forEach((s, i) => {
    const d = Math.abs(s.strike - price);
    if (d < gap) {
      gap = d;
      idx = i;
    }
  });
  return idx;
}

/**
 * Totals, ratios and the stored ladder for one chain. Totals and ratios cover
 * every strike; the ladder keeps `LADDER_STRIKES_EACH_SIDE` strikes either side
 * of the strike nearest spot (or of max pain, then the middle strike, when the
 * chain carries no spot).
 */
export function computePositioning(chain: Pick<ParsedChain, 'spot' | 'strikes'>, each = LADDER_STRIKES_EACH_SIDE): PositioningSummary {
  const strikes = chain.strikes;
  let totalCallOi = 0;
  let totalPutOi = 0;
  let prevCall = 0;
  let prevPut = 0;
  let callVolume = 0;
  let putVolume = 0;
  for (const s of strikes) {
    totalCallOi += s.call?.oi ?? 0;
    totalPutOi += s.put?.oi ?? 0;
    prevCall += s.call?.prevOi ?? 0;
    prevPut += s.put?.prevOi ?? 0;
    callVolume += s.call?.volume ?? 0;
    putVolume += s.put?.volume ?? 0;
  }
  const hasPrev = prevCall + prevPut > 0;
  const pain = maxPain(strikes);

  const centre = chain.spot ?? pain ?? (strikes.length ? strikes[Math.floor(strikes.length / 2)].strike : null);
  const mid = centre === null ? -1 : nearestIndex(strikes, centre);
  const window = mid < 0 ? [] : strikes.slice(Math.max(0, mid - each), mid + each + 1);
  const ladder: LadderRow[] = window.map((s) => [
    s.strike,
    s.call?.oi ?? 0,
    hasPrev && s.call ? s.call.prevOi : null,
    s.call?.volume ?? 0,
    s.put?.oi ?? 0,
    hasPrev && s.put ? s.put.prevOi : null,
    s.put?.volume ?? 0,
  ]);

  return {
    spot: chain.spot,
    totalCallOi,
    totalPutOi,
    prevCallOi: hasPrev ? prevCall : null,
    prevPutOi: hasPrev ? prevPut : null,
    callVolume,
    putVolume,
    pcrOi: ratio(totalPutOi, totalCallOi),
    pcrVolume: ratio(putVolume, callVolume),
    maxPain: pain,
    maxCallOiStrike: heaviest(strikes, 'call'),
    maxPutOiStrike: heaviest(strikes, 'put'),
    strikeCount: strikes.length,
    strikes: ladder,
  };
}

/**
 * The series to read on `tradingDate`: the nearest expiry strictly after it,
 * so the snapshot follows the series still listed the next session (on an
 * expiry day, the expiring series has settled by the time the job runs).
 */
export function pickSeries(expiries: ReadonlyArray<unknown>, tradingDate: string): string | null {
  const valid = expiries.filter((e): e is string => typeof e === 'string' && ISO_DATE.test(e) && e > tradingDate).sort();
  return valid[0] ?? null;
}

/** 15:30 IST on `tradingDate`, as UTC milliseconds. */
export function sessionCloseUtc(tradingDate: string): number {
  return Date.parse(`${tradingDate}T10:00:00.000Z`);
}

/**
 * 09:00 IST (the pre-open) of the first NSE trading day after `tradingDate`,
 * as UTC milliseconds. Until then, Dhan's chain still carries that session's
 * closing open interest.
 */
export function nextPreOpenUtc(tradingDate: string): number {
  const next = nextTradingDay(istMidnightUtc(tradingDate));
  return next.getTime() + 9 * 60 * 60_000;
}

/**
 * Whether a chain fetched at `chainAt` describes `tradingDate`'s close: fetched
 * after 15:30 IST that day and before the next session's 09:00 IST pre-open. A
 * chain cached from during the session, or from a later session, is not
 * stored as the close.
 */
export function chainDescribesClose(chainAt: Date | null, tradingDate: string): boolean {
  if (!chainAt) return false;
  const t = chainAt.getTime();
  return t >= sessionCloseUtc(tradingDate) && t < nextPreOpenUtc(tradingDate);
}

/** One ladder row as the read route returns it. */
export interface LadderStrike {
  strike: number;
  callOi: number;
  putOi: number;
  /** Change since the previous session's close; null when the feed published no previous OI. */
  callOiChange: number | null;
  putOiChange: number | null;
  callVolume: number;
  putVolume: number;
}

/** Decode a stored ladder; malformed rows are dropped. */
export function decodeLadder(raw: unknown): LadderStrike[] {
  if (!Array.isArray(raw)) return [];
  const out: LadderStrike[] = [];
  for (const r of raw.slice(0, 2 * LADDER_STRIKES_EACH_SIDE + 1)) {
    if (!Array.isArray(r) || r.length !== 7) continue;
    const [strike, cOi, cPrev, cVol, pOi, pPrev, pVol] = r as unknown[];
    const nums = [strike, cOi, cVol, pOi, pVol].map(nonNegative);
    if (nums.some((n) => n === null)) continue;
    const prev = (v: unknown) => (v === null ? null : nonNegative(v));
    const cp = prev(cPrev);
    const pp = prev(pPrev);
    out.push({
      strike: nums[0] as number,
      callOi: nums[1] as number,
      putOi: nums[3] as number,
      callOiChange: cp === null ? null : (nums[1] as number) - cp,
      putOiChange: pp === null ? null : (nums[3] as number) - pp,
      callVolume: nums[2] as number,
      putVolume: nums[4] as number,
    });
  }
  return out;
}
