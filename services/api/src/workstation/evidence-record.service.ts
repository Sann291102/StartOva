import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BOARD_SIZE, type MarketIntel } from './market-intel';
import { MarketIntelService } from './market-intel.service';
import {
  REASON_LABEL,
  RECORD_STATE_LABEL,
  assessSide,
  headsByKey,
  planSide,
  recordKey,
  istClock,
  type Assessment,
  type CheckResult,
  type ReasonCode,
  type RecordCheck,
  type RecordHead,
  type RecordState,
  type SideContextVotes,
  type SideView,
} from './evidence-record';
import { CANDLE_MS, STRUCTURE_RULES_VERSION, sessionKey, type Side, type SideEvidence, type StructureResult } from './structure-engine';
import { STRUCTURE_STALE_MS, isSide } from './structure-view';
import { gateOf, type GateView } from './decisions';
import { votesFromChecks, type Consensus } from './pipeline-run';
import type { CheckOutcome } from './context-signals';

/** Newest rows read per side to find the open record; see `writeForScan`. */
const HEAD_ROWS = 40;
/** Entries returned per record (newest first). */
export const HISTORY_LIMIT = 50;
const SIDES: Side[] = ['bull', 'bear'];

export type BoardRanks = Map<string, { bull: number | null; bear: number | null }>;

/** Rank of every board row by symbol; null when the market computation is unavailable. */
export function boardRanks(intel: MarketIntel): BoardRanks | null {
  if (intel.status !== 'ok') return null;
  const out: BoardRanks = new Map();
  for (const side of SIDES) {
    for (const row of intel.boards[side].rows) {
      // The board-rank check means "in the top BOARD_SIZE", whichever cut the caller asked for.
      if (row.rank > BOARD_SIZE) continue;
      const cur = out.get(row.symbol) ?? { bull: null, bear: null };
      cur[side] = row.rank;
      out.set(row.symbol, cur);
    }
  }
  return out;
}

function rankFor(ranks: BoardRanks | null, symbol: string, side: Side): number | null | undefined {
  if (!ranks) return undefined;
  return ranks.get(symbol)?.[side] ?? null;
}

/** ISO time to the second: no fractional digits anywhere in the customer JSON. */
export function isoSecond(t: Date | number): string {
  const ms = typeof t === 'number' ? t : t.getTime();
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19) + 'Z';
}

const STEP: Record<RecordState, number> = { watching: 1, waiting_retest: 2, retest_in_progress: 3, invalidated: 4 };
const VALID_RESULTS = new Set<CheckResult>(['pass', 'fail', 'not_assessed']);

/** Stored JSON back into checks, field by field (nothing else from the row reaches the browser). */
export function readChecks(v: unknown): RecordCheck[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((c): c is RecordCheck => !!c && typeof c === 'object' && typeof c.key === 'string' && typeof c.label === 'string' && typeof c.detail === 'string' && VALID_RESULTS.has(c.result))
    .slice(0, 12)
    .map((c) => ({ key: c.key, label: c.label, result: c.result, detail: c.detail }));
}

function readOutcome(v: unknown): CheckOutcome | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as { result?: unknown; detail?: unknown };
  if (!VALID_RESULTS.has(o.result as CheckResult) || typeof o.detail !== 'string') return undefined;
  return { result: o.result as CheckOutcome['result'], detail: o.detail.slice(0, 200) };
}

/** The context votes the scan stored with a snapshot, validated; anything malformed is dropped. */
export function readContext(v: unknown, side: Side): SideContextVotes | undefined {
  const s = (v as Record<string, unknown> | null)?.[side];
  if (!s || typeof s !== 'object') return undefined;
  const x = s as Record<string, unknown>;
  return { sector: readOutcome(x.sector), timeframes: readOutcome(x.timeframes), volume: readOutcome(x.volume) };
}

function readTexts(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
}

function tally(checks: RecordCheck[]) {
  const assessed = checks.filter((c) => c.result !== 'not_assessed').length;
  return { pass: checks.filter((c) => c.result === 'pass').length, assessed, total: checks.length };
}

export interface EvidenceHistoryItem {
  seq: number;
  state: RecordState;
  stateLabel: string;
  prevState: RecordState | null;
  reasonCode: ReasonCode;
  reasonLabel: string;
  at: string;
  candleAt: string;
}

