import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { autonomousExecutionEnabled } from '../autonomous/setup-scanner.service';
import { brainStage, intentStage, STAGE_LABEL, type TradeStage } from '../common/agent-trade-stage';
import { ceoMode } from './ceo-synthesis';
import { claudeReviewerConfig, compare } from './claude-review';

const VERDICTS = ['TRADE', 'WAIT', 'REJECT', 'HALTED'] as const;

/**
 * Reads for the console. A decision's TRACE is the decision row plus what
 * happened afterwards, joined at read time (never written into the decision):
 * the execution gates' answer, the paper trade if one was placed, and the
 * counterfactual outcome the resolver measured.
 */
@Injectable()
export class TraderCeoQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async status(now = new Date()) {
    const dayStart = new Date(now.getTime() - 24 * 3_600_000);
    const [byVerdict, last] = await Promise.all([
      this.prisma.traderCeoDecision.groupBy({ by: ['verdict', 'path'], where: { decidedAt: { gte: dayStart } }, _count: { _all: true } }),
      this.prisma.traderCeoDecision.findFirst({ orderBy: { decidedAt: 'desc' }, select: { id: true, decidedAt: true, verdict: true, symbol: true, summary: true } }),
    ]);
    const last24h: Record<string, number> = Object.fromEntries(VERDICTS.map((v) => [v, 0]));
    const byPath: Record<string, number> = {};
    for (const r of byVerdict) {
      last24h[r.verdict] = (last24h[r.verdict] ?? 0) + r._count._all;
      byPath[r.path] = (byPath[r.path] ?? 0) + r._count._all;
    }
    return {
      mode: ceoMode(),
      engineEnabled: autonomousExecutionEnabled(),
      // What the mode means right now, in one sentence, so nobody has to infer it.
      effect:
        ceoMode() === 'off'
          ? 'The Trader CEO is off: nothing is decided or recorded.'
          : ceoMode() === 'shadow'
            ? 'Shadow: every accepted opportunity gets a recorded verdict; no verdict changes what executes.'
            : autonomousExecutionEnabled()
              ? 'Active: a verdict other than TRADE withholds the Path B entry; TRADE still passes every execution gate.'
              : 'Active, but the paper engine is off, so no entry is placed either way.',
      last24h,
      byPath,
      lastDecision: last,
    };
  }

  async list(q: { symbol?: string; verdict?: string; path?: string; since?: string; limit?: number }) {
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const since = q.since ? new Date(q.since) : null;
    const items = await this.prisma.traderCeoDecision.findMany({
      where: {
        ...(q.symbol ? { symbol: q.symbol.toUpperCase() } : {}),
        ...(q.verdict ? { verdict: q.verdict.toUpperCase() } : {}),
        ...(q.path ? { path: q.path.toUpperCase() } : {}),
        ...(since && !Number.isNaN(since.getTime()) ? { decidedAt: { gte: since } } : {}),
      },
      orderBy: { decidedAt: 'desc' },
      take: limit,
      select: {
        id: true,
        path: true,
        symbol: true,
        setupName: true,
        direction: true,
        verdict: true,
        mode: true,
        engineEnabled: true,
        summary: true,
        supporting: true,
        opposing: true,
        decidedAt: true,
        candidateId: true,
        intentId: true,
      },
    });
    const [executed, reviews] = await Promise.all([
      this.whatHappened(items),
      this.prisma.claudeTradeReview.findMany({
        where: { decisionId: { in: items.map((d) => d.id) } },
        select: { decisionId: true, status: true, verdict: true, confidence: true, summary: true },
      }),
    ]);
    const reviewOf = new Map(reviews.map(({ decisionId, ...r }) => [decisionId, r]));
    return { items: items.map((d) => ({ ...d, execution: executed.get(d.id) ?? null, claude: reviewOf.get(d.id) ?? null })) };
  }

  /**
   * Claude against the rules, over every setup both judged and the outcome
   * resolver has since settled. Says nothing about paper money made: these are
   * the setups' own results, whether or not an order was ever placed.
   */
  async claude(now = new Date()) {
    const config = claudeReviewerConfig();
    const dayStart = new Date(now.getTime() - 24 * 3_600_000);
    const [last24h, rows] = await Promise.all([
      this.prisma.claudeTradeReview.groupBy({ by: ['status'], where: { requestedAt: { gte: dayStart } }, _count: { _all: true } }),
      this.prisma.$queryRaw<Array<{ claude: string; rules: string; status: string; actualR: number }>>`
        SELECT r."verdict" AS claude, d."verdict" AS rules, o."status"::text AS status, o."actualR"::float8 AS "actualR"
        FROM "ClaudeTradeReview" r
        JOIN "TraderCeoDecision" d ON d."id" = r."decisionId"
        JOIN "AutonomousOutcome" o ON o."candidateId" = r."candidateId"
        WHERE r."status" = 'DONE' AND o."actualR" IS NOT NULL
          AND o."status"::text IN ('TARGET_HIT', 'STOP_HIT', 'EXPIRED')`,
    ]);
    return {
      // Reviews happen only while the CEO itself is deciding.
      mode: ceoMode() === 'off' ? ('off' as const) : config.mode,
      hasKey: config.apiKey !== null,
      model: config.model,
      dailyLimit: config.dailyLimit,
      last24h: Object.fromEntries(last24h.map((r) => [r.status, r._count._all])) as Record<string, number>,
      comparison: compare(rows),
    };
  }

  /**
   * What each verdict led to, read from the execution rows. A verdict is not a
   * trade: without this beside it, a list of TRADE verdicts reads as a list of
   * trades. Two batched reads, whatever the page size.
   */
  private async whatHappened(items: Array<{ id: string; candidateId: string | null; intentId: string | null }>) {
    const candidateIds = items.map((d) => d.candidateId).filter((x): x is string => !!x);
    const intentIds = items.map((d) => d.intentId).filter((x): x is string => !!x);
    const [candidates, trades, intents] = await Promise.all([
      candidateIds.length
        ? this.prisma.autonomousCandidate.findMany({
            where: { id: { in: candidateIds } },
            select: { id: true, accepted: true, executionRefusal: true, executionDetail: true },
          })
        : [],
      candidateIds.length
        ? this.prisma.autonomousTrade.findMany({
            where: { candidateId: { in: candidateIds } },
            select: { candidateId: true, tradedSymbol: true, positionStatus: true, entryOrderId: true, exitReason: true },
          })
        : [],
      intentIds.length
        ? this.prisma.executionIntent.findMany({
            where: { id: { in: intentIds } },
            select: { id: true, status: true, contractSymbol: true, rejectReason: true, position: { select: { state: true } } },
          })
        : [],
    ]);
    const tradeOf = new Map(trades.map((t) => [t.candidateId, t]));
    const candidateOf = new Map(candidates.map((c) => [c.id, c]));
    const intentOf = new Map(intents.map((i) => [i.id, i]));
    const out = new Map<string, { stage: TradeStage; label: string; contract: string | null; reason: string | null }>();
    for (const d of items) {
      const c = d.candidateId ? candidateOf.get(d.candidateId) : undefined;
      const i = d.intentId ? intentOf.get(d.intentId) : undefined;
      if (c) {
        const t = tradeOf.get(c.id) ?? null;
        const stage = brainStage({ accepted: c.accepted, executionRefusal: c.executionRefusal, trade: t });
        out.set(d.id, { stage, label: STAGE_LABEL[stage], contract: t?.tradedSymbol ?? null, reason: c.executionDetail ?? t?.exitReason ?? null });
      } else if (i) {
        const stage = intentStage({ status: i.status, positionState: i.position?.state ?? null });
        out.set(d.id, { stage, label: STAGE_LABEL[stage], contract: i.contractSymbol, reason: i.rejectReason });
      }
    }
    return out;
  }

  async trace(id: string) {
    const d = await this.prisma.traderCeoDecision.findUnique({ where: { id } });
    if (!d) throw new NotFoundException(`No Trader CEO decision ${id}`);
    const [candidate, trade, outcome] = d.candidateId
      ? await Promise.all([
          this.prisma.autonomousCandidate.findUnique({
            where: { id: d.candidateId },
            select: {
              id: true,
              setupName: true,
              direction: true,
              quality: true,
              entry: true,
              stop: true,
              target: true,
              plannedRR: true,
              explanation: true,
              executionRefusal: true,
              executionDetail: true,
              executionChecks: true,
              executionCheckedAt: true,
            },
          }),
          this.prisma.autonomousTrade.findUnique({
            where: { candidateId: d.candidateId },
            select: { id: true, tradedSymbol: true, quantity: true, entryOrderId: true, orderStatus: true, positionStatus: true, actualFillPrice: true, entryAt: true, exitAt: true, exitReason: true, realizedPnl: true, realizedR: true },
          }),
          this.prisma.autonomousOutcome.findUnique({
            where: { candidateId: d.candidateId },
            select: { status: true, resolvedAt: true, actualR: true, mfeR: true, maeR: true, barsToOutcome: true },
          }),
        ])
      : [null, null, null];

    // "What happened after", in one sentence, from the joined facts.
    const after = trade
      ? `${STAGE_LABEL[brainStage({ accepted: true, executionRefusal: null, trade })]}: ${trade.tradedSymbol} x${trade.quantity}${trade.realizedR !== null ? `, ${Number(trade.realizedR).toFixed(2)}R` : ''}.`
      : candidate?.executionRefusal
        ? `Not traded: ${candidate.executionRefusal}${candidate.executionDetail ? ` (${candidate.executionDetail})` : ''}.`
        : d.path === 'A'
          ? 'Path A intent: the CEO verdict was recorded in shadow; Path A decided on its own.'
          : 'No execution attempt was recorded (the paper engine was off).';
    const counterfactual = outcome
      ? `${outcome.status}${outcome.actualR !== null ? ` at ${Number(outcome.actualR).toFixed(2)}R` : ''}${outcome.resolvedAt ? ` (resolved ${outcome.resolvedAt.toISOString()})` : ''}.`
      : 'Not resolved yet.';

    const claude = await this.prisma.claudeTradeReview.findFirst({ where: { decisionId: d.id } });
    return { decision: d, candidate, trade, outcome, after, counterfactual, claude };
  }
}
