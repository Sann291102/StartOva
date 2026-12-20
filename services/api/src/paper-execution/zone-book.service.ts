import { Injectable } from '@nestjs/common';
import { ExecutionPositionState } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ExecutionControlService } from './execution-control.service';
import { ZONE_AGENT, zoneCheckLabel } from './zone-execution';
import { ZoneExecutionService, squareOffSweepEnabled } from './zone-execution.service';
import { RECOVERY_CHECK_IDS, RECOVERY_LABELS } from './zone-recovery';
import {
  checksFromEvidence,
  perCheck,
  perStock,
  rMultipleOf,
  summarize,
  type ClosedTrade,
} from './zone-book';

/** At most this many closed trades are aggregated per request. */
const MAX_CLOSED = 2000;
/** At most this many rows are listed in the closed-trades table. */
const RECENT_CLOSED = 100;
/** At most this many open positions are listed (the profile itself caps it far lower). */
const MAX_OPEN = 100;
/** Newest recovery acts listed. */
const MAX_RECOVERY_EVENTS = 50;

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function clampDays(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(n, 90);
}

/**
 * The agent paper book (M4-B phase 4): the zone agent's paper positions, its
 * closed paper trades, and its results per stock and per record check.
 *
 * Read-only. It writes nothing, places nothing and changes no switch; every
 * number is read from the existing execution tables (`ExecutionPosition`,
 * `ExecutionIntent`, `ExecutionOutcome`, `ExecutionEvaluationLog`) and the
 * append-only `DecisionRecord`. Served only under `/admin` (AdminAccessGuard),
 * because paper levels and per-stock paper results are for the owner and
 * admins, never customers.
 */