export type EvidenceSide =
  | {
      status: 'record' | 'live';
      /** 'record': read from the stored, append-only record. 'live': assessed from the latest scan, not recorded (no zone yet). */
      open: boolean;
      state: RecordState;
      stateLabel: string;
      step: number;
      summary: string;
      tally: { pass: number; assessed: number; total: number };
      checks: RecordCheck[];
      /** The checks as agent votes: which pipeline agents agree, which disagree, which abstained. */
      consensus: Consensus;
      /** The four gating checks: how many hold, and which hold the record back and why. */
      gate: GateView;
      /** When these checks were assessed (the entry or scan time) and on which closed candle. */
      assessedAt: string | null;
      candleAt: string | null;
      moveOn: string[];
      invalidate: string[];
      since: string | null;
      history: EvidenceHistoryItem[];
    }
  | { status: 'none'; reason: 'opposing_bos' | 'no_structure' | 'too_few_candles' | 'not_scanned' | 'old_rules'; note: string };

export type EvidenceResponse =
  | {
      status: 'ok';
      symbol: string;
      ruleVersion: string;
      freshness: { lastCandleAt: string | null; scannedAt: string | null; stale: boolean; staleSince: string | null; unreadable: boolean };
      sides: Record<Side, EvidenceSide>;
      context: {
        available: boolean;
        sessionLive: boolean;
        breadth: { label: string; advancing: number; declining: number } | null;
        board: { bull: number | null; bear: number | null; size: number } | null;
      };
    }
  | { status: 'disabled'; reason: 'display_not_permitted' };

const NONE_NOTE: Record<Extract<EvidenceSide, { status: 'none' }>['reason'], string> = {
  opposing_bos: 'The latest break of structure this session went the other way, so nothing is recorded on this side.',
  no_structure: 'No break of structure and no zone on this side, so nothing is recorded.',
  too_few_candles: 'Not enough closed candles to assess.',
  not_scanned: 'This symbol has not been scanned yet.',
  old_rules: 'The last scan used older rules; waiting for the next scan.',
};

interface StoredRow {
  id: string;
  recordKey: string;
  seq: number;
  side: string;
  state: string;
  prevState: string | null;
  reasonCode: string;
  summary: string;
  checks: unknown;
  moveOn: unknown;
  invalidate: unknown;
  candleAt: Date;
  createdAt: Date;
}

/**
 * Milestone 4 evidence records.
 *
 * Writes: called by the leader's structure scan, once per symbol per fresh
 * scan. Appends entries only (the table's trigger rejects UPDATE and DELETE);
 * an unchanged scan writes nothing. Reads: `GET /workstation/evidence/:symbol`.
 * The response is built field by field: no zone id, record key, zone edge,
 * VWAP or any other price, and no paper trade, ever reaches a customer.
 */
@Injectable()
export class EvidenceRecordService {
  private readonly logger = new Logger(EvidenceRecordService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly market: MarketIntelService,
  ) {}

  /** Append what changed for `symbol` after a fresh scan. Returns the number of entries written. */
  async writeForScan(
    symbol: string,
    result: StructureResult,
    ranks: BoardRanks | null,
    now: number,
    context?: Partial<Record<Side, SideContextVotes>>,
  ): Promise<number> {
    let written = 0;
    for (const side of SIDES) {
      const other: Side = side === 'bull' ? 'bear' : 'bull';
      const view = assessSide({
        side,
        evidence: result[side],
        opposing: result[other],
        boardRank: rankFor(ranks, symbol, side),
        boardSize: BOARD_SIZE,
        context: context?.[side],
      });
      // The newest rows of this side. Only one record per side is ever open and
      // nothing newer is written on the side until it closes, so the open
      // record's newest entry is always among them.
      const rows = await this.prisma.decisionRecord.findMany({
        where: { symbol, side },
        orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
        take: HEAD_ROWS,
        select: { recordKey: true, seq: true, state: true, checks: true, zoneId: true },
      });
      const heads = headsByKey(rows.map((r) => this.head(r)));
      const open = [...heads.values()].find((h) => h.state !== 'invalidated') ?? null;
      let target: RecordHead | null = null;
      if (view.kind === 'zone') {
        const key = recordKey(symbol, side, view.zoneFormedAt, STRUCTURE_RULES_VERSION);
        target = heads.get(key) ?? null;
        if (!target) {
          const r = await this.prisma.decisionRecord.findFirst({ where: { recordKey: key }, orderBy: { seq: 'desc' }, select: { recordKey: true, seq: true, state: true, checks: true, zoneId: true } });
          target = r ? this.head(r) : null;
        }
      }
      const planned = planSide({ symbol, side, ruleVersion: STRUCTURE_RULES_VERSION, view, open, target, zones: result.zones });
      for (const e of planned) {
        let zoneId = e.zoneId;
        if (!zoneId && e.zoneFormedAt !== null) {
          const z = await this.prisma.structureZone.findUnique({
            where: { symbol_timeframe_kind_formedAt_ruleVersion: { symbol, timeframe: '5m', kind: side === 'bull' ? 'demand' : 'supply', formedAt: new Date(e.zoneFormedAt), ruleVersion: STRUCTURE_RULES_VERSION } },
            select: { id: true },
          });
          zoneId = z?.id ?? null;
        }
        try {
          await this.prisma.decisionRecord.create({
            data: {
              recordKey: e.recordKey,
              seq: e.seq,
              symbol,
              side,
              zoneId,
              state: e.state,
              prevState: e.prevState,
              reasonCode: e.reasonCode,
              summary: e.summary,
              checks: e.checks as unknown as Prisma.InputJsonValue,
              moveOn: e.moveOn,
              invalidate: e.invalidate,
              ruleVersion: STRUCTURE_RULES_VERSION,
              candleAt: new Date(result.lastClosedAt),
              scanAt: new Date(now),
            },
          });
          written += 1;
        } catch (err) {
          // (recordKey, seq) is unique: another writer already appended this entry.
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
          throw err;
        }
      }
    }
    return written;
  }

