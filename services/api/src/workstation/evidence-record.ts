/**
 * Milestone 4: the evidence record. Pure functions only: the structure scan
 * reads and writes rows, this decides what a side's record says and which
 * entries to append.
 *
 * A record follows ONE zone on ONE side of ONE symbol (recordKey). Its four
 * states describe price structure, never an action (ADR-002, owner decision
 * O-A "evidence only"):
 *
 *   engine state (per side)          record
 *   -------------------------------  ---------------------------------------
 *   no active zone, BOS this side    Watching (shown, not recorded: no zone)
 *   fresh-untested                   Waiting for retest
 *   retest-in-progress               Retest in progress
 *   retested (price away)            Watching, "retest held, zone no longer fresh"
 *   zone-broken (this session)       Invalidated (terminal)
 *   opposing BOS this session        no record; an open record is invalidated
 *   no zone and no BOS               no record
 *
 * Invalidated is terminal: a record never reopens, and a new zone starts a
 * new record. An entry is appended only when the state or a check RESULT
 * changes. No text here carries a price, an entry, a stop, a target, a size
 * or an instruction; the wording rules are enforced by tests.
 */
import type { CheckOutcome } from './context-signals';
import type { Side, SideEvidence, Zone } from './structure-engine';

export const RECORD_STATES = ['watching', 'waiting_retest', 'retest_in_progress', 'invalidated'] as const;
export type RecordState = (typeof RECORD_STATES)[number];

export const RECORD_STATE_LABEL: Record<RecordState, string> = {
  watching: 'Watching',
  waiting_retest: 'Waiting for retest',
  retest_in_progress: 'Retest in progress',
  invalidated: 'Invalidated',
};

export type ReasonCode =
  | 'structure_break'
  | 'zone_formed'
  | 'zone_touched'
  | 'retest_held'
  | 'zone_broken'
  | 'opposing_bos'
  | 'superseded'
  | 'zone_out_of_window'
  | 'checks_changed';

export const REASON_LABEL: Record<ReasonCode, string> = {
  structure_break: 'Break of structure on this side',
  zone_formed: 'Zone formed',
  zone_touched: 'Price returned to the zone',
  retest_held: 'Retest held, zone no longer fresh',
  zone_broken: 'Zone broken',
  opposing_bos: 'Structure broke the other way',
  superseded: 'A newer zone formed on this side',
  zone_out_of_window: 'Zone left the five-day window',
  checks_changed: 'A check changed',
};

export type CheckResult = 'pass' | 'fail' | 'not_assessed';
export const CHECK_KEYS = [
  'board_rank',
  'vwap_side',
  'latest_bos',
  'zone_unbroken',
  'impulse_gap',
  'recent_sweep',
  'zone_fresh',
  'sector_agrees',
  'timeframes_agree',
  'volume_participation',
] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];

/** Each check's label, as `recordChecks` writes it (pinned equal by a spec). */
export const CHECK_LABEL: Record<CheckKey, string> = {
  board_rank: 'Board rank',
  vwap_side: 'VWAP side',
  latest_bos: 'Latest break of structure',
  zone_unbroken: 'Unbroken zone on a closed candle',
  impulse_gap: 'Gap left by the move',
  recent_sweep: 'Sweep in the last hour',
  zone_fresh: 'Zone fresh',
  sector_agrees: 'Sector agrees',
  timeframes_agree: 'Higher timeframes agree',
  volume_participation: 'Volume participation',
};

/**
 * The checks the zone paper agent gates an entry on (`BOOK_CHECKS` in
 * paper-execution/zone-book.ts, pinned equal by a spec). The pipeline's risk
 * stage counts setups that pass all of them; the workstation never imports
 * paper execution, so the list is kept here as well.
 */
// `board_rank` left this list on 2026-12-22, when the zone agent was widened to
// every F&O stock; it is still assessed and shown on every record.
export const GATING_CHECK_KEYS: readonly CheckKey[] = ['latest_bos', 'zone_unbroken', 'zone_fresh'];

