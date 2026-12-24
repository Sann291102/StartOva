/**
 * StartOva Intelligence, milestone 3: the structure engine.
 *
 * Pure functions over CLOSED 5-minute candles. Nothing here fetches, stores
 * or decides; it describes what the candles show, as evidence:
 *
 *   VWAP side · order-block zone · break of structure · fair value gap ·
 *   liquidity sweep · retests of the zone
 *
 * The rules are ported from the sentinel-py watch detectors
 * (`services/sentinel-py/app/watch/indicators.py`: find_swing_pivots,
 * find_levels, find_sweeps, find_fair_value_gaps, find_zones,
 * count_zone_touches, vwap_series, atr) so the two describe a chart the same
 * way. The owner chose a TypeScript engine in the API over calling sentinel-py
 * (2026-12-20). When one of the two changes, change the other, or bump
 * STRUCTURE_RULES_VERSION.
 *
 * Product rules (ADR-002): no output here is an entry, a stop, a target or an
 * instruction. Zone edges are stored as facts about the chart (the zone store
 * keeps them so a zone is never repainted), and the screen shows states that
 * describe evidence ("Fresh zone, untested"), never what to do about it.
 *
 * The forming candle is never used: `closedCandles` drops every candle whose
 * five minutes have not ended.
 */

export const STRUCTURE_RULES_VERSION = 'structure-v1';
export const CANDLE_MS = 5 * 60_000;

/** sentinel-py constants, same names. */
export const ATR_PERIOD = 14;
export const PIVOT_WINDOW = 2;
export const MIN_LEVEL_TOUCHES = 2;
export const ZONE_MAX_BASE_BARS = 3;
export const ZONE_MIN_DEPARTURE_ATR = 1.5;
export const BASE_MAX_BODY_ATR = 0.5;
export const IMPULSE_MAX_BARS = 6;
/** Gap and sweep evidence counts only from the last hour of closed candles (12 x 5 m). */
export const RECENT_BARS = 12;

/** IST is UTC+5:30 with no daylight saving. */
const IST_OFFSET_MS = 330 * 60_000;

export interface Candle {
  /** Candle OPEN time, epoch ms. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export type Side = 'bull' | 'bear';
export type ZoneKind = 'demand' | 'supply';
export type ZoneStatus = 'fresh' | 'touched' | 'broken';

export interface Zone {
  kind: ZoneKind;
  top: number;
  bottom: number;
  /** Open time of the last base candle: the zone's identity with the rule version. */
  formedAt: number;
  /** Index of the last candle of the move away from the base. */
  departureEnd: number;
  departureAtr: number;
  /** Distinct returns into the zone after it formed. */
  touches: number;
  status: ZoneStatus;
  /** Open time of the candle that closed beyond the far edge, if any. */
  brokenAt: number | null;
  /** Open time of the first candle of each return into the zone (M5 chart markers). */
  touchedAt: number[];
}

export interface Gap {
  bullish: boolean;
  top: number;
  bottom: number;
  /** Open time of the middle candle. */
  at: number;
  filled: boolean;
}

export interface Sweep {
  bullish: boolean;
  /** The pool's price (a level price turned at least twice). */
  pool: number;
  at: number;
}

export type ChipState = boolean | null;

export interface SideEvidence {
  /** Last close above (bull) / below (bear) session VWAP. null: no volume, no VWAP. */
  vwap: ChipState;
  /** The nearest same-side zone that has not been broken. */
  ob: 'none' | 'fresh' | 'touched';
  /** The latest break of structure is on this side and happened this session. */
  bos: boolean;
  /** A same-side gap left in the last hour: none, still open, or since filled. */
  fvg: 'none' | 'open' | 'filled';
  /** A same-side liquidity sweep in the last hour. */
  sweep: boolean;
  /** Retests of the zone in `ob`: 0, 1, 2 (2 = two or more). */
  retest: 0 | 1 | 2;
  state: { key: StructureStateKey; label: string };
  /**
   * Formation time of the zone the state is about: the active zone, or for
   * 'zone-broken' the zone broken this session; null otherwise. With the
   * symbol, side and rule version it identifies the zone (milestone 4 records).
   */
  zoneFormedAt: number | null;
  /** Plain-language working, one line per chip. */
  working: string[];
}

