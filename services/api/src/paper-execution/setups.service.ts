import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Bar, SetupSide } from '@startova/strategy-core';
import { agentName } from '../common/agent-names';
import { LeaderElectionService } from '../common/leader-election';
import { indicators } from '../institutional/proof';
import { PrismaService } from '../prisma/prisma.service';
import { parseOptionSymbol } from '../sim/market-price.service';
import { StructureScanService } from '../workstation/structure-scan.service';
import { AUTONOMOUS_AGENT } from './execution-ownership';
import {
  brainKey, closedBy, forReader, intentKey, recordRow, ruleSteps, storedRules, zoneSteps,
  type NewSetupRecord, type SetupContract, type SetupLive, type SetupView,
} from './setup-record';

export const SETUP_KEEPER_JOB = 'agent-setup-keeper';
const TICK_MS = 10_000;
/** Trades this old are still picked up by the timer; an older one gets its record when somebody opens it. */
const LOOKBACK_MS = 3 * 86_400_000;
const PER_TICK = 4;
/** A candle source that did not answer is asked again after this long, not every tick. */
const RETRY_MS = 60_000;
const DAY = 86_400_000;

/** Why a click shows no setup. */
export type NoSetup = 'not_an_agent' | 'no_record' | 'busy';
export type SetupAnswer = { status: 'ok'; setup: SetupView } | { status: 'none'; reason: NoSetup; text: string };
const NONE: Record<NoSetup, string> = {
  not_an_agent: 'You placed this one yourself, so there is no agent setup to draw.',
  no_record: 'The setup of this trade is not recorded, so nothing is drawn. The candles of that time could not be read.',
  busy: 'The price feed is busy right now, so the candles of this trade cannot be read yet. The setup is drawn as soon as they can.',
};

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

/**
 * Keeps the setup of every agent trade, whichever agent made it, and hands it out
 * when an order, a position or a closed trade is opened.
 *
 * The agents that already trade are not touched: this only READS their decisions,
 * within seconds of an entry, together with the candles that had closed by then.
 * An institutional trader writes its own record before its order.
 */