export interface RecordCheck {
  key: CheckKey;
  label: string;
  result: CheckResult;
  detail: string;
}

export interface Assessment {
  state: RecordState;
  reasonCode: ReasonCode;
  summary: string;
  checks: RecordCheck[];
  moveOn: string[];
  invalidate: string[];
}

export interface SideContext {
  side: Side;
  evidence: SideEvidence;
  /** The other side's evidence; its `bos` is an opposing break this session. */
  opposing: SideEvidence;
  /** Rank on this side's strength board; null = not on it; undefined = board unavailable. */
  boardRank: number | null | undefined;
  boardSize: number;
  /**
   * Context votes for this side (sector breadth, higher timeframes, relative
   * volume). Absent: the check is recorded as not assessed, as before.
   */
  context?: SideContextVotes;
}

export interface SideContextVotes {
  sector?: CheckOutcome;
  timeframes?: CheckOutcome;
  volume?: CheckOutcome;
}

export type SideView =
  | { kind: 'zone'; zoneFormedAt: number; assessment: Assessment }
  | { kind: 'derived'; assessment: Assessment }
  | { kind: 'none'; reason: 'opposing_bos' | 'no_structure' };

/** IST hh:mm of an instant. */
export function istClock(t: number): string {
  return new Date(t + 330 * 60_000).toISOString().slice(11, 16);
}

function words(side: Side) {
  const bull = side === 'bull';
  return {
    zone: bull ? 'demand zone' : 'supply zone',
    Zone: bull ? 'Demand zone' : 'Supply zone',
    dir: bull ? 'bullish' : 'bearish',
    other: bull ? 'bearish' : 'bullish',
    board: bull ? 'Bullish Strength' : 'Bearish Strength',
    vwapSide: bull ? 'above' : 'below',
    vwapOther: bull ? 'below' : 'above',
  };
}

/** The ten checks, in panel order. Details carry no prices. */
export function recordChecks(ctx: SideContext): RecordCheck[] {
  const ev = ctx.evidence;
  const w = words(ctx.side);
  const check = (key: CheckKey, label: string, result: CheckResult, detail: string): RecordCheck => ({ key, label, result, detail });
  const hasZone = ev.ob !== 'none';
  const inRetest = ev.state.key === 'retest-in-progress';
  return [
    ctx.boardRank === undefined
      ? check('board_rank', 'Board rank', 'not_assessed', 'The strength board was not available at this scan')
      : ctx.boardRank === null
        ? check('board_rank', 'Board rank', 'fail', `Not on the ${w.board} board (top ${ctx.boardSize})`)
        : check('board_rank', 'Board rank', 'pass', `Rank ${ctx.boardRank} of ${ctx.boardSize} on the ${w.board} board`),
    ev.vwap === null
      ? check('vwap_side', 'VWAP side', 'not_assessed', 'No volume reported this session, so no VWAP')
      : check('vwap_side', 'VWAP side', ev.vwap ? 'pass' : 'fail', `Last close is ${ev.vwap ? w.vwapSide : w.vwapOther} session VWAP`),
    ev.bos
      ? check('latest_bos', 'Latest break of structure', 'pass', `The latest break of structure this session is ${w.dir}`)
      : check(
          'latest_bos',
          'Latest break of structure',
          'fail',
          ctx.opposing.bos ? `The latest break of structure this session is ${w.other}` : 'No break of structure this session',
        ),
    hasZone
      ? check('zone_unbroken', 'Unbroken zone on a closed candle', 'pass', `${w.Zone} on a closed 5-minute candle, not broken`)
      : check('zone_unbroken', 'Unbroken zone on a closed candle', 'fail', `No unbroken ${w.zone} in the window`),
    ev.fvg === 'open'
      ? check('impulse_gap', 'Gap left by the move', 'pass', 'A gap was left in the last hour and is still open')
      : ev.fvg === 'filled'
        ? check('impulse_gap', 'Gap left by the move', 'pass', 'A gap was left in the last hour and has since filled')
        : check('impulse_gap', 'Gap left by the move', 'fail', `No ${w.dir} gap in the last hour`),
    ev.sweep
      ? check('recent_sweep', 'Sweep in the last hour', 'pass', `Swept ${ctx.side === 'bull' ? 'a support' : 'a resistance'} pool and closed back`)
      : check('recent_sweep', 'Sweep in the last hour', 'fail', 'No sweep in the last hour'),
    !hasZone
      ? check('zone_fresh', 'Zone fresh', 'not_assessed', 'No zone to assess')
      : ev.retest === 0
        ? check('zone_fresh', 'Zone fresh', 'pass', 'Untested: no return since it formed')
        : ev.retest === 1 && inRetest
          ? check('zone_fresh', 'Zone fresh', 'pass', 'First retest is happening now')
          : check('zone_fresh', 'Zone fresh', 'fail', ev.retest === 1 ? 'Retested once, no longer fresh' : 'Retested two or more times, no longer fresh'),
    ctx.context?.sector
      ? check('sector_agrees', 'Sector agrees', ctx.context.sector.result, ctx.context.sector.detail)
      : check('sector_agrees', 'Sector agrees', 'not_assessed', 'No sector on record for this stock yet'),
    ctx.context?.timeframes
      ? check('timeframes_agree', 'Higher timeframes agree', ctx.context.timeframes.result, ctx.context.timeframes.detail)
      : check('timeframes_agree', 'Higher timeframes agree', 'not_assessed', 'Higher timeframes are not assessed yet'),
    ctx.context?.volume
      ? check('volume_participation', 'Volume participation', ctx.context.volume.result, ctx.context.volume.detail)
      : check('volume_participation', 'Volume participation', 'not_assessed', 'Relative volume is not assessed yet'),
  ];
}

