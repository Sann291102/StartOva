import { withEdge } from '@startova/ai-core';
import { ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ExecutionEvaluationOutcome, ExecutionIntentStatus, Prisma } from '@prisma/client';
import { LeaderElectionService } from '../common/leader-election';
import { omsLinkFailure } from '../connections/link-failure';
import { isTradingDay } from '../discipline/market-calendar';
import { orderErrorText } from '../common/order-error';
import { PrismaService } from '../prisma/prisma.service';
import { MarketPriceService } from '../sim/market-price.service';
import { OrderService, REDUCE_ONLY_REFUSED } from '../sim/order.service';
import { IntelligenceAccessService } from '../workstation/intelligence-access.service';
import { ExecutionAccountService } from './execution-account.service';
import { ExecutionControlService } from './execution-control.service';
import { computeDailyDrawdown, computeExposure } from './execution-drawdown';
import { modelPaperFill, reconcileFill } from './execution-fill';
import { assessFreshness } from './execution-freshness';
import { istParts } from './execution-identity';
import { OMS_REJECTED, SESSION_OPEN_MINUTE, SUBMISSION_RAISED, type PolicyCheck } from './execution-policy';
import { AUTOPILOT_SELF_GRANT, autopilotEnabled, autopilotEntryBlock, isAutopilotProfile } from './paper-autopilot';
import { PositionManagerService } from './position-manager.service';
import {
  ORPHAN_GRACE_MS,
  ORPHAN_LOOKBACK_MS,
  RECOVERY_CHECKS,
  carriedPastSession,
  decideOrphan,
  isWorkingOrder,
} from './zone-recovery';
import {
  DEFAULT_ACCOUNT_MAX_EXPOSURE_PCT,
  MAX_RECORD_CANDLE_AGE_MS,
  waitReason,
  ZONE_AGENT,
  ZONE_GATING_CHECKS,
  ZONE_R_MULTIPLE,
  ZONE_STRATEGY_ID,
  ZONE_STRATEGY_NAME,
  assessZoneEntry,
  evaluateZonePolicy,
  planZoneRisk,
  zoneIdempotencyKey,
  type RecordEntryCheck,
  type ZoneSide,
} from './zone-execution';

/**
 * The zone agent's executor (M4-B): stock-zone decisions on the EXISTING paper
 * execution engine.
 *
 * ## What it reuses, unchanged
 *
 * The paper OMS (`OrderService.placeOrder`: the same wallet, orders, fills,
 * positions and P&L a human uses), the kill switch (`ExecutionControlService`),
 * the account checks (`ExecutionAccountService`), the 2-second position
 * manager (stop, target, square-off, emergency exits), the outcome reconciler,
 * the journal and the evaluation ledger. It adds no second engine, wallet or
 * book.
 *
 * ## What it does not touch
 *
 * `PaperExecutionService.runProfile` and the Sentinel index-option loop. The
 * zone agent is in `NON_SCHEDULER_AGENTS`, so that loop never offers it a
 * profile, and it has its own market and agent lists, so the Sentinel lists
 * are not widened.
 *
 * ## Switches (all must be on for an entry)
 *
 *   1. `PAPER_EXECUTION_ENABLED=true` (the existing global switch; without it
 *      the position manager does not run either, so nothing could be managed);
 *   2. `ZONE_PAPER_EXECUTION=on` (default off; without it no timer exists);
 *   3. the zone profile's `enabled` (created disabled);
 *   4. no operator halt.
 *
 * ## Exits run even when entries cannot
 *
 * A record that becomes Invalidated closes its position on the next pass even
 * if the profile was disarmed or a halt is in force: disarming stops entries,
 * it never strands an open position (the same rule as the position manager).
 */

export const ZONE_EXECUTION_JOB = 'zone-paper-execution';

/** IST minute-of-day the equity session closes (15:30). */
const SESSION_CLOSE_MINUTE = 15 * 60 + 30;

/** At most this many candidate records are tried in one pass. */
const MAX_CANDIDATES_PER_PASS = 20;

/** At most this many record entries are read from one candle window (the scan writes only on change). */
const MAX_RECENT_RECORD_ROWS = 2000;

export function zonePaperExecutionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    (env.ZONE_PAPER_EXECUTION ?? 'off').trim().toLowerCase() === 'on' &&
    (env.PAPER_EXECUTION_ENABLED ?? 'false').trim().toLowerCase() === 'true'
  );
}

/** The platform MIS square-off sweep (SquareOffService): on unless exactly "false". */
export function squareOffSweepEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.SQUARE_OFF_SWEEP_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
}

/**
 * Entries need the zone switch AND the platform square-off sweep. The sweep is
 * the agent-independent backstop that closes MIS positions if the agent's own
 * exit path is down, so an autonomous agent never opens an MIS position
 * without it. Recovery and exits run either way.
 */
export function zoneEntriesAllowed(env: NodeJS.ProcessEnv = process.env): { allowed: boolean; reason: string } {
  if (!zonePaperExecutionEnabled(env)) {
    return { allowed: false, reason: 'The zone switch is off: recovery and exits only, no entries.' };
  }
  if (!squareOffSweepEnabled(env)) {
    return {
      allowed: false,
      reason: 'SQUARE_OFF_SWEEP_ENABLED=false: no MIS backstop, so recovery and exits only, no entries.',
    };
  }
  return { allowed: true, reason: '' };
}

function accountMaxExposurePct(): number {
  const raw = Number(process.env.ZONE_ACCOUNT_MAX_EXPOSURE_PCT);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_ACCOUNT_MAX_EXPOSURE_PCT;
}

export interface ZonePassResult {
  profileId: string;
  outcome: 'halted' | 'disabled' | 'market-closed' | 'ran' | 'refused';
  reason: string;
  exits: number;
  candidates: number;
  entries: { symbol: string; side: ZoneSide; outcome: string; intentId: string | null; reason: string }[];
  recovery: ZoneRecoverySummary;
}

/** What orphan recovery did on one pass. Zero everywhere is the normal case. */
export interface ZoneRecoverySummary {
  /** Held positions put under the position manager. */
  adopted: number;
  /** Filled-then-flat orders handed to the outcome reconciler to book. */
  booked: number;
  /** Unfilled remainders cancelled. */
  cancelled: number;
  /** Positions closed because they could not be managed or had no owner. */
  flattened: number;
  /** Positions closed because they outlived their MIS session. */
  carried: number;
}

function emptyRecovery(): ZoneRecoverySummary {
  return { adopted: 0, booked: 0, cancelled: 0, flattened: 0, carried: 0 };
}

type ZoneProfile = Prisma.ExecutionProfileGetPayload<Record<string, never>>;

