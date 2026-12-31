import { randomUUID } from 'node:crypto';
import { emitAgentActivity, runAgentRun } from '@startova/ai-core';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { istDayKey } from '../sim/ist-time.util';
import {
  CONTEXT_RULES_VERSION,
  higherTimeframes,
  relativeVolume,
  sectorAgreement,
  sectorBreadth,
  timeframeAgreement,
  volumeParticipation,
  type RelativeVolume,
  type SectorRead,
} from './context-signals';
import { MAX_PASS_DECISIONS, passDecision } from './decisions';
import { GATING_CHECK_KEYS, assessSide, type SideContextVotes } from './evidence-record';
import { BoardRanks, EvidenceRecordService, boardRanks } from './evidence-record.service';
import { BOARD_SIZE, computeMarketIntel, structureIndexUniverse, structureUniverse } from './market-intel';
import { MarketIntelService } from './market-intel.service';
import { PIPELINE_SYSTEM, PIPELINE_TRIGGER, PipelineTally, type SymbolOutcome } from './pipeline-run';
import { SectorMapService } from './sector-map.service';
import { StageService } from './stage.service';
import {
  CANDLE_MS,
  STRUCTURE_RULES_VERSION,
  analyseStructure,
  closedCandles,
  type Candle,
  type Side,
  type StructureResult,
  type Zone,
} from './structure-engine';
import { structureScanEnabled } from './structure-view';
import { istMidnight } from './workstation.service';

export const STRUCTURE_SCAN_JOB = 'workstation-structure-scan';
/** How often the loop wakes to see whether a new 5-minute candle has closed. */
const TICK_MS = 30_000;
/** Settling time after a candle's close before the bridge is asked for it. */
const SETTLE_MS = 20_000;
/**
 * Symbols fetched at once. The bridge starts its Dhan calls a fixed gap apart, whatever is asked
 * of it, so this does not press Dhan harder. With two, a slow Dhan made a pass longer than a candle.
 */
const CONCURRENCY = 8;
/** Waits before re-reading the symbols a pass missed. */
const RETRY_WAITS_MS = [20_000, 45_000];
/**
 * Dhan refuses for now: the pass pauses, and goes on where it stopped. Three minutes at most,
 * then the next candle is due, and no longer than a minute in which not one symbol was read.
 */
const BUSY_WAIT_MS = 15_000;
const MAX_BUSY_WAITS = 12;
const MAX_IDLE_WAITS = 4;
/** A pass in the open market that read less than this share of its symbols did not do its work, and says so. */
const LEAST_READ = 0.5;
const CANDLE_TIMEOUT_MS = 10_000;
/** Newest zones kept per symbol per scan; older ones stay as stored. */
const ZONES_PER_SYMBOL = 10;
/**
 * Intraday days asked of the bridge. The bridge serves every request of 8 days
 * or fewer from one canonical 8-day fetch, so asking for 8 costs no extra Dhan
 * call. The higher-timeframe trend needs it: 20 one-hour bars is about four
 * sessions, more than 5 calendar days hold after a weekend.
 */
const CANDLE_DAYS = 8;
/** Days the structure engine reads (IST calendar days, today included). Unchanged by the wider fetch. */
const STRUCTURE_DAYS = 5;

/** Candles from IST midnight `days - 1` days before `now` onwards. */
export function lastIstDays(candles: ReadonlyArray<Candle>, now: number, days: number): Candle[] {
  const from = istMidnight(new Date(now)).getTime() - (days - 1) * 86_400_000;
  return candles.filter((c) => c.t >= from);
}
/** While the market is open, candles older than this behind the clock are a stale read: no record entry is written. */
const RECORD_STALE_CANDLES = 2;