function invalidators(side: Side, withZone: boolean): string[] {
  const w = words(side);
  return [
    ...(withZone ? [`A closed 5-minute candle beyond the ${w.zone}'s far edge`] : []),
    `A ${w.other} break of structure this session`,
  ];
}

/** Map one side of a scan to what its record should say. */
export function assessSide(ctx: SideContext): SideView {
  if (ctx.opposing.bos) return { kind: 'none', reason: 'opposing_bos' };
  const ev = ctx.evidence;
  const w = words(ctx.side);
  const checks = recordChecks(ctx);
  const formedAt = typeof ev.zoneFormedAt === 'number' && Number.isFinite(ev.zoneFormedAt) ? ev.zoneFormedAt : null;
  const at = formedAt === null ? '' : ` at the ${istClock(formedAt)} IST candle`;
  const zone = (a: Omit<Assessment, 'checks'>): SideView =>
    formedAt === null ? { kind: 'none', reason: 'no_structure' } : { kind: 'zone', zoneFormedAt: formedAt, assessment: { ...a, checks } };

  switch (ev.state.key) {
    case 'fresh-untested':
      return zone({
        state: 'waiting_retest',
        reasonCode: 'zone_formed',
        summary: `A ${w.zone} formed${at} and price has not returned to it yet.`,
        moveOn: [`Price returns into the ${w.zone} on a closed 5-minute candle`],
        invalidate: invalidators(ctx.side, true),
      });
    case 'retest-in-progress':
      return zone({
        state: 'retest_in_progress',
        reasonCode: 'zone_touched',
        summary:
          ev.retest === 1
            ? `Price is back in the ${w.zone}${at} for the first time since it formed.`
            : `Price is back in the ${w.zone}${at} again.`,
        moveOn: [`A closed candle leaves the ${w.zone} on the ${w.dir} side with the zone intact`],
        invalidate: invalidators(ctx.side, true),
      });
    case 'retested':
      return zone({
        state: 'watching',
        reasonCode: 'retest_held',
        summary: `The ${w.zone}${at} was retested and price moved away; the zone held but is no longer fresh.`,
        moveOn: [`A new ${w.zone} forms on a closed 5-minute candle`],
        invalidate: invalidators(ctx.side, true),
      });
    case 'zone-broken':
      return zone({
        state: 'invalidated',
        reasonCode: 'zone_broken',
        summary: `A closed candle went beyond the far edge of the ${w.zone}${at} this session.`,
        moveOn: [],
        invalidate: [],
      });
    case 'no-zone':
    default:
      if (!ev.bos) return { kind: 'none', reason: 'no_structure' };
      return {
        kind: 'derived',
        assessment: {
          state: 'watching',
          reasonCode: 'structure_break',
          summary: `The latest break of structure this session is ${w.dir}, and no unbroken ${w.zone} is in the window yet.`,
          checks,
          moveOn: [`A ${w.zone} forms on a closed 5-minute candle`],
          invalidate: invalidators(ctx.side, false),
        },
      };
  }
}

