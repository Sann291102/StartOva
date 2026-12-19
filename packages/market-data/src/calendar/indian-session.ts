/**
 * Canonical Indian Market Session Clock (`Asia/Kolkata`) & Lifecycle State Machine.
 *
 * Pure, deterministic, zero-I/O state machine consumed by `services/api`,
 * `services/sentinel`, `services/market-data`, and `apps/admin` so every
 * backend worker and observability surface derives the exact same Indian
 * exchange state without duplicating clock math or relying on naive weekday
 * checks.
 *
 * Explicit lifecycle states:
 *   - `PREPARING`             — 08:30–08:59 IST pre-market infrastructure warm-up
 *   - `PRE_OPEN`              — 09:00–09:14 IST exchange pre-open (sub-phases below)
 *   - `OPENING`               — 09:15–09:29 IST initial open volatility & verification
 *   - `ACTIVE_MARKET`         — 09:30–15:30 IST regular continuous trading
 *   - `POST_MARKET`           — 15:31+ IST post-close EOD reconciliation & learning window
 *   - `DORMANT_MARKET_CLOSED` — outside trading hours / weekend / post-EOD completion
 *   - `MARKET_HOLIDAY`        — exchange holiday from published NSE calendar
 *   - `DATA_DEGRADED`         — Dhan feed / entitlement / freshness fault in session
 *   - `AUTHENTICATION_FAILED` — Dhan credentials invalid or expired in session
 */

import { isHoliday, isTradingDay, isWeekend, istDateKey, nextTradingDay } from './nse-calendar';

export const INDIAN_SESSION_STATES = [
  'PREPARING',
  'PRE_OPEN',
  'OPENING',
  'ACTIVE_MARKET',
  'POST_MARKET',
  'DORMANT_MARKET_CLOSED',
  'MARKET_HOLIDAY',
  'DATA_DEGRADED',
  'AUTHENTICATION_FAILED',
] as const;

export type IndianSessionState = (typeof INDIAN_SESSION_STATES)[number];

export const PRE_OPEN_SUB_PHASES = [
  'ORDER_ENTRY',
  'ORDER_MODIFICATION',
  'MATCHING',
  'BUFFER_OPENING_MAP',
] as const;

export type PreOpenSubPhase = (typeof PRE_OPEN_SUB_PHASES)[number];

export interface SpecialSessionSpec {
  /** IST calendar day `'YYYY-MM-DD'`. */
  dateKey: string;
  label: string;
  /** Minute-of-day IST when warm-up begins (defaults to openMinute - 30). */
  warmupMinute?: number;
  /** Minute-of-day IST when special session opens. */
  openMinute: number;
  /** Minute-of-day IST when special session closes. */
  closeMinute: number;
}

/**
 * Exchange-announced special sessions (e.g. Muhurat trading) checked in here.
 * Override/extend at runtime via `NSE_SPECIAL_SESSIONS_JSON` (JSON array of
 * `SpecialSessionSpec`) so emergency/annual circulars require no code change.
 */
export const SPECIAL_SESSIONS_2026: readonly SpecialSessionSpec[] = [
  // Example shape when exchange circular designates an evening Muhurat session:
  // { dateKey: '2026-11-08', label: 'Muhurat Trading 2026', warmupMinute: 1050, openMinute: 1095, closeMinute: 1155 },
];

export const PREPARE_START_MIN = 8 * 60 + 30; // 08:30 IST
export const PRE_OPEN_START_MIN = 9 * 60; // 09:00 IST
export const PRE_OPEN_MODIFY_MIN = 9 * 60 + 5; // 09:05 IST
export const PRE_OPEN_MATCH_MIN = 9 * 60 + 10; // 09:10 IST
export const PRE_OPEN_BUFFER_MIN = 9 * 60 + 12; // 09:12 IST
export const REGULAR_OPEN_MIN = 9 * 60 + 15; // 09:15 IST
export const OPENING_END_MIN = 9 * 60 + 30; // 09:30 IST
export const SQUARE_OFF_START_MIN = 15 * 60 + 15; // 15:15 IST
export const REGULAR_CLOSE_MIN = 15 * 60 + 30; // 15:30 IST
export const POST_MARKET_CUTOFF_MIN = 16 * 60 + 30; // 16:30 IST safety bound if EOD not stamped

