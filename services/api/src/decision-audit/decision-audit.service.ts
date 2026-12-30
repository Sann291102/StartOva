import { Injectable } from '@nestjs/common';
import type { Candle } from '@startova/types';
import { PrismaService } from '../prisma/prisma.service';
import { classify, marketAt, summarise, weigh, type AuditSummary, type CheckResult, type DecisionCase, type DecisionClass, type Weighed } from './decision-audit';

/** The index every decision is set beside. */
const MARKET = 'NIFTY';
/** More than a day of either agent has produced. */
const MOST = 1_000;
const IST = '+05:30';

export type AuditedDecision = DecisionCase & { class: DecisionClass; because: string[]; evidence: Weighed };
export interface DecisionAudit { day: string; market: string; marketBars: number; zone: { summary: AuditSummary; decisions: AuditedDecision[] }; index: { summary: AuditSummary; decisions: AuditedDecision[] }; missing: string[] }

type Json = Record<string, unknown>;
const rows = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object' && !Array.isArray(x)) : []);
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const number = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const verdict = (v: unknown): CheckResult => (v === 'pass' || v === 'fail' ? v : 'not_assessed');

/**
 * Reads what both paper agents recorded about one day and audits it. Nothing is written and
 * nothing is reconstructed: a field that was not stored is named in `missing`.
 *
 * For the owner and operators. The paper book of the agents is never shown to a customer.
 */