// ------------------------------------------------------------------ records

export function recordKey(symbol: string, side: Side, zoneFormedAt: number, ruleVersion: string): string {
  return `${symbol}|${side}|${zoneFormedAt}|${ruleVersion}`;
}

export function parseRecordKey(key: string): { symbol: string; side: Side; zoneFormedAt: number; ruleVersion: string } | null {
  const [symbol, side, t, ruleVersion] = key.split('|');
  const zoneFormedAt = Number(t);
  if (!symbol || (side !== 'bull' && side !== 'bear') || !Number.isFinite(zoneFormedAt) || !ruleVersion) return null;
  return { symbol, side, zoneFormedAt, ruleVersion };
}

/** The newest stored entry of a record, as the planner needs it. */
export interface RecordHead {
  recordKey: string;
  seq: number;
  state: RecordState;
  checks: RecordCheck[];
  zoneId: string | null;
}

export interface PlannedEntry {
  recordKey: string;
  seq: number;
  side: Side;
  /** Set on a record's first entry so the writer can resolve StructureZone.id. */
  zoneFormedAt: number | null;
  zoneId: string | null;
  state: RecordState;
  prevState: RecordState | null;
  reasonCode: ReasonCode;
  summary: string;
  checks: RecordCheck[];
  moveOn: string[];
  invalidate: string[];
}

function sameResults(a: RecordCheck[], b: RecordCheck[]): boolean {
  if (a.length !== b.length) return false;
  const byKey = new Map(a.map((c) => [c.key, c.result]));
  return b.every((c) => byKey.get(c.key) === c.result);
}

const CLOSING_SUMMARY: Record<'zone_broken' | 'opposing_bos' | 'superseded' | 'zone_out_of_window', (zone: string) => string> = {
  zone_broken: (zone) => `A closed candle went beyond the far edge of the ${zone}.`,
  opposing_bos: () => 'The latest break of structure this session went the other way.',
  superseded: (zone) => `A newer ${zone} formed on this side.`,
  zone_out_of_window: (zone) => `The ${zone} is no longer in the five-day candle window.`,
};

/**
 * Which entries to append for one side of one scan. `open` is the side's open
 * record (newest entry not invalidated), `target` the newest entry of the
 * record the view points at (any state), and `zones` this scan's zones, used
 * to say why an open record closes.
 */