interface CandidateRow {
  id: string;
  recordKey: string;
  seq: number;
  symbol: string;
  side: string;
  zoneId: string | null;
  state: string;
  summary: string;
  checks: Prisma.JsonValue;
  ruleVersion: string;
  candleAt: Date;
  scanAt: Date;
}

@Injectable()
export class ZoneExecutionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ZoneExecutionService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  /**
   * Candidate entries whose RECORDED checks already refuse them (not first
   * retest, a gating check failed). Those facts cannot change for that entry,
   * so they are logged once and then skipped. Per process and safe to lose: a
   * restart only means one more ledger row per entry.
   */
  private readonly settledRefusals = new Set<string>();

  /** The last pass per profile, for the console. In memory, like `agentState`. */
  private readonly lastPass = new Map<string, { at: Date; result: ZonePassResult }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrderService,
    private readonly marketPrice: MarketPriceService,
    private readonly accounts: ExecutionAccountService,
    private readonly positions: PositionManagerService,
    private readonly control: ExecutionControlService,
    private readonly leader: LeaderElectionService,
    /**
     * The customer's StartOva Intelligence access, re-read before every pass of
     * a customer autopilot profile (M5 phase 4). Optional only so the existing
     * DB specs can construct the service; when absent, autopilot entries are
     * refused (fail closed).
     */
    @Optional() private readonly intelligenceAccess?: IntelligenceAccessService,
  ) {}

  onModuleInit(): void {
    const paperOn = (process.env.PAPER_EXECUTION_ENABLED ?? 'false').trim().toLowerCase() === 'true';
    if (!paperOn) {
      this.logger.log(
        'zone paper execution is off (needs ZONE_PAPER_EXECUTION=on and PAPER_EXECUTION_ENABLED=true) — no timer started.',
      );
      return;
    }
    this.leader.register(ZONE_EXECUTION_JOB);
    const ms = Number(process.env.ZONE_PAPER_EXECUTION_TICK_MS ?? 30_000);
    this.timer = setInterval(() => void this.tick(), ms);
    this.timer.unref?.();
    // Reconcile soon after a restart rather than a full interval later: orphan
    // recovery runs first on every pass, so this is the post-restart check.
    this.bootTimer = setTimeout(() => void this.tick(), Math.min(ms, 10_000));
    this.bootTimer.unref?.();
    const gate = zoneEntriesAllowed();
    if (gate.allowed) {
      this.logger.log(`zone paper execution on — pass every ${ms}ms (entries still need an enabled zone profile).`);
    } else if (zonePaperExecutionEnabled()) {
      this.logger.warn(`zone paper execution entries BLOCKED: ${gate.reason} Pass every ${ms}ms.`);
    } else {
      this.logger.log(`zone paper execution entries are off (ZONE_PAPER_EXECUTION is not "on") — recovery and exits for zone positions still run every ${ms}ms.`);
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.bootTimer) clearTimeout(this.bootTimer);
    this.timer = null;
    this.bootTimer = null;
  }

  /** The last pass per profile, read-only. */
  state(profileId: string): { at: string; result: ZonePassResult } | null {
    const held = this.lastPass.get(profileId);
    return held ? { at: held.at.toISOString(), result: held.result } : null;
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (this.running || !this.leader.isLeader(ZONE_EXECUTION_JOB)) return;
    this.running = true;
    try {
      const profiles = await this.prisma.executionProfile.findMany({
        where: { agent: ZONE_AGENT, environment: 'PAPER' },
        select: { id: true, name: true, agent: true, accountScope: true, accountUserId: true },
      });
      for (const p of profiles) {
        try {
          const gate = await this.entryGate(p);
          await this.runZoneProfile(p.id, now, { entries: gate.allowed, entriesOffReason: gate.reason });
        } catch (err) {
          this.logger.error(`zone profile ${p.id} raised during its pass`, err as Error);
        }
      }
    } catch (err) {
      this.logger.warn(`zone pass failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * Whether this pass may enter. The platform switches first; a customer
   * autopilot profile (M5 phase 4) additionally needs PAPER_AUTOPILOT=on, the
   * customer's current Intelligence access and their agreement to the current
   * terms. Exits and recovery run either
   * way, so switching the autopilot off never strands an open position.
   */
  async entryGate(p: { name: string; agent: string; accountScope: string; accountUserId: string }): Promise<{ allowed: boolean; reason: string }> {
    const base = zoneEntriesAllowed();
    if (!base.allowed || !isAutopilotProfile(p)) return base;
    let access: { allowed: boolean; reason: string } = { allowed: false, reason: 'access check unavailable' };
    let consentCurrent = false;
    if (autopilotEnabled() && this.intelligenceAccess) {
      try {
        const d = await this.intelligenceAccess.decide(p.accountUserId);
        access = d.allowed && !d.agents ? { allowed: false, reason: 'gold_required' } : { allowed: d.allowed, reason: d.reason };
        if (access.allowed) {
          const u = await this.prisma.user.findUnique({ where: { id: p.accountUserId }, select: { agentPaperTradingGrantedBy: true } });
          consentCurrent = u?.agentPaperTradingGrantedBy === AUTOPILOT_SELF_GRANT;
        }
      } catch (err) {
        access = { allowed: false, reason: `access check failed: ${(err as Error).message}` };
      }
    }
    const block = autopilotEntryBlock({ enabled: autopilotEnabled(), access, consentCurrent });
    return block ? { allowed: false, reason: block } : base;
  }

  /**
   * One pass for one zone profile: orphan recovery, then exits for invalidated
   * records, then (only when `entries` is true) entries.
   */
  async runZoneProfile(profileId: string, now: Date = new Date(), opts: { entries?: boolean; entriesOffReason?: string } = {}): Promise<ZonePassResult> {
    const profile = await this.prisma.executionProfile.findUnique({ where: { id: profileId } });
    if (!profile) throw new NotFoundException(`No execution profile ${profileId}`);
    const result: ZonePassResult = { profileId, outcome: 'ran', reason: '', exits: 0, candidates: 0, entries: [], recovery: emptyRecovery() };
    const done = (outcome: ZonePassResult['outcome'], reason: string): ZonePassResult => {
      result.outcome = outcome;
      result.reason = reason;
      this.lastPass.set(profileId, { at: now, result });
      return result;
    };

    if (profile.agent !== ZONE_AGENT) return done('refused', `Profile agent is ${profile.agent}, not ${ZONE_AGENT}.`);

    // ---- 0. RECOVERY FIRST, whatever else is true --------------------------
    // Every agent order on the book must be owned by a managed position or be
    // closed. Runs on every pass, so the first pass after a restart reconciles.
    result.recovery = await this.recover(profile, now);

    // ---- 1. EXITS, whatever else is true -----------------------------------
    result.exits = await this.exitInvalidated(profile, now);
    if (opts.entries === false) {
      return done('disabled', opts.entriesOffReason || 'The zone switch is off: recovery and exits only, no entries.');
    }

    // ---- 2. The kill switch, then the profile's own switches ---------------
    const control = await this.control.state();
    if (control.entriesHalted) {
      this.ledger(profile, now, profile.symbol, ExecutionEvaluationOutcome.HALTED, 'Execution is halted by an operator. No new entries; open positions remain managed.', 'entries-halted', [], null);
      return done('halted', 'Execution is halted by an operator.');
    }
    if (!profile.enabled) return done('disabled', 'Profile is disabled.');
    if (profile.environment !== 'PAPER') return done('refused', `Refused: environment is "${profile.environment}", not PAPER.`);

    const { minuteOfDay } = istParts(now);
    const inSession = isTradingDay(now) && minuteOfDay >= SESSION_OPEN_MINUTE && minuteOfDay < SESSION_CLOSE_MINUTE;
    if (!inSession) return done('market-closed', isTradingDay(now) ? 'Outside the 09:15–15:30 IST session.' : 'Not an NSE trading day.');
    if (minuteOfDay >= profile.squareOffMinute) return done('market-closed', 'At or past the square-off minute; no new entries today.');

    // ---- 3. Candidates: records whose NEWEST entry is a fresh first retest ---
    //
    // The scanned F&O universe is the zone agent's market list, so only its
    // symbols are read. Every entry from the last candle window is read and
    // reduced to each record's newest entry: a row that has since been
    // superseded (invalidated, retest held) is not a candidate at all, and a
    // record this profile already acted on (any intent other than a policy
    // refusal) is skipped, so neither can crowd a fresh retest out of the
    // per-pass limit. tryEntry still re-checks all of this before an order.
    const snapshotSymbols = (await this.prisma.structureSnapshot.findMany({ select: { symbol: true } })).map((s) => s.symbol);
    const universe = snapshotSymbols.map((s) => s.toUpperCase());
    const recent = snapshotSymbols.length
      ? await this.prisma.decisionRecord.findMany({
          where: { symbol: { in: snapshotSymbols }, candleAt: { gte: new Date(now.getTime() - MAX_RECORD_CANDLE_AGE_MS) } },
          orderBy: [{ recordKey: 'asc' }, { seq: 'desc' }],
          take: MAX_RECENT_RECORD_ROWS,
          select: {
            id: true, recordKey: true, seq: true, symbol: true, side: true, zoneId: true, state: true, summary: true,
            checks: true, ruleVersion: true, candleAt: true, scanAt: true, createdAt: true,
          },
        })
      : [];
    const newestByKey = new Map<string, (typeof recent)[number]>();
    for (const r of recent) if (!newestByKey.has(r.recordKey)) newestByKey.set(r.recordKey, r);
    const retests = [...newestByKey.values()].filter((r) => r.state === 'retest_in_progress');
    const acted = retests.length
      ? new Set(
          (
            await this.prisma.executionIntent.findMany({
              where: {
                idempotencyKey: { in: retests.map((r) => zoneIdempotencyKey(profile.id, r.recordKey)) },
                status: { not: ExecutionIntentStatus.REJECTED },
              },
              select: { idempotencyKey: true },
            })
          ).map((i) => i.idempotencyKey),
        )
      : new Set<string>();
    const candidates = retests
      .filter((r) => !acted.has(zoneIdempotencyKey(profile.id, r.recordKey)))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, MAX_CANDIDATES_PER_PASS);
    result.candidates = candidates.length;
    if (candidates.length === 0) {
      this.ledger(profile, now, profile.symbol, ExecutionEvaluationOutcome.WAIT, waitReason(recent.length), null, [], null);
      return done('ran', 'No candidate this pass.');
    }

    for (const row of candidates) {
      const key = `${row.recordKey}#${row.seq}`;
      if (this.settledRefusals.has(key)) continue;
      const entry = await this.tryEntry(profile, row, universe, now);
      result.entries.push(entry);
    }
    return done('ran', `${result.entries.length} candidate(s) assessed.`);
  }

  // ======================================================================
  // ORPHAN RECOVERY
  // ======================================================================

  /**
   * Reconcile this profile's orders, fills and positions. Never opens anything.
   *
   * An order belongs to a decision ONLY through the link the OMS writes in the
   * same transaction that creates the order (`Order.executionIntentId`, unique).
   * Recovery never attaches an order to a decision by matching symbol, side,
   * quantity or time: an agent order without that link is not adopted by any
   * decision, and the position it left is handled by step 3 instead.
   *
   *   1. adopt: an intent whose order filled but has no managed position gets
   *      one (or is flattened / booked / abandoned, see `decideOrphan`). An
   *      unfilled remainder is cancelled first. `ExecutionPosition.intentId` is
   *      unique, so adoption cannot run twice for one intent.
   *   2. unowned: any open MIS equity position on this SYSTEM_PAPER account
   *      that no managed position owns is closed.
   *   3. carried: a zone position opened on an earlier IST day is closed at the
   *      first in-session pass (the API was down at its square-off).
   *
   * The institutional traders recover their own profiles through this same code.
   * Their option intents keep their contract, option type and premium target; a
   * zone intent has none of those, so nothing changes for it.
   */
  async recover(profile: ZoneProfile, now: Date): Promise<ZoneRecoverySummary> {
    const summary = emptyRecovery();
    const steps: [string, () => Promise<void>][] = [
      ['adopt', () => this.adoptUnmanaged(profile, now, summary)],
      ['unowned', () => this.flattenUnowned(profile, now, summary)],
      ['carried', () => this.exitCarriedOver(profile, now, summary)],
    ];
    for (const [name, step] of steps) {
      try {
        await step();
      } catch (err) {
        // One failing step must not stop the others or the pass's exits.
        this.logger.error(`${profile.name}: orphan recovery step "${name}" raised — ${(err as Error).message}`);
      }
    }
    const acted = summary.adopted + summary.booked + summary.cancelled + summary.flattened + summary.carried;
    if (acted > 0) {
      this.logger.warn(`${profile.name}: orphan recovery ${JSON.stringify(summary)}`);
    }
    return summary;
  }

  private async adoptUnmanaged(profile: ZoneProfile, now: Date, summary: ZoneRecoverySummary): Promise<void> {
    const intents = await this.prisma.executionIntent.findMany({
      where: {
        profileId: profile.id,
        position: { is: null },
        status: { notIn: [ExecutionIntentStatus.CLOSED, ExecutionIntentStatus.REJECTED] },
        decidedAt: { gte: new Date(now.getTime() - ORPHAN_LOOKBACK_MS) },
        order: { is: { OR: [{ filledQuantity: { gt: 0 } }, { status: { in: ['PENDING', 'OPEN', 'TRIGGER_PENDING', 'PARTIALLY_FILLED'] } }] } },
      },
      select: {
        id: true, side: true, symbol: true, contractSymbol: true, optionType: true, targetPrice: true, status: true, decidedAt: true, stopPrice: true, decisionRecordSeq: true,
        order: { select: { id: true, status: true, quantity: true, filledQuantity: true, avgFillPrice: true, charges: true, instrumentId: true, productType: true, updatedAt: true } },
        outcome: { select: { id: true } },
      },
      take: 50,
    });
    for (const intent of intents) {
      const order = intent.order!;
      // Abandoned last pass and nothing working any more: nothing to do.
      if (intent.status === ExecutionIntentStatus.FAILED && !(order.filledQuantity > 0) && !isWorkingOrder(order.status)) continue;
      const oms = await this.prisma.position.findUnique({
        where: { userId_instrumentId_productType: { userId: profile.accountUserId, instrumentId: order.instrumentId, productType: order.productType } },
        select: { quantity: true },
      });
      // Shares other decisions already manage on this instrument are theirs.
      const others = await this.prisma.executionPosition.findMany({
        where: { userId: profile.accountUserId, instrumentId: order.instrumentId, state: { in: ['OPEN', 'EXITING'] }, intentId: { not: intent.id } },
        select: { quantity: true },
      });
      const action = decideOrphan({
        side: intent.side,
        orderStatus: order.status,
        orderQuantity: order.quantity,
        filledQuantity: order.filledQuantity,
        omsQuantity: oms?.quantity ?? 0,
        managedQuantity: others.reduce((sum, o) => sum + o.quantity, 0),
        hasStop: intent.stopPrice != null,
        ageMs: now.getTime() - intent.decidedAt.getTime(),
      });
      if (action.kind === 'wait') continue;

      if (action.cancelRemainder) {
        try {
          await this.orders.cancelOrder(profile.accountUserId, order.id);
          summary.cancelled++;
        } catch (err) {
          this.logger.warn(`${profile.name}: could not cancel the remainder of order ${order.id} — ${(err as Error).message}`);
        }
      }

      if (action.kind === 'abandon') {
        const res = await this.prisma.executionIntent.updateMany({
          where: { id: intent.id, status: { not: ExecutionIntentStatus.FAILED } },
          data: { status: ExecutionIntentStatus.FAILED, rejectReason: `Recovered: ${action.reason}`, rejectCheckId: RECOVERY_CHECKS.abandoned },
        });
        if (res.count === 1) {
          this.ledger(profile, now, intent.symbol, ExecutionEvaluationOutcome.FAILED, `Recovered: ${action.reason}`, RECOVERY_CHECKS.abandoned, [], intent.id);
        }
        continue;
      }

      const entryPrice = Number(order.avgFillPrice);
      const entryAt = order.updatedAt;
      // The outcome row is what the reconciler books against; FILLED is the
      // status it closes from once the OMS position is flat.
      const bookEntry = async (tx: Prisma.TransactionClient, quantity: number) => {
        await tx.executionIntent.update({ where: { id: intent.id }, data: { status: ExecutionIntentStatus.FILLED } });
        await tx.executionOutcome.upsert({
          where: { intentId: intent.id },
          create: { intentId: intent.id, entryPrice, quantity, realizedPnl: 0, charges: order.charges ?? 0, result: 'OPEN', exitReason: 'PENDING', entryAt },
          update: {},
        });
      };

      if (action.kind === 'book-closed') {
        await this.prisma.$transaction((tx) => bookEntry(tx, order.filledQuantity));
        summary.booked++;
        this.ledger(profile, now, intent.symbol, ExecutionEvaluationOutcome.FILLED, `Recovered: ${action.reason}`, RECOVERY_CHECKS.booked, [], intent.id);
        continue;
      }

      if (action.kind === 'flatten') {
        await this.prisma.$transaction((tx) => bookEntry(tx, action.quantity));
        if (await this.closeAsAgent(profile, intent.contractSymbol, intent.side === 'BUY' ? 'SELL' : 'BUY', action.quantity, intent.id)) summary.flattened++;
        this.ledger(profile, now, intent.symbol, ExecutionEvaluationOutcome.FAILED, `Recovered: ${action.reason}`, RECOVERY_CHECKS.flattened, [], intent.id);
        continue;
      }

      // adopt
      const bull = intent.side === 'BUY';
      const stopPrice = Number(intent.stopPrice);
      const distance = bull ? entryPrice - stopPrice : stopPrice - entryPrice;
      const target = intent.optionType && intent.targetPrice != null
        ? Number(intent.targetPrice)
        : round2(bull ? entryPrice + ZONE_R_MULTIPLE * distance : entryPrice - ZONE_R_MULTIPLE * distance);
      try {
        await this.prisma.$transaction(async (tx) => {
          await bookEntry(tx, action.quantity);
          await tx.executionPosition.create({
            data: {
              intentId: intent.id,
              profileId: profile.id,
              userId: profile.accountUserId,
              instrumentId: order.instrumentId,
              contractSymbol: intent.contractSymbol,
              productType: order.productType,
              symbol: intent.symbol,
              optionType: intent.optionType,
              state: 'OPEN',
              quantity: action.quantity,
              initialQuantity: action.quantity,
              entryPrice,
              entryAt,
              stopPrice,
              targetPrice: bull ? target : Math.max(0.05, target),
              highWaterPrice: entryPrice,
              lowWaterPrice: entryPrice,
              lastPrice: entryPrice,
              lastPriceAt: now,
              unrealizedPnl: 0,
            },
          });
        });
        summary.adopted++;
        this.ledger(profile, now, intent.symbol, ExecutionEvaluationOutcome.FILLED, `Recovered ownership: ${action.reason}`, RECOVERY_CHECKS.adopted, [], intent.id);
      } catch (err) {
        // P2002: another pass adopted it first. Nothing to do.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      }
    }
  }

  private async flattenUnowned(profile: ZoneProfile, now: Date, summary: ZoneRecoverySummary): Promise<void> {
    // Only on an account no person uses: a person's own MIS position is theirs
    // to manage (and the platform sweep's), never the agent's.
    if (profile.accountScope !== 'SYSTEM_PAPER') return;
    const [open, owned] = await Promise.all([
      this.prisma.position.findMany({
        where: {
          userId: profile.accountUserId,
          productType: 'MIS',
          quantity: { not: 0 },
          instrument: { type: 'EQUITY' },
          updatedAt: { lte: new Date(now.getTime() - ORPHAN_GRACE_MS) },
        },
        select: { instrumentId: true, quantity: true, instrument: { select: { symbol: true } } },
        take: 100,
      }),
      this.prisma.executionPosition.findMany({
        where: { userId: profile.accountUserId, state: { in: ['OPEN', 'EXITING'] } },
        select: { instrumentId: true },
      }),
    ]);
    const managed = new Set(owned.map((o) => o.instrumentId));
    for (const p of open) {
      if (managed.has(p.instrumentId)) continue;
      const symbol = p.instrument.symbol;
      this.logger.error(`${profile.name}: open MIS position ${p.quantity} ${symbol} has no managed owner — closing it.`);
      // Reduce-only: if the square-off sweep (or anything else) closed it first, nothing is placed.
      if (!(await this.closeAsAgent(profile, symbol, p.quantity > 0 ? 'SELL' : 'BUY', Math.abs(p.quantity), null))) continue;
      summary.flattened++;
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.FAILED, `Recovered: open MIS position ${p.quantity} ${symbol} had no managed owner and was closed.`, RECOVERY_CHECKS.unowned, [], null);
    }
  }

  private async exitCarriedOver(profile: ZoneProfile, now: Date, summary: ZoneRecoverySummary): Promise<void> {
    const { minuteOfDay } = istParts(now);
    if (!isTradingDay(now) || minuteOfDay < SESSION_OPEN_MINUTE) return;
    const open = await this.prisma.executionPosition.findMany({
      where: { profileId: profile.id, state: 'OPEN', productType: 'MIS' },
      select: { id: true, symbol: true, intentId: true, intent: { select: { decidedAt: true } } },
    });
    for (const p of open) {
      // The decision's day on the pass's own clock: an MIS entry belongs to the
      // session it was decided in.
      if (!carriedPastSession(p.intent.decidedAt, now)) continue;
      const done = await this.positions.requestExit(
        p.id,
        'SQUARE_OFF',
        'carried-over: this MIS position outlived its session (the API was not running at its square-off), so it is closed at the first pass of the next session.',
        now,
      );
      if (!done) continue;
      summary.carried++;
      this.ledger(
        profile,
        now,
        p.symbol,
        ExecutionEvaluationOutcome.FAILED,
        `Recovered: MIS position decided ${p.intent.decidedAt.toISOString()} was still open in a later session (the API was not running at its square-off); squared off at this session's first pass.`,
        RECOVERY_CHECKS.carried,
        [],
        p.intentId,
      );
    }
  }

  /**
   * Close a quantity at market as the agent's own act. Never opens: the order
   * is reduce-only (the OMS locks the position row and refuses an order that
   * would not purely reduce it), and the exit link is written in the order's
   * own transaction. Returns false when someone else closed it first.
   */
  private async closeAsAgent(profile: ZoneProfile, symbol: string, side: 'BUY' | 'SELL', quantity: number, exitOfIntentId: string | null): Promise<boolean> {
    try {
      await withEdge('api.zone-execution->api.paper-oms', () => this.orders.placeOrder(profile.accountUserId, {
        symbol, side, type: 'MARKET', quantity, productType: 'MIS', placedByAgent: profile.agent, reduceOnly: true,
        ...(exitOfIntentId ? { exitOfIntentId } : {}),
      }), { isLinkFailure: omsLinkFailure });
      return true;
    } catch (err) {
      if (err instanceof ConflictException && err.message === REDUCE_ONLY_REFUSED) {
        this.logger.log(`${profile.name}: ${symbol} was already closed by another path; nothing placed.`);
        return false;
      }
      throw err;
    }
  }

  /**
   * Close open zone positions whose evidence record has become Invalidated.
   * Returns how many this pass closed.
   */
  private async exitInvalidated(profile: ZoneProfile, now: Date): Promise<number> {
    const open = await this.prisma.executionPosition.findMany({
      where: { profileId: profile.id, state: 'OPEN' },
      select: { id: true, symbol: true, intent: { select: { decisionRecordId: true } } },
    });
    let closed = 0;
    for (const position of open) {
      const recordId = position.intent.decisionRecordId;
      if (!recordId) continue;
      const opened = await this.prisma.decisionRecord.findUnique({ where: { id: recordId }, select: { recordKey: true } });
      if (!opened) continue;
      const newest = await this.prisma.decisionRecord.findFirst({
        where: { recordKey: opened.recordKey },
        orderBy: { seq: 'desc' },
        select: { seq: true, state: true, reasonCode: true, summary: true },
      });
      if (!newest || newest.state !== 'invalidated') continue;
      const detail = `thesis-invalidated: evidence record entry #${newest.seq} (${newest.reasonCode}): ${newest.summary}`;
      try {
        if (await this.positions.requestExit(position.id, 'INVALIDATED', detail, now)) closed++;
      } catch (err) {
        this.logger.error(`${profile.name}: invalidation exit failed for ${position.symbol}`, err as Error);
      }
    }
    return closed;
  }

  /** Revalidate one candidate against live data and, if everything holds, trade it. */
  private async tryEntry(
    profile: ZoneProfile,
    row: CandidateRow,
    universe: string[],
    now: Date,
  ): Promise<ZonePassResult['entries'][number]> {
    const side: ZoneSide = row.side === 'bear' ? 'bear' : 'bull';
    const symbol = row.symbol.toUpperCase();
    const out = (outcome: string, reason: string, intentId: string | null = null) => ({ symbol, side, outcome, intentId, reason });

    // ---- Account: scope, consent, PAPER, and the zone agent's own lists ----
    const auth = await this.accounts.authorize(
      { environment: profile.environment, accountScope: profile.accountScope, accountUserId: profile.accountUserId, symbol, agent: profile.agent },
      { allowedSymbols: universe, allowedAgents: [ZONE_AGENT] },
    );
    if (!auth.authorized) {
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.UNAUTHORIZED, auth.reason ?? 'Account authorization failed.', auth.checks.find((c) => !c.passed)?.id ?? null, auth.checks, null);
      return out('unauthorized', auth.reason ?? 'Account authorization failed.');
    }

    // ---- Revalidate the evidence and the live market -----------------------
    const [newest, earlier, zone] = await Promise.all([
      this.prisma.decisionRecord.findFirst({ where: { recordKey: row.recordKey }, orderBy: { seq: 'desc' }, select: { seq: true, state: true } }),
      this.prisma.decisionRecord.findFirst({ where: { recordKey: row.recordKey, seq: { lt: row.seq }, state: 'retest_in_progress' }, select: { id: true } }),
      row.zoneId ? this.prisma.structureZone.findUnique({ where: { id: row.zoneId } }) : Promise.resolve(null),
    ]);
    const quote = await this.marketPrice
      .liveQuotes([symbol], now)
      .then((q) => q[0] ?? null)
      .catch(() => null);
    const feed = await this.marketPrice.feedFreshness();
    const freshness = assessFreshness({ now, quotedAt: feed.quotedAt, marketOpen: feed.marketOpen, maxQuoteAgeMs: profile.maxQuoteAgeMs });
    const feedCheck = freshness.checks.find((c) => c.id === 'quote-age');

    const entryChecks = Array.isArray(row.checks) ? (row.checks as unknown as RecordEntryCheck[]) : [];
    const assessment = assessZoneEntry({
      now,
      side,
      entry: { seq: row.seq, state: row.state, candleAt: row.candleAt, checks: entryChecks },
      newest: newest ?? { seq: row.seq, state: row.state },
      earlierRetest: earlier != null,
      zone: zone ? { kind: zone.kind, top: Number(zone.top), bottom: Number(zone.bottom), status: zone.status, brokenAt: zone.brokenAt } : null,
      quote: quote ? { ltp: quote.ltp, bid: quote.bid, ask: quote.ask, updatedAt: quote.updatedAt, marketOpen: quote.marketOpen } : null,
      maxQuoteAgeMs: profile.maxQuoteAgeMs,
      feedFresh: feedCheck?.passed ?? false,
      feedDetail: feedCheck?.detail ?? 'Feed freshness could not be read.',
    });
    if (!assessment.ok) {
      // A refusal on the entry's RECORDED facts cannot change; remember it so
      // it is logged once, not every 30 seconds for the next twelve minutes.
      const settled = assessment.failedCheckId === 'record-first-retest' || (assessment.failedCheckId ?? '').startsWith('record-check-');
      if (settled) this.settledRefusals.add(`${row.recordKey}#${row.seq}`);
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.REJECTED, assessment.reason ?? 'Entry did not revalidate.', assessment.failedCheckId, assessment.checks, null);
      return out('not-valid-now', assessment.reason ?? 'Entry did not revalidate.');
    }
    // Both are non-null once the assessment passed (it checks them).
    const z = zone!;
    const q = quote!;

    // ---- The instrument: the stock itself, NSE cash ------------------------
    let instrument;
    try {
      instrument = await this.marketPrice.resolveInstrument(symbol);
    } catch (err) {
      const message = (err as Error).message;
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.FAILED, `${symbol} could not be resolved: ${message}`, 'instrument-unresolvable', assessment.checks, null);
      return out('failed', `${symbol} could not be resolved: ${message}`);
    }
    if (instrument.type !== 'EQUITY') {
      const reason = `${symbol} resolved to ${instrument.type}, not a cash equity; the zone agent trades NSE cash only.`;
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.REJECTED, reason, 'instrument-unresolvable', assessment.checks, null);
      return out('rejected', reason);
    }
    const lotSize = Math.max(1, instrument.lotSize);

    // ---- Levels and size ---------------------------------------------------
    const orderSide = side === 'bull' ? ('BUY' as const) : ('SELL' as const);
    // Never negative: a quote stamped slightly ahead of this clock is skew (see MAX_QUOTE_CLOCK_SKEW_MS).
    const quoteAgeMs = q.updatedAt ? Math.max(0, now.getTime() - q.updatedAt.getTime()) : null;
    const fillAt = (quantity: number) =>
      modelPaperFill({ side: orderSide, ltp: q.ltp, bid: q.bid, ask: q.ask, quantity, quoteAgeMs, marketOpen: q.marketOpen, orderType: 'MARKET' });
    const facts = await this.gatherFacts(profile, instrument.id, now);
    const plan = planZoneRisk({
      side,
      entryPrice: fillAt(lotSize).fillPrice,
      zoneTop: Number(z.top),
      zoneBottom: Number(z.bottom),
      walletEquity: facts.walletEquity,
      capitalAllocationPct: Number(profile.capitalAllocationPct),
      riskPerTradePct: Number(profile.riskPerTradePct),
    });
    const quantity = plan.ok ? Math.floor(plan.quantity / lotSize) * lotSize : 0;
    const sizedFill = fillAt(Math.max(quantity, lotSize));
    const estimatedCost = sizedFill.fillPrice * quantity;

    const policy = evaluateZonePolicy({
      enabled: profile.enabled,
      environment: profile.environment,
      minuteOfDay: istParts(now).minuteOfDay,
      marketOpen: q.marketOpen,
      squareOffMinute: profile.squareOffMinute,
      maxOpenPositions: profile.maxOpenPositions,
      maxOrdersPerDay: profile.maxOrdersPerDay,
      maxLossPerDay: Number(profile.maxLossPerDay),
      openPositions: facts.profileOpenPositions,
      ordersToday: facts.ordersToday,
      realizedPnlToday: facts.realizedPnlToday,
      drawdown: computeDailyDrawdown(facts.tradesToday, facts.walletEquity - facts.realizedPnlToday),
      maxDrawdownPct: profile.maxDrawdownPct == null ? null : Number(profile.maxDrawdownPct),
      exposure: computeExposure({ openPremiumAtRisk: facts.profileOpenNotional, proposedCost: estimatedCost, walletEquity: facts.walletEquity }),
      maxPortfolioExposurePct: profile.maxPortfolioExposurePct == null ? null : Number(profile.maxPortfolioExposurePct),
      accountExposure: computeExposure({ openPremiumAtRisk: facts.accountOpenNotional, proposedCost: estimatedCost, walletEquity: facts.walletEquity }),
      accountMaxExposurePct: accountMaxExposurePct(),
      symbolOpenOnAccount: facts.symbolOpenOnAccount,
      riskPlanOk: plan.ok && quantity > 0,
      riskPlanReason: plan.ok ? (quantity > 0 ? null : `The planned size is under one lot of ${lotSize}.`) : plan.reason,
      riskPlanCheckId: plan.ok ? (quantity > 0 ? null : 'risk-budget') : plan.failedCheckId,
      estimatedCost,
      availableCash: facts.availableCash,
    });
    const gates: PolicyCheck[] = [...assessment.checks, ...policy.checks];

    // ---- Claim the decision's identity: one trade per record ---------------
    const created = await this.createIntent({
      profile, row, side, orderSide, symbol, quantity, lotSize, ltp: q.ltp, plan, sizedFill, policy, gates, entryChecks, now,
    });
    if (created.duplicate) {
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.DUPLICATE, 'This record was already acted on; no second order.', null, gates, created.id);
      return out('duplicate', 'This record was already acted on.', created.id);
    }
    if (!policy.allowed) {
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.REJECTED, policy.reason ?? 'Rejected by policy.', policy.failedCheckId, gates, created.id);
      return out('rejected', policy.reason ?? 'Rejected by policy.', created.id);
    }

    // ---- Submit through the EXISTING paper OMS -----------------------------
    try {
      const order = await withEdge('api.zone-execution->api.paper-oms', () => this.orders.placeOrder(profile.accountUserId, {
        symbol,
        side: orderSide,
        type: 'MARKET',
        quantity,
        productType: 'MIS',
        placedByAgent: profile.agent,
        // Linked in the OMS's own transaction: the order cannot exist without
        // its intent, and a second order for this intent is refused by the
        // unique key. Recovery relies on this link.
        executionIntentId: created.id,
      }), { isLinkFailure: omsLinkFailure });

      const filled = order.status === 'FILLED';
      const omsRejected = order.status === 'REJECTED';
      await this.prisma.$transaction(async (tx) => {
        await tx.order.update({ where: { id: order.id }, data: { executionIntentId: created.id } });
        await tx.executionIntent.update({
          where: { id: created.id },
          data: {
            status: omsRejected ? ExecutionIntentStatus.FAILED : filled ? ExecutionIntentStatus.FILLED : ExecutionIntentStatus.SUBMITTED,
            submittedAt: new Date(),
            fillModel: { ...sizedFill, reconciliation: reconcileFill(sizedFill, order.avgFillPrice ? Number(order.avgFillPrice) : null) } as unknown as Prisma.InputJsonValue,
            ...(omsRejected ? { rejectReason: `OMS rejected the order: ${order.rejectReason ?? 'no reason given'}`, rejectCheckId: OMS_REJECTED } : {}),
          },
        });
        if (filled && order.avgFillPrice) {
          const entryPrice = Number(order.avgFillPrice);
          // The stop stays the STRUCTURAL level; the target is re-measured from
          // the price actually paid, so the 3R is against the money at risk.
          const stopPrice = plan.stopPrice;
          const distance = side === 'bull' ? entryPrice - stopPrice : stopPrice - entryPrice;
          const targetPrice = round2(side === 'bull' ? entryPrice + ZONE_R_MULTIPLE * distance : entryPrice - ZONE_R_MULTIPLE * distance);
          await tx.executionOutcome.create({
            data: {
              intentId: created.id, entryPrice, quantity: order.filledQuantity, realizedPnl: 0,
              charges: order.charges ?? 0, result: 'OPEN', exitReason: 'PENDING', entryAt: new Date(),
            },
          });
          await tx.executionPosition.create({
            data: {
              intentId: created.id,
              profileId: profile.id,
              userId: profile.accountUserId,
              instrumentId: instrument.id,
              contractSymbol: symbol,
              productType: 'MIS',
              symbol,
              optionType: null,
              state: 'OPEN',
              quantity: order.filledQuantity,
              initialQuantity: order.filledQuantity,
              entryPrice,
              entryAt: new Date(),
              stopPrice,
              targetPrice: side === 'bear' ? Math.max(0.05, targetPrice) : targetPrice,
              highWaterPrice: entryPrice,
              lowWaterPrice: entryPrice,
              lastPrice: entryPrice,
              lastPriceAt: new Date(),
              unrealizedPnl: 0,
            },
          });
        }
      });

      const reason = omsRejected
        ? `OMS rejected the order: ${order.rejectReason ?? 'no reason given'}`
        : `${order.status} — ${orderSide} ${quantity} ${symbol} MIS; stop ${plan.stopPrice}, target ${plan.targetPrice}.`;
      this.ledger(profile, now, symbol, omsRejected ? ExecutionEvaluationOutcome.FAILED : filled ? ExecutionEvaluationOutcome.FILLED : ExecutionEvaluationOutcome.SUBMITTED, reason, omsRejected ? OMS_REJECTED : null, gates, created.id);
      this.logger.log(`${profile.name}: ${reason} (intent ${created.id}, record ${row.recordKey} #${row.seq})`);
      return out(omsRejected ? 'failed' : 'executed', reason, created.id);
    } catch (err) {
      const message = orderErrorText(err);
      await this.prisma.executionIntent.update({
        where: { id: created.id },
        data: { status: ExecutionIntentStatus.FAILED, rejectReason: `Submission raised: ${message}`, rejectCheckId: SUBMISSION_RAISED },
      });
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.FAILED, `Submission raised: ${message}`, SUBMISSION_RAISED, gates, created.id);
      this.logger.error(`${profile.name}: submission failed for ${symbol} — ${message}`);
      return out('failed', `Submission raised: ${message}`, created.id);
    }
  }

  /**
   * The facts the limits are decided against, from the EXISTING tables only.
   *
   * Profile-scoped: open positions, orders today, this agent's notional.
   * ACCOUNT-scoped, across every agent and the account holder: realized P&L
   * and the day's trades (loss limit, drawdown), every agent's open notional
   * (account exposure), and whether this stock is already held (an MIS
   * position is one row per account, instrument and product, so two agents on
   * one stock would net against each other).
   */
  async gatherFacts(profile: ZoneProfile, instrumentId: string, now: Date) {
    const dayStart = new Date(`${istParts(now).dayKey}T00:00:00+05:30`);
    const userId = profile.accountUserId;
    const [profileOpen, ordersToday, trades, wallet, accountOpen, omsPosition] = await Promise.all([
      this.prisma.executionPosition.findMany({ where: { profileId: profile.id, state: { in: ['OPEN', 'EXITING'] } }, select: { entryPrice: true, quantity: true } }),
      this.prisma.executionIntent.count({ where: { profileId: profile.id, decidedAt: { gte: dayStart }, status: { in: ['SUBMITTED', 'FILLED', 'CLOSED'] } } }),
      this.prisma.trade.findMany({ where: { userId, executedAt: { gte: dayStart } }, select: { executedAt: true, realizedPnl: true }, orderBy: { executedAt: 'asc' } }),
      this.prisma.paperWallet.findUnique({ where: { userId }, select: { cashBalance: true, marginUsed: true } }),
      this.prisma.executionPosition.findMany({ where: { userId, state: { in: ['OPEN', 'EXITING'] } }, select: { entryPrice: true, quantity: true } }),
      this.prisma.position.findFirst({ where: { userId, instrumentId, quantity: { not: 0 } }, select: { id: true } }),
    ]);
    const notional = (rows: { entryPrice: Prisma.Decimal; quantity: number }[]) => rows.reduce((s, p) => s + Number(p.entryPrice) * p.quantity, 0);
    const realizedPnlToday = trades.reduce((s, t) => s + Number(t.realizedPnl ?? 0), 0);
    return {
      profileOpenPositions: profileOpen.length,
      profileOpenNotional: notional(profileOpen),
      accountOpenNotional: notional(accountOpen),
      symbolOpenOnAccount: omsPosition != null,
      ordersToday,
      realizedPnlToday,
      tradesToday: trades.map((t) => ({ executedAt: t.executedAt, realizedPnl: Number(t.realizedPnl ?? 0) })),
      // A wallet not yet created is the standard starting balance, exactly as
      // `OrderService.ensureWallet` would create it (same rule as Path A).
      availableCash: wallet ? Number(wallet.cashBalance) : 1_000_000,
      walletEquity: wallet ? Number(wallet.cashBalance) + Number(wallet.marginUsed) : 1_000_000,
    };
  }

  /**
   * Insert the intent, claiming the record's idempotency key. A unique
   * violation means the record was already acted on; a REJECTED or FAILED
   * intent with no order is re-claimed (its refusal was about state that
   * moves), anything else is a genuine duplicate. Same rule as Path A.
   */
  private async createIntent(a: {
    profile: ZoneProfile;
    row: CandidateRow;
    side: ZoneSide;
    orderSide: 'BUY' | 'SELL';
    symbol: string;
    quantity: number;
    lotSize: number;
    ltp: number;
    plan: ReturnType<typeof planZoneRisk>;
    sizedFill: ReturnType<typeof modelPaperFill>;
    policy: ReturnType<typeof evaluateZonePolicy>;
    gates: PolicyCheck[];
    entryChecks: RecordEntryCheck[];
    now: Date;
  }): Promise<{ id: string; duplicate: boolean }> {
    const key = zoneIdempotencyKey(a.profile.id, a.row.recordKey);
    const status = a.policy.allowed ? ExecutionIntentStatus.PROPOSED : ExecutionIntentStatus.REJECTED;
    const decision = {
      status,
      decidedAt: a.now,
      underlyingSpot: a.ltp,
      quantity: a.quantity,
      lots: Math.max(0, Math.floor(a.quantity / a.lotSize)),
      walletEquity: a.plan.walletEquity,
      allocatedCapital: a.plan.allocatedCapital,
      riskBudget: a.plan.riskAtStop,
      rewardTarget: a.plan.rewardAtTarget,
      plannedEntryPrice: a.plan.entryPrice,
      stopPrice: a.plan.ok ? a.plan.stopPrice : null,
      targetPrice: a.plan.ok ? a.plan.targetPrice : null,
      riskPlan: a.plan as unknown as Prisma.InputJsonValue,
      fillModel: a.sizedFill as unknown as Prisma.InputJsonValue,
      rejectReason: a.policy.allowed ? null : a.policy.reason,
      rejectCheckId: a.policy.allowed ? null : a.policy.failedCheckId,
      marketSnapshot: { policyChecks: a.gates, recordSummary: a.row.summary, recordScanAt: a.row.scanAt.toISOString() } as unknown as Prisma.InputJsonValue,
      // Every check on the record entry, the gating ones and the rest, so the
      // outcome statistics can later ask which of them mattered.
      evidence: { recordChecks: a.entryChecks, gating: ZONE_GATING_CHECKS } as unknown as Prisma.InputJsonValue,
      confirmations: a.gates as unknown as Prisma.InputJsonValue,
      dataQuality: { recordCandleAt: a.row.candleAt.toISOString(), ruleVersion: a.row.ruleVersion } as unknown as Prisma.InputJsonValue,
    };
    try {
      const intent = await this.prisma.executionIntent.create({
        data: {
          ...decision,
          profileId: a.profile.id,
          idempotencyKey: key,
          environment: 'PAPER',
          agent: a.profile.agent,
          strategyId: ZONE_STRATEGY_ID,
          strategyName: ZONE_STRATEGY_NAME,
          // The rule version the record was written under: retuning the
          // structure rules starts a fresh sample, as for Sentinel strategies.
          strategyVersion: a.row.ruleVersion,
          symbol: a.symbol,
          side: a.orderSide,
          instrumentKind: 'EQUITY',
          optionType: null,
          strike: null,
          expiry: null,
          bias: a.side === 'bull' ? 'bullish' : 'bearish',
          contractSymbol: a.symbol,
          productType: 'MIS',
          orderType: 'MARKET',
          // No confidence model: null, never a placeholder number.
          confidence: null,
          rationale: [a.row.summary],
          decisionRecordId: a.row.id,
          decisionRecordSeq: a.row.seq,
        },
        select: { id: true },
      });
      return { id: intent.id, duplicate: false };
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      const existing = await this.prisma.executionIntent.findUnique({
        where: { idempotencyKey: key },
        select: { id: true, status: true, order: { select: { id: true } } },
      });
      if (!existing) throw err;
      // Only a decision that was never submitted may be claimed again: a policy
      // refusal (REJECTED, no order) can pass on a later read. A FAILED intent
      // is never re-claimed, because "submission raised" cannot prove that no
      // order reached the OMS (the order may have filled and only the link
      // write failed); retrying it could open a second position on one record.
      const retryable = !existing.order && existing.status === 'REJECTED';
      if (retryable) {
        const claimed = await this.prisma.executionIntent.updateMany({
          where: { id: existing.id, status: existing.status },
          data: { ...decision, decisionRecordId: a.row.id, decisionRecordSeq: a.row.seq },
        });
        if (claimed.count === 1) return { id: existing.id, duplicate: false };
      }
      return { id: existing.id, duplicate: true };
    }
  }

  /** One evaluation-ledger row. Fire-and-forget: observability never fails a decision. */
  private ledger(
    profile: ZoneProfile,
    now: Date,
    symbol: string,
    outcome: ExecutionEvaluationOutcome,
    reason: string,
    checkId: string | null,
    gates: PolicyCheck[],
    intentId: string | null,
  ): void {
    void this.prisma.executionEvaluationLog
      .create({
        data: {
          profileId: profile.id,
          agent: profile.agent,
          symbol,
          at: now,
          outcome,
          reason,
          checkId,
          strategyId: ZONE_STRATEGY_ID,
          strategyName: ZONE_STRATEGY_NAME,
          gates: gates.length ? (gates as unknown as Prisma.InputJsonValue) : undefined,
          intentId,
        },
      })
      .catch((err: Error) => this.logger.warn(`zone ledger write failed (non-fatal): ${err.message}`));
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