@Injectable()
export class ZoneBookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly control: ExecutionControlService,
    private readonly zone: ZoneExecutionService,
  ) {}

  async book(rawDays?: unknown, now: Date = new Date()) {
    const days = clampDays(rawDays);
    const since = new Date(now.getTime() - days * 86_400_000);

    const [profiles, control] = await Promise.all([
      this.prisma.executionProfile.findMany({
        where: { agent: ZONE_AGENT },
        select: { id: true, name: true, enabled: true, environment: true, productType: true, maxOpenPositions: true, riskPerTradePct: true, capitalAllocationPct: true },
        orderBy: { name: 'asc' },
      }),
      this.control.state(),
    ]);
    const profileIds = profiles.map((p) => p.id);

    const switches = {
      zonePaperExecution: (process.env.ZONE_PAPER_EXECUTION ?? 'off').trim().toLowerCase() === 'on',
      paperExecutionEnabled: (process.env.PAPER_EXECUTION_ENABLED ?? 'false').trim().toLowerCase() === 'true',
      // The pass (recovery and exits) runs whenever paper execution is on.
      timerRunning: (process.env.PAPER_EXECUTION_ENABLED ?? 'false').trim().toLowerCase() === 'true',
      // The platform MIS backstop; entries are blocked while it is off.
      squareOffSweep: squareOffSweepEnabled(),
      entriesHalted: control.entriesHalted,
      anyProfileEnabled: profiles.some((p) => p.enabled),
    };

    if (profileIds.length === 0) {
      return {
        at: now.toISOString(), days, switches, profiles: [], open: [], closed: [], closedTotal: 0, truncated: false,
        summary: summarize([]), perStock: [], perCheck: perCheck([]), refusals: [], recovery: { counts: [], events: [] },
      };
    }

    const [openRows, closedRows, refusalRows, recoveryCounts, recoveryEvents] = await Promise.all([
      this.prisma.executionPosition.findMany({
        where: { profileId: { in: profileIds }, state: { in: [ExecutionPositionState.OPEN, ExecutionPositionState.EXITING] } },
        select: {
          id: true, intentId: true, profileId: true, symbol: true, state: true, quantity: true,
          entryPrice: true, entryAt: true, stopPrice: true, targetPrice: true, lastPrice: true, lastPriceAt: true, unrealizedPnl: true,
          exitReason: true, exitDetail: true,
          intent: { select: { side: true, decisionRecordId: true, decisionRecordSeq: true } },
        },
        orderBy: { entryAt: 'desc' },
        take: MAX_OPEN,
      }),
      this.prisma.executionIntent.findMany({
        // decidedAt bounds the scan to the (profileId, decidedAt) index; a day of
        // slack covers an entry decided just before the window that closed inside it.
        where: { profileId: { in: profileIds }, decidedAt: { gte: new Date(since.getTime() - 86_400_000) }, outcome: { is: { exitAt: { gte: since } } } },
        select: {
          id: true, symbol: true, side: true, evidence: true, stopPrice: true, targetPrice: true, decisionRecordId: true, decisionRecordSeq: true, decidedAt: true,
          outcome: { select: { entryPrice: true, exitPrice: true, quantity: true, realizedPnl: true, charges: true, result: true, exitReason: true, entryAt: true, exitAt: true, holdingSeconds: true } },
          position: { select: { exitDetail: true } },
        },
        orderBy: { decidedAt: 'desc' },
        take: MAX_CLOSED,
      }),
      this.prisma.executionEvaluationLog.groupBy({
        by: ['outcome', 'checkId'],
        // Recovery acts are listed on their own below, not as refusals.
        where: { profileId: { in: profileIds }, at: { gte: since }, OR: [{ checkId: null }, { checkId: { notIn: RECOVERY_CHECK_IDS } }] },
        _count: { _all: true },
        _max: { at: true },
      }),
      this.prisma.executionEvaluationLog.groupBy({
        by: ['checkId'],
        where: { profileId: { in: profileIds }, at: { gte: since }, checkId: { in: RECOVERY_CHECK_IDS } },
        _count: { _all: true },
      }),
      this.prisma.executionEvaluationLog.findMany({
        where: { profileId: { in: profileIds }, at: { gte: since }, checkId: { in: RECOVERY_CHECK_IDS } },
        select: { at: true, symbol: true, checkId: true, reason: true, intentId: true },
        orderBy: { at: 'desc' },
        take: MAX_RECOVERY_EVENTS,
      }),
    ]);

    // Which listed trades recovery touched (adopted, carried over, ...), from the same ledger.
    const listedIds = [...openRows.map((p) => p.intentId), ...closedRows.slice(0, RECENT_CLOSED).map((r) => r.id)];
    const flagRows = listedIds.length
      ? await this.prisma.executionEvaluationLog.findMany({
          where: { profileId: { in: profileIds }, checkId: { in: RECOVERY_CHECK_IDS }, intentId: { in: listedIds } },
          select: { intentId: true, checkId: true },
          take: 1000,
        })
      : [];
    const recoveryOf = new Map<string, string[]>();
    for (const f of flagRows) {
      if (!f.intentId || !f.checkId) continue;
      const list = recoveryOf.get(f.intentId) ?? [];
      if (!list.includes(f.checkId)) list.push(f.checkId);
      recoveryOf.set(f.intentId, list);
    }

    // The record each open position came from, and that record's newest entry.
    const recordIds = openRows.map((p) => p.intent.decisionRecordId).filter((id): id is string => !!id);
    const sourceRows = recordIds.length
      ? await this.prisma.decisionRecord.findMany({ where: { id: { in: recordIds } }, select: { id: true, recordKey: true } })
      : [];
    const keyById = new Map(sourceRows.map((r) => [r.id, r.recordKey]));
    const keys = [...new Set(sourceRows.map((r) => r.recordKey))];
    const newestRows = keys.length
      ? await this.prisma.decisionRecord.findMany({
          where: { recordKey: { in: keys } },
          select: { recordKey: true, seq: true, state: true, summary: true, createdAt: true },
          orderBy: [{ recordKey: 'asc' }, { seq: 'desc' }],
        })
      : [];
    const newestByKey = new Map<string, (typeof newestRows)[number]>();
    for (const r of newestRows) if (!newestByKey.has(r.recordKey)) newestByKey.set(r.recordKey, r);

    const nameById = new Map(profiles.map((p) => [p.id, p.name]));

    const open = openRows.map((p) => {
      const key = p.intent.decisionRecordId ? keyById.get(p.intent.decisionRecordId) : undefined;
      const newest = key ? newestByKey.get(key) ?? null : null;
      return {
        positionId: p.id,
        intentId: p.intentId,
        profile: nameById.get(p.profileId) ?? p.profileId,
        symbol: p.symbol,
        side: p.intent.side === 'SELL' ? 'short' : 'long',
        state: p.state,
        quantity: Math.abs(p.quantity),
        entryPrice: num(p.entryPrice),
        entryAt: p.entryAt.toISOString(),
        stopPrice: num(p.stopPrice),
        targetPrice: num(p.targetPrice),
        lastPrice: num(p.lastPrice),
        lastPriceAt: p.lastPriceAt?.toISOString() ?? null,
        unrealizedPnl: num(p.unrealizedPnl),
        exitReason: p.exitReason,
        recovery: recoveryOf.get(p.intentId) ?? [],
        record: {
          seqAtEntry: p.intent.decisionRecordSeq,
          newestSeq: newest?.seq ?? null,
          newestState: newest?.state ?? null,
          newestSummary: newest?.summary ?? null,
          newestAt: newest?.createdAt.toISOString() ?? null,
        },
      };
    });

    const decided = closedRows.filter((r) => r.outcome && r.outcome.exitAt);
    const trades: ClosedTrade[] = decided.map((r) => {
      const o = r.outcome!;
      const pnl = num(o.realizedPnl) ?? 0;
      return {
        symbol: r.symbol,
        side: r.side === 'SELL' ? 'short' : 'long',
        result: o.result,
        realizedPnl: pnl,
        charges: num(o.charges) ?? 0,
        rMultiple: rMultipleOf(pnl, num(o.entryPrice) ?? 0, num(r.stopPrice), o.quantity),
        checks: checksFromEvidence(r.evidence),
      };
    });

    const closed = decided.slice(0, RECENT_CLOSED).map((r, i) => {
      const o = r.outcome!;
      return {
        intentId: r.id,
        symbol: r.symbol,
        side: trades[i].side,
        quantity: o.quantity,
        entryPrice: num(o.entryPrice),
        exitPrice: num(o.exitPrice),
        plannedStop: num(r.stopPrice),
        plannedTarget: num(r.targetPrice),
        realizedPnl: trades[i].realizedPnl,
        charges: trades[i].charges,
        rMultiple: trades[i].rMultiple,
        result: o.result,
        exitReason: o.exitReason,
        entryAt: o.entryAt.toISOString(),
        exitAt: o.exitAt!.toISOString(),
        holdingSeconds: o.holdingSeconds,
        recordSeq: r.decisionRecordSeq,
        exitDetail: r.position?.exitDetail ?? null,
        recovery: recoveryOf.get(r.id) ?? [],
      };
    });

    const refusals = refusalRows
      .map((r) => ({
        outcome: r.outcome,
        checkId: r.checkId,
        label: r.checkId ? zoneCheckLabel(r.checkId) : null,
        count: r._count._all,
        lastAt: r._max.at?.toISOString() ?? null,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      at: now.toISOString(),
      days,
      switches,
      profiles: profiles.map((p) => ({
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        environment: p.environment,
        productType: p.productType,
        maxOpenPositions: p.maxOpenPositions,
        riskPerTradePct: num(p.riskPerTradePct),
        capitalAllocationPct: num(p.capitalAllocationPct),
        lastPass: this.zone.state(p.id),
      })),
      open,
      closed,
      closedTotal: trades.length,
      truncated: closedRows.length >= MAX_CLOSED,
      summary: summarize(trades),
      perStock: perStock(trades),
      perCheck: perCheck(trades),
      refusals,
      recovery: {
        counts: recoveryCounts
          .filter((c) => c.checkId)
          .map((c) => ({ checkId: c.checkId!, label: RECOVERY_LABELS[c.checkId!] ?? c.checkId!, count: c._count._all }))
          .sort((a, b) => b.count - a.count),
        events: recoveryEvents.map((e) => ({
          at: e.at.toISOString(),
          symbol: e.symbol,
          checkId: e.checkId!,
          label: RECOVERY_LABELS[e.checkId!] ?? e.checkId!,
          reason: e.reason,
          intentId: e.intentId,
        })),
      },
    };
  }
}