const IST_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export interface IstClockParts {
  dateKey: string;
  hour: number;
  minute: number;
  second: number;
  minuteOfDay: number;
  isoIstLabel: string;
}

/** Break any UTC instant down into exact `Asia/Kolkata` calendar + clock parts. */
export function istClockParts(at: Date = new Date()): IstClockParts {
  const parts = IST_TIME_FORMAT.formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const year = get('year');
  const month = String(get('month')).padStart(2, '0');
  const day = String(get('day')).padStart(2, '0');
  const hour = get('hour') % 24;
  const minute = get('minute');
  const second = get('second');
  const dateKey = `${year}-${month}-${day}`;
  return {
    dateKey,
    hour,
    minute,
    second,
    minuteOfDay: hour * 60 + minute,
    isoIstLabel: `${dateKey} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} IST`,
  };
}

export function loadSpecialSessions(env: NodeJS.ProcessEnv = process.env): SpecialSessionSpec[] {
  const raw = env.NSE_SPECIAL_SESSIONS_JSON;
  if (!raw || !raw.trim()) return [...SPECIAL_SESSIONS_2026];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...SPECIAL_SESSIONS_2026];
    const extra = parsed.filter(
      (x): x is SpecialSessionSpec =>
        Boolean(x) &&
        typeof x.dateKey === 'string' &&
        typeof x.label === 'string' &&
        typeof x.openMinute === 'number' &&
        typeof x.closeMinute === 'number',
    );
    return [...SPECIAL_SESSIONS_2026, ...extra];
  } catch {
    return [...SPECIAL_SESSIONS_2026];
  }
}

export function specialSessionFor(
  at: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): SpecialSessionSpec | null {
  const key = istDateKey(at);
  return loadSpecialSessions(env).find((s) => s.dateKey === key) ?? null;
}

export function preOpenSubPhaseAt(minuteOfDay: number): PreOpenSubPhase | null {
  if (minuteOfDay < PRE_OPEN_START_MIN || minuteOfDay >= REGULAR_OPEN_MIN) return null;
  if (minuteOfDay < PRE_OPEN_MODIFY_MIN) return 'ORDER_ENTRY';
  if (minuteOfDay < PRE_OPEN_MATCH_MIN) return 'ORDER_MODIFICATION';
  if (minuteOfDay < PRE_OPEN_BUFFER_MIN) return 'MATCHING';
  return 'BUFFER_OPENING_MAP';
}

export interface IndianSessionHealthInput {
  authHealthy?: boolean | null;
  authReason?: string | null;
  dataDegraded?: boolean | null;
  dataReason?: string | null;
  /** Set true once the day's EOD reconciliation/brief has finished after 15:30 IST. */
  eodCompleted?: boolean;
  env?: NodeJS.ProcessEnv;
}

export interface IndianSessionSnapshot {
  timezone: 'Asia/Kolkata';
  dateKey: string;
  istTime: string;
  minuteOfDay: number;
  state: IndianSessionState;
  scheduleState: IndianSessionState;
  preOpenSubPhase: PreOpenSubPhase | null;
  isTradingDay: boolean;
  isHoliday: boolean;
  isWeekend: boolean;
  specialSession: SpecialSessionSpec | null;
  isSquareOffWindow: boolean;
  isContinuousScanAllowed: boolean;
  isDormant: boolean;
  reason: string;
  nextPhase: IndianSessionState;
  nextTransitionIst: string;
}

function formatMinuteIst(dateKey: string, minute: number): string {
  const hh = String(Math.floor(minute / 60)).padStart(2, '0');
  const mm = String(minute % 60).padStart(2, '0');
  return `${dateKey} ${hh}:${mm} IST`;
}

/**
 * Derive the deterministic Indian exchange lifecycle state for any UTC instant.
 * All scheduling rules operate exclusively on `Asia/Kolkata`.
 */
