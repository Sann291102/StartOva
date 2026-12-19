import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { emitHeartbeat, recordEdge } from '@startova/ai-core';
import { isTradingDay } from '@startova/market-data';
import { PrismaService } from '../prisma/prisma.service';
import type { CeoDecisionDraft } from '../trader-ceo/ceo-synthesis';

export const NOTEBOOK_COMPONENT_ID = 'api.intelligence-notebook';

export function istDateKey(d: Date = new Date()): string {
  // Asia/Kolkata is fixed UTC+05:30 -> shift +330 minutes and take ISO date.
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function istSessionPhase(d: Date = new Date()): string {
  const shifted = new Date(d.getTime() + 330 * 60_000);
  const mins = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  if (!isTradingDay(d)) return 'OFF_HOURS';
  if (mins >= 525 && mins < 555) return 'PRE_MARKET';
  if (mins >= 555 && mins < 600) return 'OPEN';
  if (mins >= 600 && mins < 915) return 'MID_SESSION';
  if (mins >= 915 && mins < 935) return 'SQUARE_OFF';
  return 'POST_CLOSE';
}

export interface NotebookEntryInput {
  subjectKey: string;
  sessionDate?: string;
  marketSession?: string;
  venue?: string | null;
  symbol?: string | null;
  cycleId?: string | null;
  agentId: string;
  entryKind: 'decision' | 'observation' | 'learning' | 'briefing' | 'session_event';
  title: string;
  summary: string;
  spotPrice?: number | null;
  regime?: string | null;
  dataFreshnessMs?: number | null;
  inputRefs?: Record<string, unknown> | null;
  findings: unknown;
  conflicts?: unknown;
  recommendation?: string | null;
  confidence?: number | null;
  reasoning: string;
  supportingEvidence?: unknown;
  outputsSent?: unknown;
  status?: string;
  linkedDecisionId?: string | null;
  linkedTradeId?: string | null;
  linkedIntentId?: string | null;
}

/**
 * Centralized Intelligence Notebook (`Phase 6`).
 *
 * Stores append-only decision-time observations/verdicts separately from
 * post-hoc outcome reconciliation, and synthesizes one consolidated
 * `DailyIntelligenceBrief` per IST trading day answering all 9 questions.
 */
@Injectable()
export class NotebookService {
  private readonly logger = new Logger(NotebookService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Idempotent append-only insert; decision-time columns are never rewritten later. */
  async recordEntry(input: NotebookEntryInput, now: Date = new Date()) {
    const row = await this.prisma.intelligenceNotebookEntry.upsert({
      where: { subjectKey: input.subjectKey },
      create: {
        subjectKey: input.subjectKey,
        sessionDate: input.sessionDate ?? istDateKey(now),
        marketSession: input.marketSession ?? istSessionPhase(now),
        venue: input.venue ?? null,
        symbol: input.symbol ?? null,
        cycleId: input.cycleId ?? null,
        agentId: input.agentId,
        entryKind: input.entryKind,
        title: input.title.slice(0, 200),
        summary: input.summary.slice(0, 600),
        spotPrice: input.spotPrice ?? null,
        regime: input.regime ?? null,
        dataFreshnessMs: input.dataFreshnessMs ?? null,
        inputRefs: (input.inputRefs ?? Prisma.DbNull) as Prisma.InputJsonValue,
        findings: input.findings as Prisma.InputJsonValue,
        conflicts: (input.conflicts ?? Prisma.DbNull) as Prisma.InputJsonValue,
        recommendation: input.recommendation ?? null,
        confidence: input.confidence ?? null,
        reasoning: input.reasoning,
        supportingEvidence: (input.supportingEvidence ?? Prisma.DbNull) as Prisma.InputJsonValue,
        outputsSent: (input.outputsSent ?? Prisma.DbNull) as Prisma.InputJsonValue,
        status: input.status ?? 'recorded',
        linkedDecisionId: input.linkedDecisionId ?? null,
        linkedTradeId: input.linkedTradeId ?? null,
        linkedIntentId: input.linkedIntentId ?? null,
      },
      update: {},
    });
    return row;
  }

  /** Record a Trader CEO decision into the notebook without ever modifying entry-time facts. */
  async recordFromCeoDecision(params: {
    decisionId: string;
    path: 'A' | 'B';
    symbol: string;
    venue?: string | null;
    setupName?: string | null;
    candidateId?: string | null;
    intentId?: string | null;
    scanId?: string | null;
    draft: CeoDecisionDraft;
    now?: Date;
  }): Promise<void> {
    const now = params.now ?? new Date();
    const t0 = Date.now();
    try {
      const strat = params.draft.contributors.find((c) => c.id === 'strategy-core');
      await this.recordEntry(
        {
          subjectKey: `ceo:${params.decisionId}`,
          sessionDate: istDateKey(now),
          marketSession: istSessionPhase(now),
          venue: params.venue ?? null,
          symbol: params.symbol,
          cycleId: params.scanId ?? null,
          agentId: 'trader-ceo',
          entryKind: 'decision',
          title: `${params.symbol} · ${params.setupName ?? 'Setup'} -> ${params.draft.verdict}`,
          summary: params.draft.summary,
          confidence: strat?.confidence ?? null,
          inputRefs: {
            candidateId: params.candidateId ?? null,
            intentId: params.intentId ?? null,
            scanId: params.scanId ?? null,
            path: params.path,
          },
          findings: params.draft.contributors,
          conflicts: params.draft.conflicts,
          recommendation: params.draft.verdict,
          reasoning: params.draft.reasons.join(' | ') || params.draft.summary,
          supportingEvidence: {
            supporting: params.draft.supporting,
            opposing: params.draft.opposing,
            risk: params.draft.risk,
          },
          outputsSent: { to: params.path === 'B' ? 'api.autonomous-brain' : 'api.paper-execution', verdict: params.draft.verdict },
          status: params.draft.verdict === 'TRADE' ? 'approved' : 'withheld',
          linkedDecisionId: params.decisionId,
          linkedIntentId: params.intentId ?? null,
        },
        now,
      );
      recordEdge('api.trader-ceo->api.intelligence-notebook', { ok: true, latencyMs: Date.now() - t0 });
      emitHeartbeat(NOTEBOOK_COMPONENT_ID, 'ok', { detail: `recorded ${params.symbol} ${params.draft.verdict}` });
    } catch (err) {
      recordEdge('api.trader-ceo->api.intelligence-notebook', {
        ok: false,
        latencyMs: Date.now() - t0,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  /**
   * Backfill any `TraderCeoDecision` rows from today (or `sessionDate`) that
   * do not yet have a `NotebookEntry`, plus recent daily learning cycles.
   */
  async syncFromStore(sessionDate: string = istDateKey()): Promise<{ syncedDecisions: number; syncedLearning: number }> {
    const startUtc = new Date(Date.parse(`${sessionDate}T00:00:00Z`) - 330 * 60_000);
    const endUtc = new Date(startUtc.getTime() + 86_400_000);

    const [decisions, existingKeys, cycles] = await Promise.all([
      this.prisma.traderCeoDecision.findMany({
        where: { decidedAt: { gte: startUtc, lt: endUtc } },
        orderBy: { decidedAt: 'asc' },
        take: 300,
      }),
      this.prisma.intelligenceNotebookEntry.findMany({
        where: { sessionDate },
        select: { subjectKey: true },
      }),
      this.prisma.executionLearningCycle.findMany({
        where: { sessionDate },
        take: 20,
      }),
    ]);

    const seen = new Set(existingKeys.map((k) => k.subjectKey));
    let syncedDecisions = 0;
    for (const d of decisions) {
      const key = `ceo:${d.id}`;
      if (seen.has(key)) continue;
      const reasons = Array.isArray(d.reasons) ? (d.reasons as string[]) : [];
      await this.recordEntry(
        {
          subjectKey: key,
          sessionDate,
          marketSession: istSessionPhase(d.decidedAt),
          venue: d.venue,
          symbol: d.symbol,
          cycleId: d.scanId,
          agentId: 'trader-ceo',
          entryKind: 'decision',
          title: `${d.symbol} · ${d.setupName ?? d.setupId ?? 'Setup'} -> ${d.verdict}`,
          summary: d.summary,
          inputRefs: { candidateId: d.candidateId, intentId: d.intentId, scanId: d.scanId, path: d.path },
          findings: d.contributors,
          conflicts: d.conflicts,
          recommendation: d.verdict,
          reasoning: reasons.join(' | ') || d.summary,
          supportingEvidence: { supporting: d.supporting, opposing: d.opposing, risk: d.risk },
          outputsSent: { verdict: d.verdict, mode: d.mode },
          status: d.verdict === 'TRADE' ? 'approved' : 'withheld',
          linkedDecisionId: d.id,
          linkedIntentId: d.intentId,
        },
        d.decidedAt,
      );
      seen.add(key);
      syncedDecisions++;
    }

    let syncedLearning = 0;
    for (const c of cycles) {
      const key = `learn:${c.id}`;
      if (seen.has(key)) continue;
      await this.recordEntry(
        {
          subjectKey: key,
          sessionDate,
          marketSession: 'POST_CLOSE',
          agentId: c.agent,
          entryKind: 'learning',
          title: `Daily Learning Cycle · ${c.agent} (${c.sessionDate})`,
          summary: `${c.tradesAnalysed} trades analysed (${c.wins}W/${c.losses}L), ${c.rejectedSetups} rejections`,
          findings: { metrics: c.metrics, observations: c.observations },
          reasoning: (c.report ?? '').slice(0, 4000),
          status: 'completed',
        },
        c.createdAt,
      );
      seen.add(key);
      syncedLearning++;
    }

    return { syncedDecisions, syncedLearning };
  }

  /**
   * Reconcile post-trade outcomes strictly into post-hoc columns (`outcomeStatus`,
   * `realizedR`, `realizedPnl`, `mfeR`, `maeR`, `postHocSummary`, `evaluatedAt`).
   * Decision-time fields are NEVER overwritten.
   */
  async reconcilePostHocOutcomes(sessionDate?: string): Promise<{ reconciled: number }> {
    const candidates = await this.prisma.intelligenceNotebookEntry.findMany({
      where: {
        entryKind: 'decision',
        ...(sessionDate ? { sessionDate } : {}),
        linkedDecisionId: { not: null },
        OR: [{ evaluatedAt: null }, { outcomeStatus: 'PENDING' }],
      },
      orderBy: { createdAt: 'desc' },
      take: 250,
    });

    if (candidates.length === 0) return { reconciled: 0 };

    const decisionIds = candidates.map((e) => e.linkedDecisionId!).filter(Boolean);
    const decisions = await this.prisma.traderCeoDecision.findMany({
      where: { id: { in: decisionIds } },
      select: { id: true, candidateId: true, intentId: true, verdict: true },
    });
    const decMap = new Map(decisions.map((d) => [d.id, d]));

    const candIds = decisions.map((d) => d.candidateId).filter((x): x is string => Boolean(x));
    const intentIds = decisions.map((d) => d.intentId).filter((x): x is string => Boolean(x));

    const [trades, outcomes, pathAOutcomes] = await Promise.all([
      candIds.length
        ? this.prisma.autonomousTrade.findMany({
            where: { candidateId: { in: candIds } },
            select: {
              id: true,
              candidateId: true,
              positionStatus: true,
              realizedR: true,
              realizedPnl: true,
              mfeR: true,
              maeR: true,
              exitReason: true,
              exitAt: true,
            },
          })
        : [],
      candIds.length
        ? this.prisma.autonomousOutcome.findMany({
            where: { candidateId: { in: candIds } },
            select: { candidateId: true, status: true, actualR: true, mfeR: true, maeR: true, wouldHaveHitTarget: true, resolvedAt: true },
          })
        : [],
      intentIds.length
        ? this.prisma.executionJournal.findMany({
            where: { intentId: { in: intentIds } },
            select: { intentId: true, rMultiple: true, realizedPnl: true, mfeR: true, maeR: true, exitReason: true, result: true },
          })
        : [],
    ]);

    const tradeByCand = new Map(trades.map((t) => [t.candidateId, t]));
    const outcomeByCand = new Map(outcomes.map((o) => [o.candidateId, o]));
    const pathAByIntent = new Map(pathAOutcomes.map((o) => [o.intentId, o]));

    let reconciled = 0;
    const now = new Date();
    for (const entry of candidates) {
      const dec = entry.linkedDecisionId ? decMap.get(entry.linkedDecisionId) : null;
      if (!dec) continue;

      const t = dec.candidateId ? tradeByCand.get(dec.candidateId) : null;
      const o = dec.candidateId ? outcomeByCand.get(dec.candidateId) : null;
      const a = dec.intentId ? pathAByIntent.get(dec.intentId) : null;

      let outcomeStatus: string | null = null;
      let realizedR: number | null = null;
      let realizedPnl: number | null = null;
      let mfeR: number | null = null;
      let maeR: number | null = null;
      let postHocSummary: string | null = null;
      let linkedTradeId: string | null = entry.linkedTradeId;

      if (t) {
        linkedTradeId = t.id;
        if (t.positionStatus === 'CLOSED') {
          realizedR = t.realizedR != null ? Number(t.realizedR) : null;
          realizedPnl = t.realizedPnl != null ? Number(t.realizedPnl) : null;
          mfeR = t.mfeR != null ? Number(t.mfeR) : null;
          maeR = t.maeR != null ? Number(t.maeR) : null;
          outcomeStatus = realizedR != null && realizedR > 0 ? 'TARGET_HIT' : realizedR != null && realizedR < 0 ? 'STOP_HIT' : 'EXPIRED';
          postHocSummary = `Paper trade closed (${t.exitReason ?? 'exit'}): ${realizedR != null ? `${realizedR.toFixed(2)}R` : 'R n/a'}, P&L ₹${realizedPnl?.toFixed(0) ?? '0'}`;
        } else {
          outcomeStatus = 'PENDING';
        }
      } else if (a) {
        realizedR = a.rMultiple != null ? Number(a.rMultiple) : null;
        realizedPnl = Number(a.realizedPnl);
        mfeR = a.mfeR != null ? Number(a.mfeR) : null;
        maeR = a.maeR != null ? Number(a.maeR) : null;
        outcomeStatus =
          realizedR != null && realizedR > 0
            ? 'TARGET_HIT'
            : realizedR != null && realizedR < 0
              ? 'STOP_HIT'
              : a.result === 'WIN'
                ? 'TARGET_HIT'
                : a.result === 'LOSS'
                  ? 'STOP_HIT'
                  : 'EXPIRED';
        postHocSummary = `Path A journal (${a.exitReason}): ${realizedR != null ? `${realizedR.toFixed(2)}R, ` : ''}₹${realizedPnl.toFixed(0)}`;
      } else if (o && o.status !== 'UNRESOLVED') {
        realizedR = o.actualR != null ? Number(o.actualR) : null;
        mfeR = o.mfeR != null ? Number(o.mfeR) : null;
        maeR = o.maeR != null ? Number(o.maeR) : null;
        const withheld = dec.verdict !== 'TRADE';
        if (o.status === 'TARGET_HIT') {
          outcomeStatus = withheld ? 'MISSED_OPPORTUNITY' : 'TARGET_HIT';
        } else if (o.status === 'STOP_HIT') {
          outcomeStatus = withheld ? 'AVOIDED_LOSS' : 'STOP_HIT';
        } else {
          outcomeStatus = 'NEUTRAL';
        }
        postHocSummary = `Counterfactual ${o.status}: actual ${realizedR != null ? `${realizedR.toFixed(2)}R` : 'n/a'}, MFE ${mfeR?.toFixed(2) ?? 'n/a'}R / MAE ${maeR?.toFixed(2) ?? 'n/a'}R`;
      }

      if (!outcomeStatus) continue;
      const shouldUpdate =
        entry.evaluatedAt === null ||
        (entry.outcomeStatus === 'PENDING' && outcomeStatus !== 'PENDING') ||
        (entry.linkedTradeId == null && linkedTradeId != null);

      if (!shouldUpdate) continue;

      await this.prisma.intelligenceNotebookEntry.update({
        where: { id: entry.id },
        data: {
          linkedTradeId,
          outcomeStatus,
          realizedR,
          realizedPnl,
          mfeR,
          maeR,
          postHocSummary,
          evaluatedAt: outcomeStatus === 'PENDING' ? null : now,
        },
      });
      reconciled++;
    }

    emitHeartbeat(NOTEBOOK_COMPONENT_ID, 'ok', { detail: `reconciled ${reconciled} post-hoc outcome(s)` });
    return { reconciled };
  }

  /**
   * Build (and persist) the consolidated daily Trader CEO brief covering all 9
   * required narrative & forensic sections from actual database measurements.
   */
  async buildDailyBrief(sessionDate: string = istDateKey(), phaseReached?: string) {
    await this.syncFromStore(sessionDate);
    await this.reconcilePostHocOutcomes(sessionDate);

    const startUtc = new Date(Date.parse(`${sessionDate}T00:00:00Z`) - 330 * 60_000);
    const endUtc = new Date(startUtc.getTime() + 86_400_000);

    const [scans, candidates, decisions, trades, obsGrouped, evalGrouped, cycles, sessionRuns, existing] = await Promise.all([
      this.prisma.autonomousScan.findMany({
        where: { signalBarAt: { gte: startUtc, lt: endUtc } },
        orderBy: { signalBarAt: 'asc' },
        select: { symbol: true, venue: true, lastPrice: true, regime: true, candidateCount: true, acceptedCount: true, sentinelVerdict: true, agreement: true },
        take: 400,
      }),
      this.prisma.autonomousCandidate.findMany({
        where: { decidedAt: { gte: startUtc, lt: endUtc } },
        select: { id: true, symbol: true, setupName: true, direction: true, accepted: true, rejectionReason: true, executionRefusal: true, quality: true },
        take: 400,
      }),
      this.prisma.traderCeoDecision.findMany({
        where: { decidedAt: { gte: startUtc, lt: endUtc } },
        orderBy: { decidedAt: 'desc' },
        take: 200,
      }),
      this.prisma.autonomousTrade.findMany({
        where: { createdAt: { gte: startUtc, lt: endUtc }, OR: [{ origin: null }, { origin: { not: 'verification' } }] },
        select: { id: true, symbol: true, direction: true, positionStatus: true, realizedPnl: true, realizedR: true, exitReason: true, decisionReason: true },
        take: 100,
      }),
      this.prisma.sentinelObservation.groupBy({
        by: ['agent', 'category'],
        where: { createdAt: { gte: startUtc, lt: endUtc } },
        _count: { _all: true },
      }),
      this.prisma.executionEvaluationLog.groupBy({
        by: ['outcome', 'verdict'],
        where: { at: { gte: startUtc, lt: endUtc } },
        _count: { _all: true },
      }),
      this.prisma.executionLearningCycle.findMany({
        where: { sessionDate },
        select: { agent: true, tradesAnalysed: true, wins: true, losses: true, observations: true, report: true },
      }),
      this.prisma.marketSessionRun.findMany({ where: { sessionDate } }),
      this.prisma.dailyIntelligenceBrief.findUnique({ where: { sessionDate } }),
    ]);

    const bySymbol: Record<string, { scans: number; venues: Set<string>; regimes: Record<string, number>; lastSpot: number | null }> = {};
    for (const s of scans) {
      const b = (bySymbol[s.symbol] ??= { scans: 0, venues: new Set(), regimes: {}, lastSpot: null });
      b.scans++;
      if (s.venue) b.venues.add(s.venue);
      if (s.regime) b.regimes[s.regime] = (b.regimes[s.regime] ?? 0) + 1;
      if (s.lastPrice != null) b.lastSpot = Number(s.lastPrice);
    }

    const acceptedCount = candidates.filter((c) => c.accepted).length;
    const rejectedCount = candidates.filter((c) => !c.accepted).length;
    const refusalBreakdown: Record<string, number> = {};
    for (const c of candidates) {
      const key = !c.accepted ? c.rejectionReason ?? 'rejected' : c.executionRefusal ?? null;
      if (key) refusalBreakdown[key] = (refusalBreakdown[key] ?? 0) + 1;
    }

    const verdictCounts = { TRADE: 0, WAIT: 0, REJECT: 0, HALTED: 0 };
    const majorConflicts: Array<{ decisionId: string; symbol: string; conflicts: unknown; summary: string }> = [];
    for (const d of decisions) {
      if (d.verdict in verdictCounts) verdictCounts[d.verdict as keyof typeof verdictCounts]++;
      const conflicts = Array.isArray(d.conflicts) ? d.conflicts : [];
      if (conflicts.length > 0 && majorConflicts.length < 25) {
        majorConflicts.push({ decisionId: d.id, symbol: d.symbol, conflicts, summary: d.summary });
      }
    }

    const closedTrades = trades.filter((t) => t.positionStatus === 'CLOSED');
    const netPnl = closedTrades.reduce((s, t) => s + (t.realizedPnl != null ? Number(t.realizedPnl) : 0), 0);
    const totalR = closedTrades.reduce((s, t) => s + (t.realizedR != null ? Number(t.realizedR) : 0), 0);

    const postHocEntries = await this.prisma.intelligenceNotebookEntry.findMany({
      where: { sessionDate, entryKind: 'decision', evaluatedAt: { not: null } },
      select: { outcomeStatus: true },
    });
    const missedOpportunities = postHocEntries.filter((e) => e.outcomeStatus === 'MISSED_OPPORTUNITY').length;
    const avoidedLosses = postHocEntries.filter((e) => e.outcomeStatus === 'AVOIDED_LOSS').length;

    const symList = Object.keys(bySymbol);
    const marketNarrative =
      scans.length === 0 && obsGrouped.length === 0
        ? `No market scans or observations recorded for ${sessionDate} yet.`
        : `Scanned ${symList.join(', ') || 'configured markets'} across ${scans.length} bars; evaluated ${acceptedCount} accepted and ${rejectedCount} filtered setups; Trader CEO recorded ${decisions.length} verdict(s) (${verdictCounts.TRADE} TRADE, ${verdictCounts.WAIT} WAIT, ${verdictCounts.REJECT} REJECT, ${verdictCounts.HALTED} HALTED).`;

    const marketSnapshot = {
      sessionDate,
      totalScans: scans.length,
      symbols: Object.fromEntries(
        Object.entries(bySymbol).map(([sym, v]) => [sym, { scans: v.scans, venues: [...v.venues], regimes: v.regimes, lastSpot: v.lastSpot }]),
      ),
      sessionRuns: sessionRuns.map((r) => ({ venue: r.venue, phase: r.phase, lastError: r.lastError })),
    };

    const agentHighlights = {
      sentinelObservations: obsGrouped.map((o) => ({ agent: o.agent, category: o.category, count: o._count._all })),
      pathAEvaluations: evalGrouped.map((e) => ({ outcome: e.outcome, verdict: e.verdict, count: e._count._all })),
      refusalBreakdown,
    };

    const ceoConclusions = {
      verdicts: verdictCounts,
      recentDecisions: decisions.slice(0, 12).map((d) => ({
        id: d.id,
        symbol: d.symbol,
        setupName: d.setupName,
        verdict: d.verdict,
        summary: d.summary,
        supporting: d.supporting,
        opposing: d.opposing,
        decidedAt: d.decidedAt,
      })),
    };

    const postTradeOutcomes = {
      totalTrades: trades.length,
      openTrades: trades.filter((t) => t.positionStatus === 'OPEN').length,
      closedTrades: closedTrades.length,
      netPnl: Number(netPnl.toFixed(2)),
      totalR: Number(totalR.toFixed(2)),
      missedOpportunities,
      avoidedLosses,
    };

    const learningSummary = {
      cyclesCount: cycles.length,
      cycles: cycles.map((c) => ({
        agent: c.agent,
        tradesAnalysed: c.tradesAnalysed,
        wins: c.wins,
        losses: c.losses,
        observations: c.observations,
      })),
    };

    const resolvedPhase =
      phaseReached ??
      existing?.phaseReached ??
      (sessionRuns[0]?.phase || istSessionPhase());

    const brief = await this.prisma.dailyIntelligenceBrief.upsert({
      where: { sessionDate },
      create: {
        sessionDate,
        phaseReached: resolvedPhase,
        marketNarrative,
        marketSnapshot: marketSnapshot as Prisma.InputJsonValue,
        agentHighlights: agentHighlights as Prisma.InputJsonValue,
        opportunitiesIdentified: acceptedCount,
        opportunitiesTaken: trades.length,
        opportunitiesRejected: rejectedCount,
        waitCount: verdictCounts.WAIT + verdictCounts.HALTED + verdictCounts.REJECT,
        majorConflicts: majorConflicts as Prisma.InputJsonValue,
        ceoConclusions: ceoConclusions as Prisma.InputJsonValue,
        postTradeOutcomes: postTradeOutcomes as Prisma.InputJsonValue,
        learningSummary: learningSummary as Prisma.InputJsonValue,
      },
      update: {
        phaseReached: resolvedPhase,
        marketNarrative,
        marketSnapshot: marketSnapshot as Prisma.InputJsonValue,
        agentHighlights: agentHighlights as Prisma.InputJsonValue,
        opportunitiesIdentified: acceptedCount,
        opportunitiesTaken: trades.length,
        opportunitiesRejected: rejectedCount,
        waitCount: verdictCounts.WAIT + verdictCounts.HALTED + verdictCounts.REJECT,
        majorConflicts: majorConflicts as Prisma.InputJsonValue,
        ceoConclusions: ceoConclusions as Prisma.InputJsonValue,
        postTradeOutcomes: postTradeOutcomes as Prisma.InputJsonValue,
        learningSummary: learningSummary as Prisma.InputJsonValue,
      },
    });

    emitHeartbeat(NOTEBOOK_COMPONENT_ID, 'ok', { detail: `brief ${sessionDate} updated (${decisions.length} decisions)` });
    return brief;
  }

  /** Today's consolidated brief + chronological entries (auto-syncing if needed). */
  async today(sessionDate: string = istDateKey()) {
    const brief = await this.buildDailyBrief(sessionDate);
    const entries = await this.prisma.intelligenceNotebookEntry.findMany({
      where: { sessionDate },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return { brief, entries };
  }

  async listBriefs(limit = 30) {
    const take = Math.min(Math.max(Number(limit) || 30, 1), 90);
    return {
      items: await this.prisma.dailyIntelligenceBrief.findMany({
        orderBy: { sessionDate: 'desc' },
        take,
      }),
    };
  }

  async getBrief(sessionDate: string) {
    const [brief, entries] = await Promise.all([
      this.prisma.dailyIntelligenceBrief.findUnique({ where: { sessionDate } }),
      this.prisma.intelligenceNotebookEntry.findMany({ where: { sessionDate }, orderBy: { createdAt: 'desc' }, take: 200 }),
    ]);
    if (!brief) throw new NotFoundException(`No daily brief for ${sessionDate}`);
    return { brief, entries };
  }

  async listEntries(q: { sessionDate?: string; symbol?: string; agentId?: string; entryKind?: string; limit?: number }) {
    const take = Math.min(Math.max(Number(q.limit) || 100, 1), 300);
    const items = await this.prisma.intelligenceNotebookEntry.findMany({
      where: {
        ...(q.sessionDate ? { sessionDate: q.sessionDate } : {}),
        ...(q.symbol ? { symbol: q.symbol.toUpperCase() } : {}),
        ...(q.agentId ? { agentId: q.agentId } : {}),
        ...(q.entryKind ? { entryKind: q.entryKind } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return { items };
  }

  /**
   * Closed-loop memory query: lets agents or Trader CEO inspect historical
   * notebook lessons, past trade outcomes, and withheld outcome attributions.
   */
  async queryRelevantMemories(params: { symbol?: string; limit?: number }) {
    const take = Math.min(Math.max(Number(params.limit) || 20, 1), 100);
    const [entries, journals] = await Promise.all([
      this.prisma.intelligenceNotebookEntry.findMany({
        where: {
          ...(params.symbol ? { symbol: params.symbol.toUpperCase() } : {}),
          evaluatedAt: { not: null },
        },
        orderBy: { evaluatedAt: 'desc' },
        take,
        select: {
          id: true,
          sessionDate: true,
          symbol: true,
          agentId: true,
          title: true,
          recommendation: true,
          outcomeStatus: true,
          realizedR: true,
          postHocSummary: true,
          learnedLesson: true,
          evaluatedAt: true,
        },
      }),
      this.prisma.executionJournal.findMany({
        where: params.symbol ? { symbol: params.symbol.toUpperCase() } : undefined,
        orderBy: { exitAt: 'desc' },
        take,
        select: {
          id: true,
          symbol: true,
          strategyId: true,
          regime: true,
          rMultiple: true,
          result: true,
          exitReason: true,
          thesisCorrect: true,
          postTradeAnalysis: true,
          exitAt: true,
        },
      }),
    ]);
    return { entries, journals };
  }
}
