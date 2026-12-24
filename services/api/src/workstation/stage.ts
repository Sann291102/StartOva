/**
 * The Intelligence market stage: every ranked F&O stock's session as a path of
 * percent moves and a volume shape. Pure: the scan stores the bars, the
 * service reads them, this decides what a stock may say.
 *
 * Every figure traces to a stored closed candle or to the live-feed snapshot.
 * A stock without candles for this session says why; a missing candle is a
 * gap in the path. No zone edge, VWAP, entry, stop or target is part of the
 * output (ADR-002), and the volume shape carries no prices.
 */
import { boardRanks, readChecks, readContext } from './evidence-record.service';
import { CHECK_KEYS, RECORD_STATE_LABEL, assessSide, type RecordCheck, type RecordState } from './evidence-record';
import { BOARD_SIZE, pctChange, round, type ExclusionReason, type MarketIntelOk, type UniverseRead } from './market-intel';
import { CANDLE_MS, closedCandles, sessionKey, type Candle, type Side, type SideEvidence } from './structure-engine';
import { STRUCTURE_STALE_MS, rowContext, rowStructure, type SnapshotRow } from './structure-view';

export const STAGE_RULES_VERSION = 'stage-v1';
/** 09:15 to 15:30 IST in 5-minute candles. */
export const STAGE_SLOTS = 75;
export const STAGE_PROFILE_BINS = 14;
/** Symbols one candle request may name: the stage shows six large cards. */
export const STAGE_CANDLE_SYMBOLS = 12;

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const OPEN_MS = (9 * 60 + 15) * 60_000;

/** [slot, open, high, low, close, volume] */
export type StageBar = [number, number, number, number, number, number];

export interface SessionBars {
  session: string;
  lastClosedAt: number;
  bars: StageBar[];
}

/** Slot of a candle's open time, or null outside the regular session or off the 5-minute grid. */
export function stageSlot(t: number): number | null {
  const since = ((t + IST_OFFSET_MS) % DAY_MS) - OPEN_MS;
  const slot = since / CANDLE_MS;
  return Number.isInteger(slot) && slot >= 0 && slot < STAGE_SLOTS ? slot : null;
}

/** The newest regular session's closed candles; null when there is none. */
export function sessionBars(raw: readonly Candle[], now: number): SessionBars | null {
  const inHours = closedCandles(raw, now).filter((c) => stageSlot(c.t) !== null && c.l > 0);
  if (inHours.length === 0) return null;
  const day = (t: number) => new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
  const last = inHours[inHours.length - 1].t;
  const session = day(last);
  return {
    session,
    lastClosedAt: last,
    bars: inHours.filter((c) => day(c.t) === session).map((c) => [stageSlot(c.t)!, c.o, c.h, c.l, c.c, c.v]),
  };
}

/** Stored JSON back into bars. One malformed or out-of-order bar rejects the row: a partial path would look like a real gap. */
export function readBars(v: unknown): StageBar[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > STAGE_SLOTS) return null;
  let prev = -1;
  for (const b of v) {
    if (!Array.isArray(b) || b.length !== 6 || !b.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
    if (!Number.isInteger(b[0]) || b[0] <= prev || b[0] >= STAGE_SLOTS || b[3] <= 0) return null;
    prev = b[0];
  }
  return v as StageBar[];
}

/** Percent from the previous close by slot, two decimals; null where a candle is missing. */
export function pathOf(bars: readonly StageBar[], previousClose: number): (number | null)[] {
  const out: (number | null)[] = new Array(bars[bars.length - 1][0] + 1).fill(null);
  for (const b of bars) out[b[0]] = round(pctChange(b[4], previousClose)!);
  return out;
}

export interface StageProfile {
  /** Lowest price band first, in thousandths of the busiest band: volume of candles that closed at or above their open, and below it. */
  rising: number[];
  falling: number[];
}

/**
 * Volume by price band. A candle's volume is spread evenly over the bands its
 * range covers, because the feed gives no finer split. "Rising" and "falling"
 * describe the candle; they are not buying and selling.
 */
export function profileOf(bars: readonly StageBar[]): StageProfile | null {
  const traded = bars.filter((b) => b[5] > 0);
  if (traded.length === 0) return null;
  const lo = Math.min(...traded.map((b) => b[3]));
  const hi = Math.max(...traded.map((b) => b[2]));
  const size = (hi - lo) / STAGE_PROFILE_BINS;
  const band = (p: number) => (size > 0 ? Math.min(STAGE_PROFILE_BINS - 1, Math.max(0, Math.floor((p - lo) / size))) : 0);
  const rising = new Array<number>(STAGE_PROFILE_BINS).fill(0);
  const falling = new Array<number>(STAGE_PROFILE_BINS).fill(0);
  for (const [, o, h, l, c, v] of traded) {
    const from = band(l);
    const to = band(h);
    const side = c >= o ? rising : falling;
    for (let i = from; i <= to; i++) side[i] += v / (to - from + 1);
  }
  const max = Math.max(...rising.map((r, i) => r + falling[i]));
  const scale = (x: number) => Math.round((x / max) * 1000);
  return { rising: rising.map(scale), falling: falling.map(scale) };
}