@Injectable()
export class SetupsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SetupsService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly later = new Map<string, number>();
  /** The feed's limit is that of the whole account, so until then nobody here asks it for candles. */
  private busyUntil = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    private readonly scan: StructureScanService,
  ) {}

  onModuleInit(): void {
    if ((process.env.SETUP_KEEPER ?? 'on').trim().toLowerCase() === 'off') return;
    this.leader.register(SETUP_KEEPER_JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async tick(now = Date.now()): Promise<void> {
    if (this.running || now < this.busyUntil || !this.leader.isLeader(SETUP_KEEPER_JOB)) return;
    this.running = true;
    try {
      const missing = (await this.missing(now)).filter((k) => (this.later.get(k) ?? 0) <= now).slice(0, PER_TICK);
      for (const key of missing) {
        const kept = await this.keep(key, now).catch((err: Error) => { this.logger.warn(`${key}: ${err.message.split('\n')[0]}`); return false; });
        if (now < this.busyUntil) break; // the next trade would only be refused too
        if (!kept) this.later.set(key, now + RETRY_MS);
      }
    } catch (err) {
      this.logger.warn(`setup keeper skipped: ${(err as Error).message.split('\n')[0]}`);
    } finally { this.running = false; }
  }

  private async missing(now: number): Promise<string[]> {
    const since = new Date(now - LOOKBACK_MS);
    const [intents, trades] = await Promise.all([
      this.prisma.executionIntent.findMany({ where: { decidedAt: { gte: since }, status: { in: ['FILLED', 'CLOSED', 'SUBMITTED'] } }, select: { id: true }, orderBy: { decidedAt: 'desc' }, take: 500 }),
      this.prisma.autonomousTrade.findMany({ where: { createdAt: { gte: since }, entryOrderId: { not: null } }, select: { id: true }, orderBy: { createdAt: 'desc' }, take: 500 }),
    ]);
    const keys = [...intents.map((i) => intentKey(i.id)), ...trades.map((t) => brainKey(t.id))];
    if (keys.length === 0) return [];
    const kept = new Set((await this.prisma.setupRecord.findMany({ where: { tradeKey: { in: keys } }, select: { tradeKey: true } })).map((r) => r.tradeKey));
    for (const k of this.later.keys()) if (kept.has(k) || !keys.includes(k)) this.later.delete(k);
    return keys.filter((k) => !kept.has(k));
  }

  /** Reads one decision and stores its setup. False when its candles cannot be read now. */
  private async keep(key: string, now = Date.now()): Promise<boolean> {
    const id = key.slice(key.indexOf(':') + 1);
    const row = key.startsWith('brain:') ? await this.fromBrain(id, now) : await this.fromIntent(id, now);
    if (!row) return false;
    // Two readers may arrive together; the first one stays.
    await this.prisma.setupRecord.createMany({ data: [recordRow(row)], skipDuplicates: true });
    return true;
  }

  private async barsAt(symbol: string, at: Date, now: number): Promise<Bar[] | null> {
    // A trade of today asks for the scan's own eight days, which the bridge has already: no further call to the broker.
    const raw = await this.scan.fetchCandles(symbol, Math.floor((Date.now() - at.getTime()) / DAY) + 8);
    if (raw === 'busy') this.busyUntil = now + RETRY_MS;
    if (raw === null || typeof raw === 'string') return null; // no answer, an expired login, or the feed is busy
    const bars = closedBy(raw, at.getTime()).sort((a, b) => a.t - b.t);
    return bars.length ? bars : null;
  }

  private async fromIntent(id: string, now: number): Promise<NewSetupRecord | null> {
    const i = await this.prisma.executionIntent.findUnique({ where: { id } });
    if (!i) return null;
    const bars = await this.barsAt(i.symbol, i.decidedAt, now);
    if (!bars) return null;
    const side: SetupSide = i.bias === 'bearish' ? 'short' : 'long';
    const contract = contractOf(i.contractSymbol, i.optionType, num(i.plannedEntryPrice), num(i.stopPrice), num(i.targetPrice));
    const base = {
      tradeKey: intentKey(i.id), agent: i.agent, strategyId: i.strategyId ?? i.agent, strategyName: i.strategyName ?? agentName(i.agent), ruleVersion: i.strategyVersion ?? 'not recorded',
      symbol: i.symbol, side, decidedAt: i.decidedAt, contract, proof: { at: i.decidedAt.toISOString(), items: indicators(bars) },
      plan: contract ? { entry: num(i.underlyingSpot) ?? bars[bars.length - 1].c, stop: null, target: null } : { entry: num(i.plannedEntryPrice) ?? bars[bars.length - 1].c, stop: num(i.stopPrice), target: num(i.targetPrice) },
    };
    if (i.decisionRecordId) {
      const record = await this.prisma.decisionRecord.findUnique({ where: { id: i.decisionRecordId } });
      const zone = record?.zoneId ? await this.prisma.structureZone.findUnique({ where: { id: record.zoneId } }) : null;
      if (record && zone) {
        const checks = Array.isArray(record.checks) ? (record.checks as unknown as Array<{ key: string; result: string }>) : [];
        const steps = zoneSteps({ side: side === 'long' ? 'bull' : 'bear', zone: { top: Number(zone.top), bottom: Number(zone.bottom), formedAt: zone.formedAt }, candleAt: record.candleAt, checks }, bars);
        return { ...base, timeframe: '5m', candleAt: record.candleAt, steps };
      }
    }
    const read = ruleSteps(storedRules(i.confirmations, i.strategyId), bars, side);
    return { ...base, timeframe: '15m', candleAt: new Date(read.candleAt ?? bars[bars.length - 1].t), steps: read.steps };
  }

  private async fromBrain(id: string, now: number): Promise<NewSetupRecord | null> {
    const t = await this.prisma.autonomousTrade.findUnique({ where: { id }, include: { candidate: true } });
    if (!t) return null;
    const at = t.candidate.decidedAt, bars = await this.barsAt(t.symbol, at, now);
    if (!bars) return null;
    const side: SetupSide = (t.candidate.direction ?? (t.optionType === 'PE' ? 'short' : t.direction)) === 'short' ? 'short' : 'long';
    const contract = contractOf(t.tradedSymbol, t.optionType, num(t.plannedEntry), num(t.initialStop), num(t.initialTarget));
    const read = ruleSteps(storedRules(t.candidate.confirmed, t.candidate.setupId), bars, side);
    return {
      tradeKey: brainKey(t.id), agent: AUTONOMOUS_AGENT, strategyId: t.candidate.setupId, strategyName: t.candidate.setupName, ruleVersion: t.candidate.setupVersion,
      symbol: t.symbol, timeframe: '15m', side, decidedAt: at, candleAt: new Date(read.candleAt ?? bars[bars.length - 1].t), steps: read.steps, contract,
      plan: { entry: num(t.indexEntry) ?? num(t.plannedEntry)!, stop: num(t.indexStop) ?? (contract ? null : num(t.initialStop)), target: num(t.indexTarget) ?? (contract ? null : num(t.initialTarget)) },
      proof: { at: at.toISOString(), items: indicators(bars) },
    };
  }

  // ------------------------------------------------------------------ reading

  /** The setup behind one of the caller's own orders, entry or exit. */
  async ofOrder(userId: string, orderId: string): Promise<SetupAnswer> {
    const o = await this.prisma.order.findFirst({ where: { id: orderId, userId }, select: { id: true, instrumentId: true, placedAt: true, executionIntentId: true, exitOfIntentId: true, closedBySystem: true } });
    if (!o) throw new NotFoundException('There is no such order on this account.');
    const intent = o.executionIntentId ?? o.exitOfIntentId;
    if (intent) return this.answer(userId, intentKey(intent));
    const brain = await this.prisma.autonomousTrade.findFirst({ where: { OR: [{ entryOrderId: o.id }, { exitOrderId: o.id }] }, select: { id: true } });
    if (brain) return this.answer(userId, brainKey(brain.id));
    // StartOva closed it at the end of the day: the setup is that of the position it closed.
    if (o.closedBySystem) {
      const p = await this.prisma.executionPosition.findFirst({ where: { userId, instrumentId: o.instrumentId, entryAt: { lte: o.placedAt } }, orderBy: { entryAt: 'desc' }, select: { intentId: true } });
      if (p) return this.answer(userId, intentKey(p.intentId));
      const t = await this.brainTradeOf(userId, o.instrumentId, o.placedAt);
      if (t) return this.answer(userId, brainKey(t));
    }
    return none('not_an_agent');
  }

  /** The setup behind one of the caller's own open positions. */
  async ofPosition(userId: string, positionId: string): Promise<SetupAnswer> {
    const p = await this.prisma.position.findFirst({ where: { id: positionId, userId }, select: { instrumentId: true, productType: true, quantity: true } });
    if (!p) throw new NotFoundException('There is no such position on this account.');
    const managed = await this.prisma.executionPosition.findFirst({ where: { userId, instrumentId: p.instrumentId, productType: p.productType, state: { in: ['OPEN', 'EXITING'] } }, orderBy: { entryAt: 'desc' }, select: { intentId: true } });
    if (managed) return this.answer(userId, intentKey(managed.intentId));
    const t = await this.brainTradeOf(userId, p.instrumentId, null);
    if (t) return this.answer(userId, brainKey(t));
    // The agent closed it while its chart was open: the setup is still that of the trade it was.
    if (Number(p.quantity) === 0) {
      const last = await this.prisma.executionPosition.findFirst({ where: { userId, instrumentId: p.instrumentId, productType: p.productType }, orderBy: { entryAt: 'desc' }, select: { intentId: true } });
      if (last) return this.answer(userId, intentKey(last.intentId));
    }
    return none('not_an_agent');
  }

  /** Any agent trade by its key, for the owner's admin accounts alone. */
  async ofTrade(userId: string, key: string): Promise<SetupAnswer> {
    if (!(await this.isAdmin(userId))) throw new NotFoundException('There is no such setup.');
    return this.answer(userId, key);
  }

  /** The brain keeps no account on its trade, so the account is read from its entry order. */
  private async brainTradeOf(userId: string, instrumentId: string, before: Date | null): Promise<string | null> {
    const trades = await this.prisma.autonomousTrade.findMany({
      where: { instrumentId, entryOrderId: { not: null }, ...(before ? { createdAt: { lte: before } } : { positionStatus: 'OPEN' }) },
      orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, entryOrderId: true },
    });
    if (trades.length === 0) return null;
    const own = new Set((await this.prisma.order.findMany({ where: { userId, id: { in: trades.map((t) => t.entryOrderId!) } }, select: { id: true } })).map((o) => o.id));
    return trades.find((t) => own.has(t.entryOrderId!))?.id ?? null;
  }

  async isAdmin(userId: string): Promise<boolean> {
    return (await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } }))?.isAdmin === true;
  }

  private async answer(userId: string, key: string): Promise<SetupAnswer> {
    const read = () => this.prisma.setupRecord.findUnique({ where: { tradeKey: key } });
    let row = await read();
    // Opened within seconds of the trade, or a trade from before setups were kept.
    if (!row && Date.now() >= this.busyUntil && (await this.keep(key).catch(() => false))) row = await read();
    if (!row) return none(Date.now() < this.busyUntil ? 'busy' : 'no_record');
    const [live, admin] = await Promise.all([this.live(key), this.isAdmin(userId)]);
    return { status: 'ok', setup: forReader(row, live, agentName(row.agent), admin) };
  }

  private async live(key: string): Promise<SetupLive | null> {
    const id = key.slice(key.indexOf(':') + 1);
    if (key.startsWith('brain:')) {
      const t = await this.prisma.autonomousTrade.findUnique({ where: { id } });
      return t && {
        status: t.positionStatus === 'OPEN' ? 'open' : 'closed', quantity: t.filledQuantity ?? t.quantity, entry: num(t.actualFillPrice), entryAt: iso(t.entryAt), stop: num(t.currentStop),
        exit: num(t.exitPrice), exitAt: iso(t.exitAt), exitReason: t.exitReason, realizedPnl: num(t.realizedPnl),
      };
    }
    const p = await this.prisma.executionPosition.findUnique({ where: { intentId: id }, include: { intent: { select: { outcome: true } } } });
    const out = p?.intent.outcome;
    return p && {
      status: out?.exitAt ? 'closed' : 'open', quantity: p.initialQuantity ?? p.quantity, entry: num(p.entryPrice), entryAt: iso(p.entryAt), stop: num(p.trailPrice) ?? num(p.stopPrice),
      exit: out?.exitAt ? num(out.exitPrice) : null, exitAt: iso(out?.exitAt), exitReason: out?.exitAt ? out.exitReason : null, realizedPnl: out?.exitAt ? num(out.realizedPnl) : null,
    };
  }
}

const none = (reason: NoSetup): SetupAnswer => ({ status: 'none', reason, text: NONE[reason] });

function contractOf(symbol: string, optionType: string | null, entry: number | null, stop: number | null, target: number | null): SetupContract | null {
  const o = optionType ? parseOptionSymbol(symbol) : null;
  if (!o || entry === null || stop === null || target === null) return null;
  return { symbol, optionType: o.optionType, strike: o.strike, expiry: o.expiryIso, entry, stop, target };
}