export function indianMarketState(
  at: Date = new Date(),
  health: IndianSessionHealthInput = {},
): IndianSessionSnapshot {
  const clock = istClockParts(at);
  const special = specialSessionFor(at, health.env);
  const weekend = isWeekend(at);
  const holiday = !special && isHoliday(clock.dateKey);
  const tradingDay = special !== null || isTradingDay(at);

  let scheduleState: IndianSessionState;
  let preOpenSubPhase: PreOpenSubPhase | null = null;
  let nextPhase: IndianSessionState = 'PREPARING';
  let nextTransitionIst = formatMinuteIst(istDateKey(nextTradingDay(at)), PREPARE_START_MIN);
  let reason = 'DORMANT — INDIAN MARKETS CLOSED';

  if (holiday) {
    scheduleState = 'MARKET_HOLIDAY';
    reason = `MARKET_HOLIDAY — NSE/BSE closed on ${clock.dateKey}`;
    nextPhase = 'PREPARING';
    nextTransitionIst = formatMinuteIst(istDateKey(nextTradingDay(at)), PREPARE_START_MIN);
  } else if (!tradingDay || (weekend && !special)) {
    scheduleState = 'DORMANT_MARKET_CLOSED';
    reason = 'DORMANT — INDIAN MARKETS CLOSED (weekend)';
    nextPhase = 'PREPARING';
    nextTransitionIst = formatMinuteIst(istDateKey(nextTradingDay(at)), PREPARE_START_MIN);
  } else if (special) {
    const warmup = special.warmupMinute ?? Math.max(0, special.openMinute - 30);
    if (clock.minuteOfDay < warmup) {
      scheduleState = 'DORMANT_MARKET_CLOSED';
      reason = `DORMANT — awaiting ${special.label} warm-up`;
      nextPhase = 'PREPARING';
      nextTransitionIst = formatMinuteIst(clock.dateKey, warmup);
    } else if (clock.minuteOfDay < special.openMinute) {
      scheduleState = 'PREPARING';
      reason = `PREPARING — ${special.label} infrastructure warm-up`;
      nextPhase = 'OPENING';
      nextTransitionIst = formatMinuteIst(clock.dateKey, special.openMinute);
    } else if (clock.minuteOfDay <= special.closeMinute) {
      scheduleState = 'ACTIVE_MARKET';
      reason = `ACTIVE_MARKET — ${special.label}`;
      nextPhase = 'POST_MARKET';
      nextTransitionIst = formatMinuteIst(clock.dateKey, special.closeMinute + 1);
    } else if (!health.eodCompleted && clock.minuteOfDay <= special.closeMinute + 60) {
      scheduleState = 'POST_MARKET';
      reason = `POST_MARKET — ${special.label} EOD reconciliation`;
      nextPhase = 'DORMANT_MARKET_CLOSED';
      nextTransitionIst = formatMinuteIst(istDateKey(nextTradingDay(at)), PREPARE_START_MIN);
    } else {
      scheduleState = 'DORMANT_MARKET_CLOSED';
      reason = `DORMANT — INDIAN MARKETS CLOSED (${special.label} ended)`;
      nextPhase = 'PREPARING';
      nextTransitionIst = formatMinuteIst(istDateKey(nextTradingDay(at)), PREPARE_START_MIN);
    }
  } else {
    const m = clock.minuteOfDay;
    if (m < PREPARE_START_MIN) {
      scheduleState = 'DORMANT_MARKET_CLOSED';
      reason = 'DORMANT — INDIAN MARKETS CLOSED (pre-08:30 IST)';
      nextPhase = 'PREPARING';
      nextTransitionIst = formatMinuteIst(clock.dateKey, PREPARE_START_MIN);
    } else if (m < PRE_OPEN_START_MIN) {
      scheduleState = 'PREPARING';
      reason = 'PREPARING — pre-market warm-up (08:30–09:00 IST)';
      nextPhase = 'PRE_OPEN';
      nextTransitionIst = formatMinuteIst(clock.dateKey, PRE_OPEN_START_MIN);
    } else if (m < REGULAR_OPEN_MIN) {
      scheduleState = 'PRE_OPEN';
      preOpenSubPhase = preOpenSubPhaseAt(m);
      const nextPre =
        preOpenSubPhase === 'ORDER_ENTRY'
          ? PRE_OPEN_MODIFY_MIN
          : preOpenSubPhase === 'ORDER_MODIFICATION'
            ? PRE_OPEN_MATCH_MIN
            : preOpenSubPhase === 'MATCHING'
              ? PRE_OPEN_BUFFER_MIN
              : REGULAR_OPEN_MIN;
      nextPhase = preOpenSubPhase === 'BUFFER_OPENING_MAP' ? 'OPENING' : 'PRE_OPEN';
      nextTransitionIst = formatMinuteIst(clock.dateKey, nextPre);
      reason = `PRE_OPEN (${preOpenSubPhase}) — indicative discovery 09:00–09:15 IST`;
    } else if (m < OPENING_END_MIN) {
      scheduleState = 'OPENING';
      reason = 'OPENING — regular NSE/BSE opening range (09:15–09:30 IST)';
      nextPhase = 'ACTIVE_MARKET';
      nextTransitionIst = formatMinuteIst(clock.dateKey, OPENING_END_MIN);
    } else if (m <= REGULAR_CLOSE_MIN) {
      scheduleState = 'ACTIVE_MARKET';
      reason =
        m >= SQUARE_OFF_START_MIN
          ? 'ACTIVE_MARKET — intraday square-off window (15:15–15:30 IST)'
          : 'ACTIVE_MARKET — regular NSE/BSE session (09:15–15:30 IST)';
      nextPhase = 'POST_MARKET';
      nextTransitionIst = formatMinuteIst(clock.dateKey, REGULAR_CLOSE_MIN + 1);
    } else if (!health.eodCompleted && m <= POST_MARKET_CUTOFF_MIN) {
      scheduleState = 'POST_MARKET';
      reason = 'POST_MARKET — running once-daily EOD reconciliation and learning jobs';
      nextPhase = 'DORMANT_MARKET_CLOSED';
      nextTransitionIst = formatMinuteIst(istDateKey(nextTradingDay(at)), PREPARE_START_MIN);
    } else {
      scheduleState = 'DORMANT_MARKET_CLOSED';
      reason = health.eodCompleted
        ? 'DORMANT — INDIAN MARKETS CLOSED (EOD complete)'
        : 'DORMANT — INDIAN MARKETS CLOSED';
      nextPhase = 'PREPARING';
      nextTransitionIst = formatMinuteIst(istDateKey(nextTradingDay(at)), PREPARE_START_MIN);
    }
  }

  let state: IndianSessionState = scheduleState;
  const sessionRelevant =
    scheduleState === 'PREPARING' ||
    scheduleState === 'PRE_OPEN' ||
    scheduleState === 'OPENING' ||
    scheduleState === 'ACTIVE_MARKET';

  if (sessionRelevant && health.authHealthy === false) {
    state = 'AUTHENTICATION_FAILED';
    reason = health.authReason || 'AUTHENTICATION_FAILED — Dhan credentials expired or invalid';
  } else if (sessionRelevant && health.dataDegraded === true) {
    state = 'DATA_DEGRADED';
    reason = health.dataReason || 'DATA_DEGRADED — Dhan market feed or entitlement unavailable';
  }

  const isSquareOffWindow =
    !special && tradingDay && clock.minuteOfDay >= SQUARE_OFF_START_MIN && clock.minuteOfDay <= REGULAR_CLOSE_MIN;

  const isContinuousScanAllowed =
    (state === 'OPENING' || state === 'ACTIVE_MARKET') && !health.dataDegraded && health.authHealthy !== false;

  const isDormant = state === 'DORMANT_MARKET_CLOSED' || state === 'MARKET_HOLIDAY';

  return {
    timezone: 'Asia/Kolkata',
    dateKey: clock.dateKey,
    istTime: clock.isoIstLabel,
    minuteOfDay: clock.minuteOfDay,
    state,
    scheduleState,
    preOpenSubPhase,
    isTradingDay: tradingDay,
    isHoliday: holiday,
    isWeekend: weekend,
    specialSession: special,
    isSquareOffWindow,
    isContinuousScanAllowed,
    isDormant,
    reason,
    nextPhase,
    nextTransitionIst,
  };
}