export function planSide(args: {
  symbol: string;
  side: Side;
  ruleVersion: string;
  view: SideView;
  open: RecordHead | null;
  target: RecordHead | null;
  zones: ReadonlyArray<Zone>;
}): PlannedEntry[] {
  const { symbol, side, ruleVersion, view, open } = args;
  const w = words(side);
  const out: PlannedEntry[] = [];
  const targetKey = view.kind === 'zone' ? recordKey(symbol, side, view.zoneFormedAt, ruleVersion) : null;

  if (open && open.recordKey !== targetKey) {
    let reason: keyof typeof CLOSING_SUMMARY;
    if (view.kind === 'none' && view.reason === 'opposing_bos') reason = 'opposing_bos';
    else {
      const parsed = parseRecordKey(open.recordKey);
      const kind = side === 'bull' ? 'demand' : 'supply';
      const z = parsed ? args.zones.find((x) => x.kind === kind && x.formedAt === parsed.zoneFormedAt) : undefined;
      reason = !z ? 'zone_out_of_window' : z.status === 'broken' ? 'zone_broken' : 'superseded';
    }
    const checks = open.checks.map((c) =>
      reason === 'zone_broken' && c.key === 'zone_unbroken'
        ? { ...c, result: 'fail' as const, detail: `The ${w.zone} was broken` }
        : reason === 'opposing_bos' && c.key === 'latest_bos'
          ? { ...c, result: 'fail' as const, detail: `The latest break of structure this session is ${w.other}` }
          : c,
    );
    out.push({
      recordKey: open.recordKey,
      seq: open.seq + 1,
      side,
      zoneFormedAt: null,
      zoneId: open.zoneId,
      state: 'invalidated',
      prevState: open.state,
      reasonCode: reason,
      summary: CLOSING_SUMMARY[reason](w.zone),
      checks,
      moveOn: [],
      invalidate: [],
    });
  }

  if (view.kind !== 'zone' || targetKey === null) return out;
  const a = view.assessment;
  const head = args.target;
  if (head && head.state === 'invalidated') return out; // terminal: never reopened
  if (!head) {
    out.push({ recordKey: targetKey, seq: 1, side, zoneFormedAt: view.zoneFormedAt, zoneId: null, state: a.state, prevState: null, reasonCode: a.reasonCode, summary: a.summary, checks: a.checks, moveOn: a.moveOn, invalidate: a.invalidate });
    return out;
  }
  const stateChanged = head.state !== a.state;
  if (!stateChanged && sameResults(head.checks, a.checks)) return out;
  out.push({
    recordKey: targetKey,
    seq: head.seq + 1,
    side,
    zoneFormedAt: null,
    zoneId: head.zoneId,
    state: a.state,
    prevState: head.state,
    reasonCode: stateChanged ? a.reasonCode : 'checks_changed',
    summary: a.summary,
    checks: a.checks,
    moveOn: a.moveOn,
    invalidate: a.invalidate,
  });
  return out;
}

/** Newest entry per record key, from rows ordered newest first. */
export function headsByKey<T extends { recordKey: string }>(rowsNewestFirst: ReadonlyArray<T>): Map<string, T> {
  const heads = new Map<string, T>();
  for (const r of rowsNewestFirst) if (!heads.has(r.recordKey)) heads.set(r.recordKey, r);
  return heads;
}

// ------------------------------------------------------------------ wording

/**
 * Words and shapes no customer-facing record text, API field or panel text
 * may contain (ADR-002, M4 spec). Used by the tests; the record text above is
 * built from fixed templates that never interpolate a price.
 */
export const BANNED_WORDING: ReadonlyArray<RegExp> = [
  /\bentr(?:y|ies)\b/i,
  /\bstop(?:s|-loss|\s+loss)?\b/i,
  /\btargets?\b/i,
  /\bR\s*:\s*R\b/,
  /\brewards?\b/i,
  /\brisk per share\b/i,
  /\bquantit(?:y|ies)\b/i,
  /\bqty\b/i,
  /\blot size\b/i,
  /\bbuy(?:s|ing)?\b/i,
  /\bsell(?:s|ing)?\b/i,
  /\bgo (?:long|short)\b/i,
  /\borders?\b/i,
  /\bexecut(?:e|es|ed|ion)\b/i,
  /\bready\b/i,
  /\bqualified\b/i,
  /\bopportunit(?:y|ies)\b/i,
  /\bsignals?\b/i,
  /\bconfidence\b/i,
  /₹/,
  /\d[\d,]*\.\d{2}/,
];

/** The banned patterns a text matches (empty when it is clean). */
export function bannedWording(text: string): string[] {
  return BANNED_WORDING.filter((re) => re.test(text)).map((re) => re.source);
}
