import { Injectable } from '@nestjs/common';
import { emitHeartbeat } from '@startova/ai-core';
import { PrismaService } from '../prisma/prisma.service';

export const QUALITY_COMPONENT_ID = 'api.quality-analytics';

/**
 * Intelligence Quality, Attribution & Confidence Calibration (`Phase 9`).
 *
 * Computes empirical precision (false-positive rate on executed trades), recall
 * (missed opportunities vs. avoided losses on withheld setups), strategy/regime
 * attribution, confidence calibration curves, and LLM cost/latency directly
 * from persisted database rows. Never invents estimates.
 */
@Injectable()
export class QualityAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async report(days = 30) {
    const windowDays = Math.min(Math.max(Number(days) || 30, 1), 180);
    const since = new Date(Date.now() - windowDays * 86_400_000);

    const [decisions, outcomes, trades, scans, aiCalls] = await Promise.all([
      this.prisma.traderCeoDecision.findMany({
        where: { decidedAt: { gte: since } },
        select: { id: true, symbol: true, setupId: true, setupName: true, verdict: true, contributors: true, decidedAt: true, candidateId: true },
        take: 2_000,
      }),
      this.prisma.autonomousOutcome.findMany({
        where: { evaluatedAt: { gte: since } },
        include: { candidate: { select: { symbol: true, setupId: true, accepted: true } } },
        take: 2_000,
      }),
      this.prisma.autonomousTrade.findMany({
        where: {
          createdAt: { gte: since },
          positionStatus: 'CLOSED',
          OR: [{ origin: null }, { origin: { not: 'verification' } }],
        },
        include: { candidate: { select: { setupId: true, setupName: true, regime: true, quality: true } } },
        take: 1_000,
      }),
      this.prisma.autonomousScan.findMany({
        where: { signalBarAt: { gte: since } },
        select: { symbol: true, candidateCount: true, acceptedCount: true, sentinelVerdict: true, agreement: true },
        take: 2_000,
      }),
      this.prisma.aiCallLog.groupBy({
        by: ['system', 'agent', 'status'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        _sum: { costUsd: true, promptTokens: true, completionTokens: true },
        _avg: { latencyMs: true },
      }),
    ]);

    const verdictCounts = { TRADE: 0, WAIT: 0, REJECT: 0, HALTED: 0 };
    const outcomeByCand = new Map(outcomes.map((o) => [o.candidateId, o]));
    let missedOpportunities = 0;
    let avoidedLosses = 0;

    // Confidence calibration buckets (0..1 -> 5 bins) based on StrategyCore quality / 100.
    const bins = [
      { label: '0.00–0.50', min: 0, max: 0.5, sample: 0, wins: 0, sumPred: 0, sumObs: 0 },
      { label: '0.50–0.65', min: 0.5, max: 0.65, sample: 0, wins: 0, sumPred: 0, sumObs: 0 },
      { label: '0.65–0.75', min: 0.65, max: 0.75, sample: 0, wins: 0, sumPred: 0, sumObs: 0 },
      { label: '0.75–0.85', min: 0.75, max: 0.85, sample: 0, wins: 0, sumPred: 0, sumObs: 0 },
      { label: '0.85–1.00', min: 0.85, max: 1.01, sample: 0, wins: 0, sumPred: 0, sumObs: 0 },
    ];

    for (const d of decisions) {
      if (d.verdict in verdictCounts) verdictCounts[d.verdict as keyof typeof verdictCounts]++;
      if (d.verdict !== 'TRADE' && d.candidateId) {
        const o = outcomeByCand.get(d.candidateId);
        if (o?.status === 'TARGET_HIT' || o?.wouldHaveHitTarget) missedOpportunities++;
        else if (o?.status === 'STOP_HIT') avoidedLosses++;
      }
    }

    // Strategy & regime attribution from executed closed paper trades.
    const stratMap = new Map<
      string,
      { setupId: string; setupName: string; regime: string; trades: number; wins: number; losses: number; totalR: number; totalPnl: number; sumMfeR: number; sumMaeR: number }
    >();
    let wins = 0;
    let losses = 0;
    let falsePositives = 0;
    let totalR = 0;
    let totalPnl = 0;
    let brierSum = 0;
    let brierCount = 0;

    for (const t of trades) {
      const r = t.realizedR != null ? Number(t.realizedR) : null;
      const pnl = t.realizedPnl != null ? Number(t.realizedPnl) : 0;
      const isWin = (r != null ? r > 0 : pnl > 0);
      const isLoss = (r != null ? r < 0 : pnl < 0);
      if (isWin) wins++;
      if (isLoss) {
        losses++;
        falsePositives++;
      }
      if (r != null) totalR += r;
      totalPnl += pnl;

      const setupId = t.candidate?.setupId ?? 'unknown';
      const setupName = t.candidate?.setupName ?? setupId;
      const regime = t.candidate?.regime ?? 'unknown';
      const key = `${setupId}|${regime}`;
      const agg = stratMap.get(key) ?? { setupId, setupName, regime, trades: 0, wins: 0, losses: 0, totalR: 0, totalPnl: 0, sumMfeR: 0, sumMaeR: 0 };
      agg.trades++;
      if (isWin) agg.wins++;
      if (isLoss) agg.losses++;
      if (r != null) agg.totalR += r;
      agg.totalPnl += pnl;
      if (t.mfeR != null) agg.sumMfeR += Number(t.mfeR);
      if (t.maeR != null) agg.sumMaeR += Number(t.maeR);
      stratMap.set(key, agg);

      if (t.candidate?.quality != null) {
        const pred = Math.min(1, Math.max(0, Number(t.candidate.quality) / 100));
        const obs = isWin ? 1 : 0;
        brierSum += (pred - obs) ** 2;
        brierCount++;
        const bin = bins.find((b) => pred >= b.min && pred < b.max) ?? bins[bins.length - 1];
        bin.sample++;
        if (isWin) bin.wins++;
        bin.sumPred += pred;
        bin.sumObs += obs;
      }
    }

    // Also evaluate counterfactual outcomes that carry quality? (`AutonomousOutcome` doesn't store quality directly,
    // so calibration focuses cleanly on settled closed trades with StrategyCore entry quality.)
    const counterHit = outcomes.filter((o) => o.status === 'TARGET_HIT').length;
    const counterStop = outcomes.filter((o) => o.status === 'STOP_HIT').length;
    const counterAcceptedHit = outcomes.filter((o) => o.candidate?.accepted && o.status === 'TARGET_HIT').length;
    const counterRejectedHit = outcomes.filter((o) => o.candidate && !o.candidate.accepted && o.status === 'TARGET_HIT').length;

    const totalCandidatesFound = scans.reduce((s, x) => s + x.candidateCount, 0);
    const totalAccepted = scans.reduce((s, x) => s + x.acceptedCount, 0);

    const llmByAgent = new Map<string, { system: string; agent: string; calls: number; failures: number; costUsd: number; avgLatencyMs: number }>();
    for (const row of aiCalls) {
      const k = `${row.system}|${row.agent}`;
      const cur = llmByAgent.get(k) ?? { system: row.system, agent: row.agent, calls: 0, failures: 0, costUsd: 0, avgLatencyMs: 0 };
      const c = row._count._all;
      cur.avgLatencyMs = cur.calls + c > 0 ? Math.round((cur.avgLatencyMs * cur.calls + (row._avg.latencyMs ?? 0) * c) / (cur.calls + c)) : 0;
      cur.calls += c;
      if (row.status !== 'ok') cur.failures += c;
      cur.costUsd += Number(row._sum.costUsd ?? 0);
      llmByAgent.set(k, cur);
    }

    emitHeartbeat(QUALITY_COMPONENT_ID, 'ok', { detail: `${windowDays}d report: ${trades.length} closed trade(s)` });

    return {
      generatedAt: new Date(),
      windowDays,
      findings: {
        scans: scans.length,
        candidatesGenerated: totalCandidatesFound,
        candidatesAccepted: totalAccepted,
        candidatesRejected: Math.max(0, totalCandidatesFound - totalAccepted),
        ceoVerdicts: verdictCounts,
      },
      outcomes: {
        closedTrades: trades.length,
        wins,
        losses,
        falsePositives,
        falsePositiveRate: trades.length > 0 ? Number((falsePositives / trades.length).toFixed(3)) : null,
        winRate: trades.length > 0 ? Number((wins / trades.length).toFixed(3)) : null,
        totalR: Number(totalR.toFixed(2)),
        avgR: trades.length > 0 ? Number((totalR / trades.length).toFixed(2)) : null,
        totalPnl: Number(totalPnl.toFixed(2)),
        missedOpportunities,
        avoidedLosses,
        counterfactual: {
          resolved: counterHit + counterStop,
          targetHit: counterHit,
          stopHit: counterStop,
          acceptedTargetHit: counterAcceptedHit,
          rejectedTargetHit: counterRejectedHit,
        },
      },
      strategyAttribution: [...stratMap.values()]
        .map((s) => ({
          ...s,
          winRate: s.trades > 0 ? Number((s.wins / s.trades).toFixed(3)) : null,
          avgR: s.trades > 0 ? Number((s.totalR / s.trades).toFixed(2)) : null,
          avgMfeR: s.trades > 0 ? Number((s.sumMfeR / s.trades).toFixed(2)) : null,
          avgMaeR: s.trades > 0 ? Number((s.sumMaeR / s.trades).toFixed(2)) : null,
          totalPnl: Number(s.totalPnl.toFixed(2)),
        }))
        .sort((a, b) => b.trades - a.trades),
      confidenceCalibration: {
        sample: brierCount,
        brierScore: brierCount > 0 ? Number((brierSum / brierCount).toFixed(4)) : null,
        bins: bins.map((b) => ({
          label: b.label,
          sample: b.sample,
          avgPredicted: b.sample > 0 ? Number((b.sumPred / b.sample).toFixed(3)) : null,
          empiricalWinRate: b.sample > 0 ? Number((b.sumObs / b.sample).toFixed(3)) : null,
        })),
      },
      llmCostAndLatency: [...llmByAgent.values()].sort((a, b) => b.calls - a.calls),
    };
  }
}