@Injectable()
export class DecisionAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async day(day: string): Promise<DecisionAudit> {
    const from = new Date(`${day}T00:00:00${IST}`), to = new Date(from.getTime() + 86_400_000);
    const bars = await this.bars(from, to), missing: string[] = [];
    if (!bars.some((b) => b.timestamp >= from)) missing.push(`No 15-minute candles of ${MARKET} are stored for ${day}, so no decision can be set beside the market`);
    const [zone, index] = await Promise.all([this.zone(from, to, bars), this.index(from, to, bars)]);
    if (!zone.length) missing.push('No decision of the zone agent is recorded on this day');
    if (!index.length) missing.push('No candidate of the index agent is recorded on this day');
    const done = (cases: DecisionCase[]) => ({ summary: summarise(cases), decisions: cases.map((c) => ({ ...c, ...classify(c), evidence: weigh(c) })) });
    return { day, market: MARKET, marketBars: bars.filter((b) => b.timestamp >= from).length, zone: done(zone), index: done(index), missing };
  }

  private async bars(from: Date, to: Date): Promise<Candle[]> {
    const found = await this.prisma.candle.findMany({
      where: { instrument: { symbol: MARKET }, timeframe: '15m', bucketStart: { gte: new Date(from.getTime() - 7 * 86_400_000), lt: to } }, orderBy: { bucketStart: 'asc' },
      select: { bucketStart: true, open: true, high: true, low: true, close: true, volume: true },
    });
    return found.map((c) => ({ timestamp: c.bucketStart, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close), volume: Number(c.volume) }));
  }

  /** One row per decision of the zone agent: the checks of the record it acted on, and its own. */
  private async zone(from: Date, to: Date, bars: Candle[]): Promise<DecisionCase[]> {
    const intents = await this.prisma.executionIntent.findMany({
      where: { decidedAt: { gte: from, lt: to }, decisionRecordId: { not: null } }, orderBy: { decidedAt: 'asc' }, take: MOST,
      select: {
        id: true, decidedAt: true, symbol: true, contractSymbol: true, bias: true, side: true, status: true, strategyName: true, strategyVersion: true, rejectCheckId: true, rejectReason: true, evidence: true, confirmations: true, decisionRecordId: true, plannedEntryPrice: true, stopPrice: true, quantity: true, regime: true, confidence: true,
        outcome: { select: { entryPrice: true, exitPrice: true, exitReason: true, realizedPnl: true, holdingSeconds: true } },
      },
    });
    const records = new Map((await this.prisma.decisionRecord.findMany({ where: { id: { in: intents.flatMap((i) => (i.decisionRecordId ? [i.decisionRecordId] : [])) } }, select: { id: true, candleAt: true, checks: true } })).map((r) => [r.id, r]));
    return intents.map((i): DecisionCase => {
      const record = records.get(i.decisionRecordId!), evidence = (i.evidence ?? {}) as Json, gating = new Set(Array.isArray(evidence.gating) ? evidence.gating : []);
      const pnl = number(i.outcome?.realizedPnl), planned = number(i.plannedEntryPrice), stop = number(i.stopPrice), risk = planned !== null && stop !== null ? Math.abs(planned - stop) * i.quantity : 0;
      return {
        id: i.id, path: 'zone', at: i.decidedAt.toISOString(), symbol: i.symbol, direction: i.bias === 'bearish' ? 'short' : 'long', contract: null, strategy: i.strategyName ?? 'not recorded', ruleVersion: i.strategyVersion, executed: i.outcome !== null, refusedBy: i.outcome ? null : { id: i.rejectCheckId ?? i.status, detail: i.rejectReason },
        candleAt: record?.candleAt.toISOString() ?? null, candleAgeMinutes: record ? (i.decidedAt.getTime() - record.candleAt.getTime()) / 60_000 : null, regime: i.regime,
        rules: rows(evidence.recordChecks ?? record?.checks).map((c) => ({ key: text(c.key), label: text(c.label), result: verdict(c.result), detail: text(c.detail), gating: gating.has(text(c.key)) })),
        risk: rows(i.confirmations).map((c) => ({ id: text(c.id), label: text(c.label), passed: c.passed === true, detail: text(c.detail) })),
        committee: null, confidence: i.confidence, market: marketAt(MARKET, bars, i.decidedAt),
        result: i.outcome && { plannedEntry: planned, fill: number(i.outcome.entryPrice), exit: number(i.outcome.exitPrice), exitReason: i.outcome.exitReason, pnl, r: pnl !== null && risk > 0 ? pnl / risk : null, minutes: i.outcome.holdingSeconds === null ? null : Math.round(i.outcome.holdingSeconds / 60) },
      };
    });
  }

  /** One row per accepted plan of the index agent, with the vote of the committee and the trade. */
  private async index(from: Date, to: Date, bars: Candle[]): Promise<DecisionCase[]> {
    const found = await this.prisma.autonomousCandidate.findMany({
      where: { decidedAt: { gte: from, lt: to }, accepted: true }, orderBy: { decidedAt: 'asc' }, take: MOST,
      select: {
        id: true, decidedAt: true, signalBarAt: true, symbol: true, bias: true, setupName: true, setupVersion: true, regime: true, quality: true, confirmed: true, unmet: true, invalidated: true, executionRefusal: true, executionDetail: true, executionChecks: true,
        trade: { select: { createdAt: true, tradedSymbol: true, plannedEntry: true, actualFillPrice: true, exitPrice: true, exitReason: true, realizedPnl: true, realizedR: true, holdingSeconds: true, entryOrderId: true } },
      },
    });
    const votes = new Map((await this.prisma.traderCeoDecision.findMany({ where: { candidateId: { in: found.map((c) => c.id) } }, select: { candidateId: true, verdict: true, supporting: true, opposing: true, contributors: true } })).map((d) => [d.candidateId, d]));
    const rule = (v: unknown, result: CheckResult) => rows(v).map((r) => ({ key: text(r.ruleId), label: text(r.ruleId).replace(/_/g, ' '), result, detail: text(r.note), gating: true }));
    return found.map((c): DecisionCase => {
      const vote = votes.get(c.id), t = c.trade?.entryOrderId ? c.trade : null;
      return {
        id: c.id, path: 'index', at: c.decidedAt.toISOString(), symbol: c.symbol, direction: c.bias === 'bearish' ? 'short' : 'long', contract: t?.tradedSymbol ?? null, strategy: c.setupName, ruleVersion: c.setupVersion, executed: t !== null, refusedBy: t ? null : { id: c.executionRefusal ?? 'not-attempted', detail: c.executionDetail },
        candleAt: c.signalBarAt?.toISOString() ?? null, candleAgeMinutes: c.signalBarAt ? ((t?.createdAt ?? c.decidedAt).getTime() - c.signalBarAt.getTime()) / 60_000 : null, regime: c.regime,
        rules: [...rule(c.confirmed, 'pass'), ...rule(c.unmet, 'fail'), ...rule(c.invalidated, 'fail')],
        risk: rows(c.executionChecks).map((r) => ({ id: text(r.id), label: text(r.label) || text(r.id), passed: r.passed === true, detail: text(r.detail) })),
        committee: vote ? { verdict: vote.verdict, supporting: vote.supporting, opposing: vote.opposing, contributors: rows(vote.contributors).map((m) => ({ id: text(m.id), stance: text(m.stance), detail: text(m.detail) })) } : null,
        confidence: null, market: marketAt(MARKET, bars, c.decidedAt),
        result: t && { plannedEntry: number(t.plannedEntry), fill: number(t.actualFillPrice), exit: number(t.exitPrice), exitReason: t.exitReason, pnl: number(t.realizedPnl), r: number(t.realizedR), minutes: t.holdingSeconds === null ? null : Math.round(t.holdingSeconds / 60) },
      };
    });
  }
}