export interface ScanContext {
  marketOpen: boolean;
  /** Board ranks from the same bridge snapshot; null when the boards could not be computed. */
  ranks: BoardRanks | null;
  /**
   * Headline indices in this pass. Their structure is stored for the market
   * brief and the chart, but they get no evidence record: records are what
   * the boards and the zone paper agent read, and both cover stocks only.
   */
  contextOnly?: ReadonlySet<string>;
  /** symbol → sector (Dhan company info); empty when the map is not filled yet. */
  sectorOf?: ReadonlyMap<string, string>;
  /** Today's breadth per sector, from its F&O stocks in the same snapshot. */
  sectorReads?: ReadonlyMap<string, SectorRead>;
}

/** One symbol's closed 5-minute candles of the last eight days, as the scan has just read them. */
export type CandleReader = (read: { symbol: string; closed: Candle[]; now: number; stock: boolean; marketOpen: boolean }) => Promise<void>;

/** Pipeline-run writes while a pass is running: no more often than this. */
const RUN_FLUSH_MS = 3_000;
/** IntelligenceRun rows are kept this long. */
const RUN_RETENTION_MS = 14 * 24 * 60 * 60_000;

/** A fresh stock read, held for phase B (evidence records). */
interface FreshRead {
  symbol: string;
  result: StructureResult;
  context: Record<Side, SideContextVotes>;
}

interface ScanOneResult {
  result: StructureResult;
  stock: boolean;
  rvol: RelativeVolume | null;
  outcome: SymbolOutcome;
  fresh: FreshRead | null;
}

class CredentialFault extends Error {}

/** A scan result may write evidence-record entries only when its candles are current. */
export function freshForRecords(lastClosedAt: number, now: number, marketOpen: boolean): boolean {
  return !marketOpen || lastClosedAt >= lastClosedBucket(now) - RECORD_STALE_CANDLES * CANDLE_MS;
}

/** Open time of the newest candle that has closed (and settled) at `now`. */
export function lastClosedBucket(now: number): number {
  return Math.floor((now - SETTLE_MS) / CANDLE_MS) * CANDLE_MS - CANDLE_MS;
}

/**
 * The bridge answers 200 with no candles and `fault: 'auth'` (and
 * `needsOperator`) when the Dhan access token has expired or been rejected.
 * That is not "this symbol has no data": it is every symbol, until someone
 * runs `npm run dhan:login`. Token expiry itself is watched by
 * DhanCredentialMonitorService; the scan only needs to recognise it.
 */
export function isCredentialFault(body: unknown): boolean {
  const b = body as { fault?: unknown; needsOperator?: unknown } | null;
  return !!b && typeof b === 'object' && (b.fault === 'auth' || b.needsOperator === true);
}