export type StructureStateKey = 'retest-in-progress' | 'fresh-untested' | 'retested' | 'zone-broken' | 'no-zone';

export const STRUCTURE_STATE_LABEL: Record<StructureStateKey, string> = {
  'retest-in-progress': 'Retest in progress',
  'fresh-untested': 'Fresh zone, untested',
  retested: 'Zone retested, price away',
  'zone-broken': 'Zone broken this session',
  'no-zone': 'No active zone',
};

/**
 * Milestone 5: something the engine saw happen on one closed candle, for the
 * customer chart's markers. A time, a kind and a side only: no price, no zone
 * edge, no VWAP value (owner decision, 2026-12-20). The admin chart reads the
 * edges separately.
 */
export type StructureEventKind = 'zone_formed' | 'zone_retest' | 'zone_broken' | 'bos' | 'sweep' | 'fvg';

export interface StructureEvent {
  /** Open time of the candle the event happened on, epoch ms. */
  at: number;
  kind: StructureEventKind;
  side: Side;
}

/** Events kept per symbol: the newest, from the last two sessions. */
export const MAX_EVENTS = 120;
export const EVENT_SESSIONS = 2;

export interface StructureResult {
  rulesVersion: string;
  /** Open time of the newest closed candle used. */
  lastClosedAt: number;
  closedCandles: number;
  atr: number | null;
  vwap: number | null;
  zones: Zone[];
  bull: SideEvidence;
  bear: SideEvidence;
  /** Chart markers, oldest first (milestone 5). */
  events: StructureEvent[];
}

export type StructureOutcome = { ok: true; result: StructureResult } | { ok: false; reason: 'too_few_candles' | 'no_closed_candles' };

const DAY_MS = 86_400_000;
/** The last day named: the engine asks for the same day candle after candle. */
let lastDay = { number: Number.NaN, key: '' };

/** IST calendar day of an instant, as yyyy-mm-dd. */
export function sessionKey(t: number): string {
  const number = Math.floor((t + IST_OFFSET_MS) / DAY_MS);
  if (number !== lastDay.number) lastDay = { number, key: new Date(number * DAY_MS).toISOString().slice(0, 10) };
  return lastDay.key;
}

/**
 * Candles whose five minutes have ended at `now`, oldest first, de-duplicated
 * by open time and with impossible bars (non-finite, high below low) dropped.
 */
export function closedCandles(raw: ReadonlyArray<Candle>, now: number): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const c of raw) {
    if (![c.t, c.o, c.h, c.l, c.c].every(Number.isFinite) || c.h < c.l) continue;
    if (c.t + CANDLE_MS > now) continue;
    byTime.set(c.t, { ...c, v: Number.isFinite(c.v) && c.v > 0 ? c.v : 0 });
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

/** Mean true range of the last `period` candles; null below period + 1 candles. */
export function atr(candles: ReadonlyArray<Candle>, period = ATR_PERIOD): number | null {
  if (candles.length < period + 1) return null;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    sum += Math.max(cur.h - cur.l, Math.abs(cur.h - prev.c), Math.abs(cur.l - prev.c));
  }
  return sum / period;
}

/** Strict swing pivots with `window` bars on both sides; the newest bars can never be pivots. */
export function swingPivots(candles: ReadonlyArray<Candle>, window = PIVOT_WINDOW): { highs: number[]; lows: number[] } {
  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = window; i < candles.length - window; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - window; j <= i + window; j++) {
      if (j === i) continue;
      if (!(candles[i].h > candles[j].h)) isHigh = false;
      if (!(candles[i].l < candles[j].l)) isLow = false;
    }
    if (isHigh) highs.push(i);
    if (isLow) lows.push(i);
  }
  return { highs, lows };
}

interface Level {
  price: number;
  support: boolean;
  /** Index of the newest pivot in the cluster. */
  lastIndex: number;
}