// ------------------------------------------------------------------ response

export interface StageRow {
  symbol: string;
  session: string;
  lastClosedAt: Date;
  scannedAt: Date;
  bars: unknown;
}

export type StageHistory =
  /** `behind`: the path stops well before now (or, after the close, before the session's end). */
  | { status: 'ok'; lastClosedAt: string; behind: boolean; path: (number | null)[]; profile: StageProfile | null }
  | { status: 'unavailable'; reason: 'scan_off' | 'not_scanned' | 'candles_unreachable' | 'no_candles' | 'older_session' | 'unreadable' };

export interface StageSetup {
  /** The setup's state in words, e.g. "Waiting for retest". */
  state: string;
  /** Evidence checks that hold, of those that could be assessed. Not a probability. */
  held: number;
  assessed: number;
  total: number;
  /** One mark per check in the order of `CHECK_KEYS`: 1 holds, 0 does not, - could not be read. */
  marks: string;
  stale: boolean;
}

/** The newest entry of one stock's record on one side. */
export interface StageRecord {
  symbol: string;
  side: Side;
  state: string;
  checks: unknown;
  candleAt: Date;
}

export interface StageStock {
  symbol: string;
  name: string;
  previousClose: number;
  open: number;
  high: number;
  low: number;
  ltp: number;
  changePct: number;
  /** From the stored company classification; null until that stock has been looked up. */
  sector: string | null;
  /** Today's volume against the average of the last sessions to the same time; null when it could not be read. */
  volumeRatio: number | null;
  history: StageHistory;
  /** Per side; null when the scan shows no setup there or could not read the stock. */
  setup: Record<Side, StageSetup | null>;
}

export interface StageOk {
  status: 'ok';
  rulesVersion: string;
  snapshotAt: string;
  session: string;
  sessionLive: boolean;
  marketOpen: boolean;
  stale: boolean;
  slots: number;
  /** `paused`: the newest pass stopped because the market-data login needs renewing; it resumes by itself. */
  scan: { enabled: boolean; paused: boolean; withHistory: number; lastScanAt: string | null };
  stocks: StageStock[];
  /** Every feed row left out, with why. Aliases and duplicates are not separate securities. */
  excluded: { symbol: string; reason: ExclusionReason }[];
}

export function stageHistory(
  row: StageRow | undefined,
  session: string,
  previousClose: number,
  /** `scanned`: what the structure scan last recorded for this stock. */
  opts: { scanOn: boolean; marketOpen: boolean; now: number; scanned?: SnapshotRow },
): StageHistory {
  if (!row || row.session !== session) {
    if (!opts.scanOn && !row) return { status: 'unavailable', reason: 'scan_off' };
    const why = (opts.scanned?.evidence as { unavailable?: unknown } | null | undefined)?.unavailable;
    if (why === 'candles_unreachable') return { status: 'unavailable', reason: why };
    if (row) return { status: 'unavailable', reason: 'older_session' };
    return { status: 'unavailable', reason: typeof why === 'string' ? 'no_candles' : 'not_scanned' };
  }
  const bars = readBars(row.bars);
  if (!bars) return { status: 'unavailable', reason: 'unreadable' };
  // The same three-candle allowance the structure rows use.
  const lag = opts.marketOpen ? opts.now - (row.lastClosedAt.getTime() + CANDLE_MS) : (STAGE_SLOTS - 1 - bars[bars.length - 1][0]) * CANDLE_MS;
  return { status: 'ok', lastClosedAt: row.lastClosedAt.toISOString(), behind: lag > STRUCTURE_STALE_MS, path: pathOf(bars, previousClose), profile: profileOf(bars) };
}

const setupOf = (state: RecordState, checks: readonly RecordCheck[], stale: boolean): StageSetup => ({
  state: RECORD_STATE_LABEL[state],
  held: checks.filter((c) => c.result === 'pass').length,
  assessed: checks.filter((c) => c.result !== 'not_assessed').length,
  total: checks.length,
  marks: CHECK_KEYS.map((key) => ({ pass: '1', fail: '0', not_assessed: '-' })[checks.find((c) => c.key === key)?.result ?? 'not_assessed']).join(''),
  stale,
});