  private head(r: { recordKey: string; seq: number; state: string; checks: unknown; zoneId: string | null }): RecordHead {
    return { recordKey: r.recordKey, seq: r.seq, state: r.state as RecordState, checks: readChecks(r.checks), zoneId: r.zoneId };
  }

  /** The evidence panel for one symbol. Market-wide data: the same for every caller. */
  async evidence(symbol: string, now: number = Date.now()): Promise<EvidenceResponse> {
    const intel = await this.market.intel(new Date(now));
    if (intel.status === 'disabled') return { status: 'disabled', reason: 'display_not_permitted' };
    const ranks = boardRanks(intel);
    const snap = await this.prisma.structureSnapshot.findUnique({
      where: { symbol },
      select: { ruleVersion: true, lastClosedAt: true, scannedAt: true, evidence: true },
    });
    const ev = (snap?.evidence ?? null) as Record<string, unknown> | null;
    const unavailable = ev && typeof ev.unavailable === 'string' ? ev.unavailable : null;
    const marketOpen = intel.status === 'ok' ? intel.marketOpen : false;

    const sides = {} as Record<Side, EvidenceSide>;
    let newestCandle: number | null = null;
    for (const side of SIDES) {
      const other: Side = side === 'bull' ? 'bear' : 'bull';
      const rows: StoredRow[] = await this.prisma.decisionRecord.findMany({
        where: { symbol, side },
        orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
        take: HEAD_ROWS,
        select: { id: true, recordKey: true, seq: true, side: true, state: true, prevState: true, reasonCode: true, summary: true, checks: true, moveOn: true, invalidate: true, candleAt: true, createdAt: true },
      });
      const byKey = headsByKey(rows);
      const heads = [...byKey.values()];
      const open = heads.find((h) => h.state !== 'invalidated') ?? null;
      const show = async (row: StoredRow, isOpen: boolean) => {
        newestCandle = Math.max(newestCandle ?? 0, row.candleAt.getTime());
        sides[side] = await this.fromRecord(row, isOpen);
      };
      // 1. The open record, whatever the latest scan says (a stale or unreadable scan changes nothing).
      if (open) {
        await show(open, true);
        continue;
      }
      // 2. The latest scan, when it can be read.
      let none: Extract<EvidenceSide, { status: 'none' }>['reason'];
      if (!snap) none = 'not_scanned';
      else if (snap.ruleVersion !== STRUCTURE_RULES_VERSION) none = 'old_rules';
      else if (unavailable === 'too_few_candles' || unavailable === 'no_closed_candles') none = 'too_few_candles';
      else if (unavailable || !isSide(ev?.[side]) || !isSide(ev?.[other])) none = 'not_scanned';
      else {
        const view = assessSide({
          side,
          evidence: ev[side] as SideEvidence,
          opposing: ev[other] as SideEvidence,
          boardRank: rankFor(ranks, symbol, side),
          boardSize: BOARD_SIZE,
          context: readContext((ev as { context?: unknown }).context, side),
        });
        const recorded = view.kind === 'zone' ? byKey.get(recordKey(symbol, side, view.zoneFormedAt, STRUCTURE_RULES_VERSION)) : undefined;
        if (recorded) {
          await show(recorded, false);
          continue;
        }
        if (view.kind !== 'none') {
          sides[side] = this.fromView(view, {
            scannedAt: snap?.scannedAt ? isoSecond(snap.scannedAt) : null,
            candleAt: snap?.lastClosedAt ? isoSecond(snap.lastClosedAt) : null,
          });
          continue;
        }
        none = view.reason;
      }
      // 3. A record invalidated this session stays on screen for the rest of it.
      const session = snap?.lastClosedAt ? sessionKey(snap.lastClosedAt.getTime()) : null;
      const recent = heads[0];
      if (recent && (session === null ? false : sessionKey(recent.candleAt.getTime()) === session)) {
        await show(recent, false);
        continue;
      }
      sides[side] = { status: 'none', reason: none, note: NONE_NOTE[none] };
    }

    const lastCandle = snap?.lastClosedAt ? snap.lastClosedAt.getTime() : newestCandle;
    const unreadable = unavailable === 'candles_unreachable';
    const stale = (marketOpen && lastCandle !== null && now - (lastCandle + CANDLE_MS) > STRUCTURE_STALE_MS) || (unreadable && lastCandle !== null);
    return {
      status: 'ok',
      symbol,
      ruleVersion: STRUCTURE_RULES_VERSION,
      freshness: {
        lastCandleAt: lastCandle === null ? null : isoSecond(lastCandle),
        scannedAt: snap ? isoSecond(snap.scannedAt) : null,
        stale,
        staleSince: stale && lastCandle !== null ? istClock(lastCandle + CANDLE_MS) : null,
        unreadable,
      },
      sides,
      context:
        intel.status === 'ok'
          ? {
              available: true,
              sessionLive: intel.sessionLive,
              breadth: { label: intel.breadth.label, advancing: intel.breadth.advancing, declining: intel.breadth.declining },
              board: { bull: rankFor(ranks, symbol, 'bull') ?? null, bear: rankFor(ranks, symbol, 'bear') ?? null, size: BOARD_SIZE },
            }
          : { available: false, sessionLive: false, breadth: null, board: null },
    };
  }