/** Levels turned at MIN_LEVEL_TOUCHES+ times: pivots within 0.25 ATR clustered. */
export function levels(candles: ReadonlyArray<Candle>, atrValue: number): Level[] {
  const tolerance = atrValue * 0.25;
  if (!(tolerance > 0)) return [];
  const { highs, lows } = swingPivots(candles);
  const out: Level[] = [];
  const cluster = (indices: number[], support: boolean) => {
    const price = (i: number) => (support ? candles[i].l : candles[i].h);
    const groups: number[][] = [];
    for (const i of indices) {
      const g = groups.find((grp) => Math.abs(price(i) - price(grp[0])) <= tolerance);
      if (g) g.push(i);
      else groups.push([i]);
    }
    for (const g of groups) {
      if (g.length < MIN_LEVEL_TOUCHES) continue;
      out.push({ price: g.reduce((s, i) => s + price(i), 0) / g.length, support, lastIndex: Math.max(...g) });
    }
  };
  cluster(highs, false);
  cluster(lows, true);
  return out;
}

/** The first sweep of each pool: trades beyond it by more than the tolerance and CLOSES back. */
export function sweeps(candles: ReadonlyArray<Candle>, atrValue: number | null): Sweep[] {
  if (atrValue === null || atrValue <= 0) return [];
  const tolerance = atrValue * 0.25;
  const out: Sweep[] = [];
  for (const pool of levels(candles, atrValue)) {
    for (let i = pool.lastIndex + 1; i < candles.length; i++) {
      const c = candles[i];
      const took = pool.support ? c.l < pool.price - tolerance && c.c > pool.price : c.h > pool.price + tolerance && c.c < pool.price;
      if (took) {
        out.push({ bullish: pool.support, pool: pool.price, at: c.t });
        break;
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Three-candle imbalances, with whether a later candle traded back through the far edge. */
export function fairValueGaps(candles: ReadonlyArray<Candle>): Gap[] {
  const out: Gap[] = [];
  for (let i = 1; i < candles.length - 1; i++) {
    const first = candles[i - 1];
    const third = candles[i + 1];
    const later = candles.slice(i + 2);
    if (first.h < third.l) {
      out.push({ bullish: true, top: third.l, bottom: first.h, at: candles[i].t, filled: later.some((c) => c.l <= first.h) });
    }
    if (first.l > third.h) {
      out.push({ bullish: false, top: first.l, bottom: third.h, at: candles[i].t, filled: later.some((c) => c.h >= first.l) });
    }
  }
  return out;
}

/** How hard price left, from candles[0]; ends at the first close against the move. */
function departure(candles: ReadonlyArray<Candle>, atrValue: number): { up: boolean; end: number; sizeAtr: number } | null {
  if (candles.length < 2) return null;
  const up = candles[1].c > candles[0].o;
  let end = 1;
  for (let i = 2; i < Math.min(IMPULSE_MAX_BARS, candles.length); i++) {
    const progressed = up ? candles[i].c > candles[i - 1].c : candles[i].c < candles[i - 1].c;
    if (!progressed) break;
    end = i;
  }
  const displacement = candles[end].c - candles[0].o;
  if (Math.abs(displacement) / atrValue < ZONE_MIN_DEPARTURE_ATR || displacement > 0 !== up) return null;
  return { up, end, sizeAtr: Math.abs(displacement) / atrValue };
}

/**
 * Zones (order blocks): a base of up to three small-bodied candles that price
 * then left by at least 1.5 ATR. Demand when it left upward, supply when it
 * left downward. Newest first, one per formation time and kind. A zone is
 * broken by the first CLOSE beyond its far edge after it formed.
 */
export function zones(candles: ReadonlyArray<Candle>, atrValue: number | null): Zone[] {
  if (atrValue === null || atrValue <= 0 || candles.length < ZONE_MAX_BASE_BARS + 2) return [];
  const found = new Map<string, Zone>();
  for (let baseEnd = ZONE_MAX_BASE_BARS - 1; baseEnd < candles.length - 1; baseEnd++) {
    const dep = departure(candles.slice(baseEnd + 1), atrValue);
    if (!dep) continue;
    const base = candles.slice(Math.max(0, baseEnd - ZONE_MAX_BASE_BARS + 1), baseEnd + 1);
    if (base.some((c) => Math.abs(c.c - c.o) > BASE_MAX_BODY_ATR * atrValue)) continue;
    const top = Math.max(...base.map((c) => c.h));
    const bottom = Math.min(...base.map((c) => c.l));
    if (!(top > bottom)) continue;
    const kind: ZoneKind = dep.up ? 'demand' : 'supply';
    const departureEnd = baseEnd + 1 + dep.end;
    let touches = 0;
    let inside = false;
    let brokenAt: number | null = null;
    const touchedAt: number[] = [];
    for (const c of candles.slice(departureEnd + 1)) {
      const overlapping = c.l <= top && c.h >= bottom;
      if (overlapping && !inside) {
        touches += 1;
        touchedAt.push(c.t);
      }
      inside = overlapping;
      if ((kind === 'demand' && c.c < bottom) || (kind === 'supply' && c.c > top)) {
        brokenAt = c.t;
        break;
      }
    }
    const zone: Zone = {
      kind,
      top,
      bottom,
      formedAt: candles[baseEnd].t,
      departureEnd,
      departureAtr: dep.sizeAtr,
      touches,
      status: brokenAt !== null ? 'broken' : touches > 0 ? 'touched' : 'fresh',
      brokenAt,
      touchedAt,
    };
    const key = `${kind}|${zone.formedAt}`;
    if (!found.has(key)) found.set(key, zone);
  }
  return [...found.values()].sort((a, b) => b.formedAt - a.formedAt);
}

/** Session VWAP of the newest session; null when the session reports no volume. */
export function sessionVwap(candles: ReadonlyArray<Candle>): number | null {
  if (candles.length === 0) return null;
  const today = sessionKey(candles[candles.length - 1].t);
  let pv = 0;
  let vol = 0;
  for (const c of candles) {
    if (sessionKey(c.t) !== today || c.v <= 0) continue;
    pv += ((c.h + c.l + c.c) / 3) * c.v;
    vol += c.v;
  }
  return vol > 0 ? pv / vol : null;
}

/**
 * Running session VWAP after each candle (admin chart, M5 phase 2): resets at
 * each IST session, null until the session has reported volume. Same formula
 * as `sessionVwap`, so the last value of the newest session equals it.
 */
export function vwapSeries(candles: ReadonlyArray<Candle>): Array<{ t: number; vwap: number | null }> {
  const out: Array<{ t: number; vwap: number | null }> = [];
  let day = '';
  let pv = 0;
  let vol = 0;
  for (const c of candles) {
    const k = sessionKey(c.t);
    if (k !== day) {
      day = k;
      pv = 0;
      vol = 0;
    }
    if (c.v > 0) {
      pv += ((c.h + c.l + c.c) / 3) * c.v;
      vol += c.v;
    }
    out.push({ t: c.t, vwap: vol > 0 ? pv / vol : null });
  }
  return out;
}

/**
 * The latest break of structure, walking the candles in order: a close above
 * the most recent CONFIRMED swing high is a bullish break, a close below the
 * most recent confirmed swing low a bearish one (each swing breaks once). A
 * pivot counts only once PIVOT_WINDOW later candles have closed, so nothing
 * is confirmed by a candle that had not printed. Returns the side and candle
 * index of the newest break, or null. Bullish and bearish therefore never
 * both hold: the newer break is the current structure.
 */
export function latestBreak(candles: ReadonlyArray<Candle>): { side: Side; index: number } | null {
  const all = breaks(candles);
  return all.length ? all[all.length - 1] : null;
}

/** One break of structure: the side, the breaking candle, and the swing it broke. */
export interface Break {
  side: Side;
  /** Index of the candle whose close broke the swing. */
  index: number;
  /** Index of the swing candle that was broken. */
  pivot: number;
  /** The broken swing's high (bull) or low (bear). Admin chart only (M5 phase 2); never sent to customers. */
  level: number;
}

/** Every break of structure, oldest first, by the rule `latestBreak` describes. */
export function breaks(candles: ReadonlyArray<Candle>): Break[] {
  const { highs, lows } = swingPivots(candles);
  let hi = -1;
  let lo = -1;
  let hiBroken = false;
  let loBroken = false;
  let hp = 0;
  let lp = 0;
  const out: Break[] = [];
  for (let i = 0; i < candles.length; i++) {
    while (hp < highs.length && highs[hp] + PIVOT_WINDOW <= i) {
      hi = highs[hp++];
      hiBroken = false;
    }
    while (lp < lows.length && lows[lp] + PIVOT_WINDOW <= i) {
      lo = lows[lp++];
      loBroken = false;
    }
    if (hi >= 0 && !hiBroken && candles[i].c > candles[hi].h) {
      hiBroken = true;
      out.push({ side: 'bull', index: i, pivot: hi, level: candles[hi].h });
    }
    if (lo >= 0 && !loBroken && candles[i].c < candles[lo].l) {
      loBroken = true;
      out.push({ side: 'bear', index: i, pivot: lo, level: candles[lo].l });
    }
  }
  return out;
}

function sideEvidence(
  candles: ReadonlyArray<Candle>,
  side: Side,
  ctx: { vwap: number | null; zones: Zone[]; gaps: Gap[]; sweeps: Sweep[]; brk: { side: Side; index: number } | null; sessionStart: number; sessionStartT: number; recentT: number },
): SideEvidence {
  const last = candles[candles.length - 1];
  const bull = side === 'bull';
  const kind: ZoneKind = bull ? 'demand' : 'supply';
  const working: string[] = [];

  const vwap: ChipState = ctx.vwap === null ? null : bull ? last.c > ctx.vwap : last.c < ctx.vwap;
  // Words only: the VWAP value and the close stay on the server (M4 rule, M5 owner decision).
  working.push(
    ctx.vwap === null
      ? 'VWAP: no volume reported this session, so no VWAP'
      : `VWAP: the last close is ${last.c > ctx.vwap ? 'above' : last.c < ctx.vwap ? 'below' : 'at'} the session VWAP`,
  );

  const sameSide = ctx.zones.filter((z) => z.kind === kind);
  const active = sameSide.find((z) => z.status !== 'broken');
  const newestBroken = sameSide.find((z) => z.status === 'broken' && z.brokenAt !== null && z.brokenAt >= ctx.sessionStartT);
  const ob: SideEvidence['ob'] = active ? (active.touches === 0 ? 'fresh' : 'touched') : 'none';
  working.push(
    active
      ? `${bull ? 'Demand' : 'Supply'} zone formed at the ${new Date(active.formedAt + IST_OFFSET_MS).toISOString().slice(11, 16)} IST candle, left by ${active.departureAtr.toFixed(1)} ATR, ${active.touches} return${active.touches === 1 ? '' : 's'} since`
      : `No unbroken ${bull ? 'demand' : 'supply'} zone in the window`,
  );
  const retest: 0 | 1 | 2 = !active ? 0 : active.touches >= 2 ? 2 : (active.touches as 0 | 1);

  const bos = !!ctx.brk && ctx.brk.side === side && ctx.brk.index >= ctx.sessionStart;
  working.push(
    bos
      ? `Latest break of structure is ${bull ? 'bullish (closed above the last swing high)' : 'bearish (closed below the last swing low)'}, this session`
      : ctx.brk && ctx.brk.index >= ctx.sessionStart
        ? `Latest break of structure this session went the other way`
        : 'No break of structure this session',
  );

  // Only gaps from the last hour of closed candles: an old gap is not this move's imbalance.
  const todaysGaps = ctx.gaps.filter((g) => g.bullish === bull && g.at >= Math.max(ctx.sessionStartT, ctx.recentT));
  const openGap = todaysGaps.find((g) => !g.filled);
  const fvg: SideEvidence['fvg'] = openGap ? 'open' : todaysGaps.length ? 'filled' : 'none';
  working.push(
    openGap
      ? `${bull ? 'Bullish' : 'Bearish'} gap left in the last hour, still open`
      : todaysGaps.length
        ? `${bull ? 'Bullish' : 'Bearish'} gap left in the last hour, since filled`
        : `No ${bull ? 'bullish' : 'bearish'} gap in the last hour`,
  );

  const sweep = ctx.sweeps.some((x) => x.bullish === bull && x.at >= Math.max(ctx.sessionStartT, ctx.recentT));
  working.push(sweep ? `Swept ${bull ? 'a support' : 'a resistance'} pool and closed back in the last hour` : 'No sweep in the last hour');

  const lastInZone = active ? last.l <= active.top && last.h >= active.bottom : false;
  let key: StructureStateKey;
  if (active) key = lastInZone && active.touches > 0 ? 'retest-in-progress' : active.touches === 0 ? 'fresh-untested' : 'retested';
  else key = newestBroken ? 'zone-broken' : 'no-zone';
  const label = key === 'retest-in-progress' && active?.touches === 1 ? 'First retest in progress' : STRUCTURE_STATE_LABEL[key];
  const zoneFormedAt = active ? active.formedAt : key === 'zone-broken' && newestBroken ? newestBroken.formedAt : null;
  return { vwap, ob, bos, fvg, sweep, retest, state: { key, label }, zoneFormedAt, working };
}

/**
 * Chart markers from the last EVENT_SESSIONS sessions of closed candles,
 * oldest first, at most MAX_EVENTS (the newest kept). Times, kinds and sides
 * only. Gaps and sweeps use the same detectors as the evidence chips; every
 * zone formation, return and break is listed, not only the active zone's.
 */
export function structureEvents(
  candles: ReadonlyArray<Candle>,
  ctx: { zones: Zone[]; gaps: Gap[]; sweeps: Sweep[]; breaks: Array<{ side: Side; index: number }> },
): StructureEvent[] {
  if (candles.length === 0) return [];
  const sessions = [...new Set(candles.map((c) => sessionKey(c.t)))];
  const keep = new Set(sessions.slice(-EVENT_SESSIONS));
  const from = candles.find((c) => keep.has(sessionKey(c.t)))!.t;
  const out: StructureEvent[] = [];
  const add = (at: number, kind: StructureEventKind, side: Side) => {
    if (at >= from) out.push({ at, kind, side });
  };
  for (const z of ctx.zones) {
    const side: Side = z.kind === 'demand' ? 'bull' : 'bear';
    add(z.formedAt, 'zone_formed', side);
    for (const t of z.touchedAt) add(t, 'zone_retest', side);
    if (z.brokenAt !== null) add(z.brokenAt, 'zone_broken', side);
  }
  for (const b of ctx.breaks) add(candles[b.index].t, 'bos', b.side);
  for (const s of ctx.sweeps) add(s.at, 'sweep', s.bullish ? 'bull' : 'bear');
  for (const g of ctx.gaps) add(g.at, 'fvg', g.bullish ? 'bull' : 'bear');
  const order: Record<StructureEventKind, number> = { zone_formed: 0, fvg: 1, sweep: 2, bos: 3, zone_retest: 4, zone_broken: 5 };
  out.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind] || (a.side === b.side ? 0 : a.side === 'bull' ? -1 : 1));
  return out.slice(-MAX_EVENTS);
}

/** Everything the engine reads from one symbol's candles. */
export function analyseStructure(raw: ReadonlyArray<Candle>, now: number): StructureOutcome {
  const candles = closedCandles(raw, now);
  if (candles.length === 0) return { ok: false, reason: 'no_closed_candles' };
  if (candles.length < ATR_PERIOD + 1) return { ok: false, reason: 'too_few_candles' };
  const a = atr(candles);
  const today = sessionKey(candles[candles.length - 1].t);
  const sessionStart = candles.findIndex((c) => sessionKey(c.t) === today);
  const sessionStartT = candles[sessionStart].t;
  const recentT = candles[Math.max(0, candles.length - RECENT_BARS)].t;
  const allBreaks = breaks(candles);
  const ctx = {
    vwap: sessionVwap(candles),
    zones: zones(candles, a),
    gaps: fairValueGaps(candles),
    sweeps: sweeps(candles, a),
    brk: allBreaks.length ? allBreaks[allBreaks.length - 1] : null,
    sessionStart,
    sessionStartT,
    recentT,
  };
  return {
    ok: true,
    result: {
      rulesVersion: STRUCTURE_RULES_VERSION,
      lastClosedAt: candles[candles.length - 1].t,
      closedCandles: candles.length,
      atr: a,
      vwap: ctx.vwap,
      zones: ctx.zones,
      bull: sideEvidence(candles, 'bull', ctx),
      bear: sideEvidence(candles, 'bear', ctx),
      events: structureEvents(candles, { zones: ctx.zones, gaps: ctx.gaps, sweeps: ctx.sweeps, breaks: allBreaks }),
    },
  };
}