/**
 * One side's setup, decided in the order of `EvidenceRecordService.evidence`, so
 * that a card and the record it opens say the same: the open record first, then
 * the latest scan, then a record that ended in this session.
 */
function setupFor(side: Side, snap: SnapshotRow | undefined, record: StageRecord | undefined, rank: number | null, opts: { enabled: boolean; marketOpen: boolean; now: number }): StageSetup | null {
  const recorded = record && record.state in RECORD_STATE_LABEL ? record : undefined;
  const lastCandle = snap?.lastClosedAt?.getTime() ?? null;
  const late = opts.marketOpen && lastCandle !== null && opts.now - (lastCandle + CANDLE_MS) > STRUCTURE_STALE_MS;
  const stored = (r: StageRecord) => setupOf(r.state as RecordState, readChecks(r.checks), late);
  if (recorded && recorded.state !== 'invalidated') return stored(recorded);
  const read = scanned(side, snap, rank, opts);
  if (read) return read;
  return recorded && lastCandle !== null && sessionKey(recorded.candleAt.getTime()) === sessionKey(lastCandle) ? stored(recorded) : null;
}

function scanned(side: Side, snap: SnapshotRow | undefined, rank: number | null, opts: { enabled: boolean; marketOpen: boolean; now: number }): StageSetup | null {
  const other: Side = side === 'bull' ? 'bear' : 'bull';
  // rowStructure is the one validator of a stored snapshot; both sides must pass it.
  const mine = rowStructure(side, snap, opts);
  if (mine.status !== 'ok' || rowStructure(other, snap, opts).status !== 'ok') return null;
  const ev = snap!.evidence as Record<Side, SideEvidence> & { context?: unknown };
  const view = assessSide({ side, evidence: ev[side], opposing: ev[other], boardRank: rank, boardSize: BOARD_SIZE, context: readContext(ev.context, side) });
  if (view.kind === 'none') return null;
  return setupOf(view.assessment.state, view.assessment.checks, mine.stale);
}

export function buildStage(
  intel: MarketIntelOk,
  universe: UniverseRead,
  rows: readonly StageRow[],
  snaps: readonly SnapshotRow[],
  opts: { scanOn: boolean; paused: boolean; now: number; sectorOf?: ReadonlyMap<string, string>; records?: readonly StageRecord[] },
): StageOk {
  const bars = new Map(rows.map((r) => [r.symbol, r]));
  const evidence = new Map(snaps.map((s) => [s.symbol, s]));
  const ranks = boardRanks(intel);
  const records = new Map((opts.records ?? []).map((r) => [`${r.symbol}|${r.side}`, r]));
  const view = { enabled: opts.scanOn, marketOpen: intel.marketOpen, now: opts.now };
  let lastScan = 0;
  const stocks = universe.quotes.map((q): StageStock => {
    const row = bars.get(q.symbol);
    const snap = evidence.get(q.symbol);
    const history = stageHistory(row, intel.session, q.previousClose, { scanOn: opts.scanOn, marketOpen: intel.marketOpen, now: opts.now, scanned: snap });
    if (history.status === 'ok') lastScan = Math.max(lastScan, row!.scannedAt.getTime());
    const rank = ranks?.get(q.symbol);
    return {
      symbol: q.symbol,
      name: q.name,
      previousClose: q.previousClose,
      open: q.open,
      high: q.high,
      low: q.low,
      ltp: q.ltp,
      changePct: round(pctChange(q.ltp, q.previousClose)!),
      sector: opts.sectorOf?.get(q.symbol) ?? null,
      volumeRatio: rowContext((snap?.evidence as { meta?: unknown } | null | undefined)?.meta).rvol,
      history,
      setup: {
        bull: setupFor('bull', snap, records.get(`${q.symbol}|bull`), rank?.bull ?? null, view),
        bear: setupFor('bear', snap, records.get(`${q.symbol}|bear`), rank?.bear ?? null, view),
      },
    };
  });
  return {
    status: 'ok',
    rulesVersion: STAGE_RULES_VERSION,
    snapshotAt: intel.snapshotAt,
    session: intel.session,
    sessionLive: intel.sessionLive,
    marketOpen: intel.marketOpen,
    stale: intel.stale,
    slots: STAGE_SLOTS,
    scan: { enabled: opts.scanOn, paused: opts.scanOn && opts.paused, withHistory: stocks.filter((s) => s.history.status === 'ok').length, lastScanAt: lastScan ? new Date(lastScan).toISOString() : null },
    stocks,
    excluded: universe.excluded,
  };
}