/** Parse the bridge's `/candles` body; anything malformed is dropped, never repaired. */
export function parseCandles(body: unknown): Candle[] {
  const rows = (body as { candles?: unknown })?.candles;
  if (!Array.isArray(rows)) return [];
  const out: Candle[] = [];
  for (const r of rows.slice(0, 8000)) {
    if (!r || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    const c = { t: Number(x.timestamp), o: Number(x.open), h: Number(x.high), l: Number(x.low), c: Number(x.close), v: Number(x.volume ?? 0) };
    if ([c.t, c.o, c.h, c.l, c.c].every(Number.isFinite)) out.push(c);
  }
  return out;
}

/**
 * Milestone 3: every closed 5-minute candle, run the structure engine over the
 * whole F&O universe and store what it found (owner decision 2026-12-20).
 *
 * - Leader-elected (`isLeader`), so a second API replica never scans twice.
 * - Market hours: one pass per newly closed candle. Market closed: one pass
 *   after boot, so the boards show the last session's structure, then idle.
 * - Writes: `StructureSnapshot` (latest evidence per symbol, upsert) and
 *   `StructureZone` (insert-only edges; status, touches and brokenAt update).
 *   A zone is never repainted.
 * - Symbols missed to a passing fault (timeout, rate limit) are read again before
 *   the pass ends; after the close there is no later pass to pick them up.
 * - A symbol the bridge cannot serve is stored as unavailable with a reason
 *   code, never estimated.
 * - Market stage: keeps the session's closed candles (`StageSession`, latest only).
 * - Milestone 4: after a fresh read, appends evidence-record entries where a
 *   side's state or a check result changed. A stale or unreadable read writes
 *   no entry, so the record's state stays as it was.
 */
@Injectable()
export class StructureScanService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StructureScanService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** Per-process and safe to lose: a new leader simply scans once more. */
  private lastBucket: number | null = null;
  private scannedWhileClosed = false;
  /** The last pass stopped on an expired or rejected Dhan token; retried every tick until it reads again. */
  private waitingForLogin = false;
  private lastPrune = 0;
  /** Replaced in tests, so a retry does not take real time. */
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Others who read the same candles (the institutional watcher), so one bridge
   * call serves them all. They are told after the scan has stored its own read,
   * and nothing they do can fail or change the scan.
   */
  private readonly readers = new Set<CandleReader>();
  alsoRead(reader: CandleReader): () => void {
    this.readers.add(reader);
    return () => this.readers.delete(reader);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    private readonly market: MarketIntelService,
    private readonly records: EvidenceRecordService,
    private readonly sectors: SectorMapService,
    private readonly stage: StageService,
  ) {}

  onModuleInit(): void {
    if (!structureScanEnabled()) return;
    this.leader.register(STRUCTURE_SCAN_JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
    this.logger.log('structure scan on (WORKSTATION_STRUCTURE_SCAN=on)');
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now: number = Date.now()): Promise<void> {
    if (this.running || !this.leader.isLeader(STRUCTURE_SCAN_JOB)) return;
    this.running = true;
    try {
      const feed = await this.market.feed();
      const open = feed.marketOpen === true;
      const bucket = lastClosedBucket(now);
      if (open) {
        this.scannedWhileClosed = false;
        if (this.lastBucket === bucket) return;
      } else if (this.scannedWhileClosed) {
        return;
      }
      // Headline indices first (a handful, market context for the brief), then the F&O stocks.
      const indices = structureIndexUniverse(feed);
      const symbols = [...indices, ...structureUniverse(feed).filter((s) => !indices.includes(s))];
      // Every ranked stock (not just the board's top 25) feeds sector breadth; board ranks stay top-25.
      const intel = computeMarketIntel(feed, new Date(now), istDayKey(new Date(now)), { allRows: true });
      const sectorOf = await this.sectors.sectorOf();
      const changes = intel.status === 'ok' ? [...intel.boards.bull.rows, ...intel.boards.bear.rows] : [];
      const ctx: ScanContext = {
        marketOpen: open,
        ranks: boardRanks(intel),
        contextOnly: new Set(indices),
        sectorOf,
        sectorReads: sectorBreadth(sectorOf, changes),
      };
      const done = await this.runPipeline(symbols, now, ctx, open ? 'candle' : 'closed-market', bucket);
      if (done.credentialFault) {
        // Not marked done: the next tick (30 s) probes again, so the scan
        // resumes by itself once the token is renewed. The stored evidence is
        // left as it was, and shows as stale, rather than overwritten.
        if (!this.waitingForLogin) {
          this.logger.warn('structure scan paused: the bridge reports a Dhan credential fault. Waiting for `npm run dhan:login`; retrying every 30 s.');
        }
        this.waitingForLogin = true;
        return;
      }
      if (this.waitingForLogin) this.logger.log('structure scan resumed: the bridge serves candles again.');
      this.waitingForLogin = false;
      this.lastBucket = bucket;
      if (!open) this.scannedWhileClosed = true;
      this.logger.log(`structure scan: ${done.ok}/${symbols.length} symbols read, ${done.unavailable} unavailable`);
    } catch (err) {
      this.logger.warn(`structure scan skipped: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * One pass as the eight-stage Intelligence pipeline: an `AgentRun` (system
   * `intelligence`) with each stage's agents reporting real transitions, and an
   * `IntelligenceRun` row whose counts fill in as the pass goes.
   *
   * Phase A (stages 02–05) reads and analyses every symbol and stores its
   * snapshot and zones; stages 03–05 are per-symbol reads of the same candles,
   * so they fill in alongside 02. Phase B (stages 06–08) then writes the
   * evidence records and tallies the gating checks, after every symbol is read.
   */
  async runPipeline(
    symbols: string[],
    now: number,
    ctx: ScanContext,
    trigger: 'candle' | 'closed-market',
    bucket: number,
  ): Promise<{ ok: number; unavailable: number; credentialFault: boolean }> {
    const runId = randomUUID();
    const tally = new PipelineTally(Date.now());
    tally.symbols = symbols.length;
    const persist = this.runPersister(runId, tally, trigger, ctx.marketOpen, bucket);
    await persist.begin();
    let result = { ok: 0, unavailable: 0, credentialFault: false };
    try {
      await runAgentRun({ runId, system: PIPELINE_SYSTEM, trigger: PIPELINE_TRIGGER }, async () => {
        const say = (agent: string, state: 'thinking' | 'done', detail: string) =>
          emitAgentActivity(agent, state, { runId, system: PIPELINE_SYSTEM, detail });

        // 01 · market scan
        tally.start('market_scan', Date.now());
        say('universe-scan', 'thinking', `Building the universe from the live-feed snapshot`);
        say('sector-strength', 'thinking', 'Reading sector breadth from each sector’s F&O stocks');
        const stocks = symbols.filter((s) => !ctx.contextOnly?.has(s)).length;
        say('universe-scan', 'done', `${symbols.length} symbols: ${stocks} F&O stocks, ${symbols.length - stocks} headline indices`);
        const classified = symbols.filter((s) => ctx.sectorOf?.has(s)).length;
        say('sector-strength', 'done', `${classified} of ${stocks} stocks classified into ${ctx.sectorReads?.size ?? 0} sectors`);
        tally.finish('market_scan', Date.now());
        await persist.flush(true);

        // 02–05 · read and analyse every symbol
        const phaseA = Date.now();
        for (const k of ['market_structure', 'zone_detect', 'liquidity', 'timeframes'] as const) tally.start(k, phaseA);
        for (const a of ['structure-engine', 'relative-volume', 'zone-detector', 'gap-detector', 'liquidity-sweep', 'timeframe-confirm']) {
          say(a, 'thinking', 'Reading closed 5-minute candles');
        }
        let written = 0;
        const early = async (fresh: FreshRead[]) => { written += await this.writeRecords(fresh, now, ctx, tally); };
        const read = await this.scan(symbols, now, ctx, tally, () => persist.flush(false), early);
        result = read.counts;
        const phaseAEnd = Date.now();
        for (const k of ['market_structure', 'zone_detect', 'liquidity', 'timeframes'] as const) tally.finish(k, phaseAEnd);
        say('structure-engine', 'done', `Read ${tally.read} of ${symbols.length}; ${read.counts.unavailable} unavailable`);
        say('relative-volume', 'done', `Relative volume read for ${read.rvolRead} stocks`);
        say('zone-detector', 'done', `Unbroken zone or open gap in ${tally.zoneOrGap} stocks`);
        say('gap-detector', 'done', `Open gap in the last hour in ${read.openGaps} stocks`);
        say('liquidity-sweep', 'done', `Sweep in the last hour in ${tally.sweep} stocks`);
        say('timeframe-confirm', 'done', `15-minute and 1-hour trend agree with the zone in ${tally.timeframes} stocks`);
        await persist.flush(true);
        if (read.counts.credentialFault) throw new CredentialFault();

        // 06–08 · evidence records, gating checks, decision tally
        tally.start('setup', Date.now());
        say('setup-validator', 'thinking', 'Writing evidence records for fresh reads');
        written += await this.writeRecords(read.fresh, now, ctx, tally);
        tally.finish('setup', Date.now());
        say('setup-validator', 'done', `${tally.setups} open setups (${tally.waiting} waiting, ${tally.retesting} retesting); ${written} entries written`);
        tally.start('risk', Date.now());
        say('risk-checks', 'thinking', 'Checking board rank, break of structure, zone intact and zone fresh');
        tally.finish('risk', Date.now());
        say('risk-checks', 'done', `${tally.risk} of ${tally.setups} open setups pass every gating check`);
        tally.start('decision', Date.now());
        say('decision-synthesis', 'thinking', 'Tallying the agents’ votes');
        tally.finish('decision', Date.now());
        say('decision-synthesis', 'done', `${tally.ready} retesting with every gating check passed`);
        return { surfaced: tally.ready > 0 };
      });
      const blind = ctx.marketOpen && result.ok < symbols.length * LEAST_READ;
      if (blind) this.logger.warn(`structure scan read ${result.ok} of ${symbols.length} symbols: the agents work with older records until a pass reads the rest.`);
      await persist.finish(blind ? 'error' : 'ok', blind ? null : await this.invalidatedToday(now));
    } catch (err) {
      if (err instanceof CredentialFault) {
        await persist.finish('credential', null);
        return { ...result, credentialFault: true };
      }
      await persist.finish('error', null);
      throw err;
    }
    return result;
  }

  /**
   * Scan `symbols`; returns counts and the fresh reads for phase B. `early` gets those that are
   * there before a pause, so a share that was read never waits for one that was not. Exposed for tests.
   */
  async scan(
    symbols: string[],
    now: number,
    ctx: ScanContext = { marketOpen: false, ranks: null },
    tally: PipelineTally = new PipelineTally(now),
    progress: () => Promise<void> = async () => undefined,
    early: ((fresh: FreshRead[]) => Promise<void>) | null = null,
  ): Promise<{ counts: { ok: number; unavailable: number; credentialFault: boolean }; fresh: FreshRead[]; rvolRead: number; openGaps: number }> {
    let ok = 0;
    let unavailable = 0;
    let rvolRead = 0;
    let openGaps = 0;
    let next = 0;
    let queue = symbols;
    let missed: string[] = [];
    let credentialFault = false;
    let busy = false;
    const fresh: FreshRead[] = [];
    const worker = async () => {
      // A credential fault stops the pass: the token is account-wide, so the
      // remaining symbols would fail the same way (and cost bridge calls).
      while (next < queue.length && !credentialFault && !busy) {
        const symbol = queue[next++];
        const r = await this.scanOne(symbol, now, ctx);
        if (r === 'credential') {
          credentialFault = true;
          continue;
        }
        if (r === 'busy') busy = true;
        if (r === 'unreachable' || r === 'busy') {
          missed.push(symbol);
          continue;
        }
        if (r === 'unavailable') {
          unavailable += 1;
        } else {
          ok += 1;
          if (r.rvol) rvolRead += 1;
          if (r.stock && (r.result.bull.fvg === 'open' || r.result.bear.fvg === 'open')) openGaps += 1;
          tally.add(r.outcome);
          if (r.fresh) fresh.push(r.fresh);
        }
        await progress();
      }
    };
    const sweep = () => Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    await sweep();
    for (let retries = 0, pauses = 0, idle = 0, before = 0; !credentialFault; ) {
      // Those that were never asked for go before those that failed.
      missed = [...queue.slice(next), ...missed];
      next = queue.length;
      idle = busy && pauses && ok === before ? idle + 1 : 0;
      before = ok;
      const wait = !missed.length ? null : busy ? (pauses++ < MAX_BUSY_WAITS && idle < MAX_IDLE_WAITS ? BUSY_WAIT_MS : null) : (RETRY_WAITS_MS[retries++] ?? null);
      if (wait === null) break;
      await early?.(fresh.splice(0));
      await this.wait(wait);
      queue = missed;
      missed = [];
      next = 0;
      busy = false;
      await sweep();
    }
    unavailable += missed.length;
    return { counts: { ok, unavailable, credentialFault }, fresh, rvolRead, openGaps };
  }

  /** Phase B: evidence records for every fresh stock read, and the setup tally. */
  private async writeRecords(fresh: FreshRead[], now: number, ctx: ScanContext, tally: PipelineTally): Promise<number> {
    let written = 0;
    for (const f of fresh) {
      for (const side of ['bull', 'bear'] as const) {
        const other = side === 'bull' ? 'bear' : 'bull';
        const view = assessSide({
          side,
          evidence: f.result[side],
          opposing: f.result[other],
          boardRank: ctx.ranks ? (ctx.ranks.get(f.symbol)?.[side] ?? null) : undefined,
          boardSize: BOARD_SIZE,
          context: f.context[side],
        });
        if (view.kind !== 'zone') continue;
        const state = view.assessment.state;
        if (state !== 'waiting_retest' && state !== 'retest_in_progress') continue;
        const gatingPass = GATING_CHECK_KEYS.every((key) => view.assessment.checks.find((c) => c.key === key)?.result === 'pass');
        tally.addSetup(state, gatingPass, passDecision(f.symbol, side, state, view.assessment.checks));
      }
      try {
        written += await this.records.writeForScan(f.symbol, f.result, ctx.ranks, now, f.context);
      } catch (err) {
        // A database without the M4 migration still scans; the record simply is not written.
        this.records.warn(f.symbol, err);
      }
    }
    return written;
  }

  /**
   * Evidence records (one per zone and side) invalidated since IST midnight, for
   * the run outcome. Entries are append-only, so one record can carry several
   * invalidated entries: count distinct records, not rows. 0 when the table is unreadable.
   */
  private async invalidatedToday(now: number): Promise<number> {
    try {
      const keys = await this.prisma.decisionRecord.groupBy({
        by: ['recordKey'],
        where: { state: 'invalidated', createdAt: { gte: istMidnight(new Date(now)) } },
      });
      return keys.length;
    } catch {
      return 0;
    }
  }

  /** The `IntelligenceRun` row for one pass. Every write is best-effort: the scan never fails on it. */
  private runPersister(runId: string, tally: PipelineTally, trigger: string, marketOpen: boolean, bucket: number) {
    let lastFlush = 0;
    let available = true;
    const write = async (data: Prisma.IntelligenceRunUpdateInput) => {
      if (!available) return;
      try {
        await this.prisma.intelligenceRun.update({ where: { runId }, data });
      } catch (err) {
        available = false;
        this.logger.warn(`pipeline run not recorded: ${(err as Error).message.split('\n')[0]}`);
      }
    };
    return {
      begin: async () => {
        try {
          await this.prisma.intelligenceRun.create({
            data: {
              runId,
              trigger,
              marketOpen,
              candleAt: new Date(bucket),
              stage: 'market_scan',
              stages: tally.stages() as unknown as Prisma.InputJsonValue,
              startedAt: new Date(tally.startedAt),
            },
          });
          await this.pruneRuns();
        } catch (err) {
          available = false;
          this.logger.warn(`pipeline run not recorded: ${(err as Error).message.split('\n')[0]}`);
        }
      },
      /** Counts so far; at most every RUN_FLUSH_MS unless forced. */
      flush: async (force: boolean) => {
        const t = Date.now();
        if (!force && t - lastFlush < RUN_FLUSH_MS) return;
        lastFlush = t;
        await write({ stage: tally.current(), stages: tally.stages() as unknown as Prisma.InputJsonValue });
      },
      finish: async (status: 'ok' | 'error' | 'credential', invalidatedToday: number | null) => {
        await write({
          status,
          stage: null,
          stages: tally.stages() as unknown as Prisma.InputJsonValue,
          outcome: invalidatedToday === null ? Prisma.DbNull : (tally.outcome(invalidatedToday) as unknown as Prisma.InputJsonValue),
          // Only a finished pass has a complete list; a failed one records none rather than a partial one.
          decisions: status === 'ok' ? (tally.decisions.slice(0, MAX_PASS_DECISIONS) as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          finishedAt: new Date(),
        });
      },
    };
  }

  /** Drop runs past the retention window, at most once an hour. */
  private async pruneRuns(): Promise<void> {
    const t = Date.now();
    if (t - this.lastPrune < 3_600_000) return;
    this.lastPrune = t;
    await this.prisma.intelligenceRun.deleteMany({ where: { startedAt: { lt: new Date(t - RUN_RETENTION_MS) } } });
  }

  /**
   * One symbol's 5-minute candles from the live-feed bridge (env-configured
   * host; the symbol is URL-encoded). Null when unreachable, or when the bridge
   * names a fault: that is a failed read, not a stock without candles. 'busy' when the
   * fault is the rate limit of the whole account, so asking for the next symbol is no use.
   * 'credential' on an expired Dhan token. Public for the admin chart view
   * (M5 phase 2), which reads the same candles the scan reads. More `days` are
   * asked for outside the scan: an older trade, or the test of the institutional rules.
   */
  async fetchCandles(symbol: string, days: number = CANDLE_DAYS): Promise<Candle[] | 'credential' | 'busy' | null> {
    const url = `${this.market.bridgeBase()}/candles?symbol=${encodeURIComponent(symbol)}&interval=5m&days=${Math.min(90, Math.max(CANDLE_DAYS, Math.ceil(days)))}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(days > CANDLE_DAYS ? 3 * CANDLE_TIMEOUT_MS : CANDLE_TIMEOUT_MS) });
      if (!res.ok) return null;
      const body = await res.json();
      if (isCredentialFault(body)) return 'credential';
      const fault = (body as { fault?: unknown } | null)?.fault;
      if (fault === 'rate-limit') return 'busy';
      if (typeof fault === 'string') return null;
      return parseCandles(body);
    } catch {
      return null;
    }
  }

  private async scanOne(symbol: string, now: number, ctx: ScanContext): Promise<ScanOneResult | 'unavailable' | 'unreachable' | 'busy' | 'credential'> {
    const candles = await this.fetchCandles(symbol);
    const scannedAt = new Date(now);
    // Nothing is written: the last good evidence stays and ages into "stale".
    if (candles === 'credential') return 'credential';
    if (candles === null || candles === 'busy') {
      // A failed fetch (timeout, or the shared Dhan rate limit) is transient: a last good read
      // stays on the board and ages into "stale" by its own candle time. Only a symbol with no
      // good read is marked unreachable. Nothing is invented either way.
      if (!(await this.hasGoodRead(symbol))) await this.writeSnapshot(symbol, null, scannedAt, { unavailable: 'candles_unreachable' });
      return candles === 'busy' ? 'busy' : 'unreachable';
    }
    // The market stage keeps this session's candles, even when there are too few for a structure read.
    // NIFTY is kept too: the tide draws it beside the share of rising stocks. The stage itself lists stocks only.
    if (!ctx.contextOnly?.has(symbol) || symbol === 'NIFTY') await this.stage.store(symbol, candles, now);
    // The structure engine reads the same five days it always has; the context reads below use all eight.
    const out = analyseStructure(lastIstDays(candles, now, STRUCTURE_DAYS), now);
    if (!out.ok) {
      await this.writeSnapshot(symbol, null, scannedAt, { unavailable: out.reason });
      return 'unavailable';
    }
    const r = out.result;
    const stock = !ctx.contextOnly?.has(symbol);
    // Context from the same closed candles: relative volume and the 15-minute / 1-hour trend.
    const closed = closedCandles(candles, now);
    const rvol = stock ? relativeVolume(closed) : null;
    const tfs = higherTimeframes(closed);
    const sector = stock ? (ctx.sectorOf?.get(symbol) ?? null) : null;
    const sectorRead = sector ? (ctx.sectorReads?.get(sector) ?? null) : null;
    const context: Record<Side, SideContextVotes> = {
      bull: { sector: sectorAgreement('bull', sectorRead), timeframes: timeframeAgreement('bull', tfs), volume: volumeParticipation(rvol) },
      bear: { sector: sectorAgreement('bear', sectorRead), timeframes: timeframeAgreement('bear', tfs), volume: volumeParticipation(rvol) },
    };
    await this.writeZones(symbol, r.zones.slice(0, ZONES_PER_SYMBOL));
    await this.writeSnapshot(symbol, new Date(r.lastClosedAt), scannedAt, {
      closedCandles: r.closedCandles,
      vwap: r.vwap,
      bull: r.bull,
      bear: r.bear,
      // Milestone 5: chart markers, times and kinds only.
      events: r.events,
      // Context read with the structure (no prices): sector, relative volume, trend.
      meta: { sector, rvol, tf: { m15: tfs.m15.trend, h1: tfs.h1.trend }, rulesVersion: CONTEXT_RULES_VERSION },
      context,
    });
    const zoneSides = (['bull', 'bear'] as const).filter((s) => r[s].ob !== 'none');
    const outcome = {
      read: true,
      stock,
      zoneOrGap: r.bull.ob !== 'none' || r.bear.ob !== 'none' || r.bull.fvg === 'open' || r.bear.fvg === 'open',
      sweep: r.bull.sweep || r.bear.sweep,
      timeframesAgree: zoneSides.some((s) => context[s].timeframes?.result === 'pass'),
    };
    for (const read of this.readers) {
      try {
        await read({ symbol, closed, now, stock, marketOpen: ctx.marketOpen });
      } catch (err) {
        this.logger.warn(`${symbol}: another reader of the candles failed: ${(err as Error).message.split('\n')[0]}`);
      }
    }
    const fresh = stock && freshForRecords(r.lastClosedAt, now, ctx.marketOpen) ? { symbol, result: r, context } : null;
    return { result: r, stock, rvol, outcome, fresh };
  }

  /** True when the stored snapshot holds a read under the current rules. False when it cannot be read. */
  private async hasGoodRead(symbol: string): Promise<boolean> {
    try {
      const prev = await this.prisma.structureSnapshot.findUnique({ where: { symbol }, select: { lastClosedAt: true, ruleVersion: true } });
      return !!prev?.lastClosedAt && prev.ruleVersion === STRUCTURE_RULES_VERSION;
    } catch {
      return false;
    }
  }

  private async writeSnapshot(symbol: string, lastClosedAt: Date | null, scannedAt: Date, evidence: Record<string, unknown>) {
    const data = { ruleVersion: STRUCTURE_RULES_VERSION, lastClosedAt, scannedAt, evidence: evidence as Prisma.InputJsonValue };
    await this.prisma.structureSnapshot.upsert({ where: { symbol }, create: { symbol, ...data }, update: data });
  }

  /** Insert new zones as first seen (edges never change); move only status, touches and brokenAt. */
  private async writeZones(symbol: string, zones: Zone[]) {
    if (zones.length === 0) return;
    await this.prisma.structureZone.createMany({
      data: zones.map((z) => ({
        symbol,
        timeframe: '5m',
        kind: z.kind,
        top: new Prisma.Decimal(z.top.toFixed(4)),
        bottom: new Prisma.Decimal(z.bottom.toFixed(4)),
        formedAt: new Date(z.formedAt),
        ruleVersion: STRUCTURE_RULES_VERSION,
        status: z.status,
        touches: z.touches,
        brokenAt: z.brokenAt === null ? null : new Date(z.brokenAt),
      })),
      skipDuplicates: true,
    });
    // One read, then an update only where the lifecycle actually moved (no query per zone per scan).
    const stored = await this.prisma.structureZone.findMany({
      where: { symbol, timeframe: '5m', ruleVersion: STRUCTURE_RULES_VERSION, status: { not: 'broken' }, formedAt: { in: zones.map((z) => new Date(z.formedAt)) } },
      select: { id: true, kind: true, formedAt: true, status: true, touches: true },
    });
    for (const row of stored) {
      const z = zones.find((x) => x.kind === row.kind && x.formedAt === row.formedAt.getTime());
      if (!z || (z.status === row.status && z.touches === row.touches)) continue;
      await this.prisma.structureZone.update({
        where: { id: row.id },
        data: { status: z.status, touches: z.touches, brokenAt: z.brokenAt === null ? null : new Date(z.brokenAt) },
      });
    }
  }
}