  private async fromRecord(head: StoredRow, open: boolean): Promise<EvidenceSide> {
    const entries = await this.prisma.decisionRecord.findMany({
      where: { recordKey: head.recordKey },
      orderBy: { seq: 'desc' },
      take: HISTORY_LIMIT,
      select: { seq: true, state: true, prevState: true, reasonCode: true, candleAt: true, createdAt: true },
    });
    const first = entries.length && entries[entries.length - 1].seq === 1 ? entries[entries.length - 1] : null;
    const checks = readChecks(head.checks);
    const state = head.state as RecordState;
    return {
      status: 'record',
      open,
      state,
      stateLabel: RECORD_STATE_LABEL[state] ?? 'Watching',
      step: STEP[state] ?? 1,
      summary: head.summary,
      tally: tally(checks),
      checks,
      consensus: votesFromChecks(checks),
      gate: gateOf(checks),
      assessedAt: isoSecond(head.createdAt),
      candleAt: isoSecond(head.candleAt),
      moveOn: readTexts(head.moveOn),
      invalidate: readTexts(head.invalidate),
      since: first ? isoSecond(first.createdAt) : null,
      history: entries.map((e) => ({
        seq: e.seq,
        state: e.state as RecordState,
        stateLabel: RECORD_STATE_LABEL[e.state as RecordState] ?? e.state,
        prevState: (e.prevState as RecordState | null) ?? null,
        reasonCode: e.reasonCode as ReasonCode,
        reasonLabel: REASON_LABEL[e.reasonCode as ReasonCode] ?? 'Changed',
        at: isoSecond(e.createdAt),
        candleAt: isoSecond(e.candleAt),
      })),
    };
  }

  private fromView(view: SideView, at: { scannedAt: string | null; candleAt: string | null }): EvidenceSide {
    if (view.kind === 'none') return { status: 'none', reason: view.reason, note: NONE_NOTE[view.reason] };
    const a: Assessment = view.assessment;
    return {
      status: 'live',
      open: a.state !== 'invalidated',
      state: a.state,
      stateLabel: RECORD_STATE_LABEL[a.state],
      step: STEP[a.state],
      summary: a.summary,
      tally: tally(a.checks),
      checks: a.checks,
      consensus: votesFromChecks(a.checks),
      gate: gateOf(a.checks),
      assessedAt: at.scannedAt,
      candleAt: at.candleAt,
      moveOn: a.moveOn,
      invalidate: a.invalidate,
      since: null,
      history: [],
    };
  }

  /** Logged write failure helper for the scan (the scan never fails on records). */
  warn(symbol: string, err: unknown): void {
    this.logger.warn(`evidence records for ${symbol} not written: ${(err as Error).message.split('\n')[0]}`);
  }
}
