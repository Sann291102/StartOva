import { withEdge } from '@startova/ai-core';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ExecutionEvaluationOutcome, ExecutionIntentStatus, Prisma } from '@prisma/client';
import { INSTITUTIONAL_RULES_VERSION, type LevelPlan, type SetupPlan, type SetupSide } from '@startova/strategy-core';
import { ContractSelectorService, type TradableContract } from '../autonomous/contract-selector.service';
import { orderErrorText } from '../common/order-error';
import { LeaderElectionService } from '../common/leader-election';
import { omsLinkFailure } from '../connections/link-failure';
import { InstitutionalMeasureService } from '../institutional/institutional-measure.service';
import { LAST_ENTRY } from '../institutional/measure';
import { entryGate, institutionalOn, type EntryGate } from '../institutional/switches';
import { isTradingDay } from '../discipline/market-calendar';
import { PrismaService } from '../prisma/prisma.service';
import { MarketPriceService } from '../sim/market-price.service';
import { OrderService } from '../sim/order.service';
import { ExecutionAccountService } from './execution-account.service';
import { ExecutionControlService } from './execution-control.service';
import { computeDailyDrawdown, computeExposure } from './execution-drawdown';
import { modelPaperFill, reconcileFill } from './execution-fill';
import { assessFreshness } from './execution-freshness';
import { istParts } from './execution-identity';
import { OMS_REJECTED, SESSION_OPEN_MINUTE, SUBMISSION_RAISED, type PolicyCheck } from './execution-policy';
import {
  INSTITUTIONAL_AGENTS, INSTITUTIONAL_OPTIONS, INSTITUTIONAL_STOCKS, INSTITUTIONAL_STRATEGY_ID, INSTITUTIONAL_STRATEGY_NAME, MAX_RETURN_AGE_MS,
  assessSetupEntry, institutionalKey, levelReached, sizeByRisk, type SetupLevels,
} from './institutional-execution';
import { PositionManagerService } from './position-manager.service';
import { intentKey, recordRow, type RecordPlan, type RecordStep, type SetupContract } from './setup-record';
import { evaluateZonePolicy } from './zone-execution';
import { ZoneExecutionService } from './zone-execution.service';

export const INSTITUTIONAL_EXECUTION_JOB = 'institutional-paper-execution';
const TICK_MS = 10_000;
const MAX_PER_PASS = 10;

type Profile = Prisma.ExecutionProfileGetPayload<Record<string, never>>;
type Setup = Prisma.InstitutionalSetupGetPayload<Record<string, never>>;
export interface TraderPass { at: Date; state: 'watching' | 'market_closed' | 'halted' | 'disarmed' | 'ready'; text: string; candidates: number; opened: number }

/**
 * The institutional traders: PAPER trades from the institutional watcher's setups.
 *
 * They have a paper account of their own by default, so none of their positions,
 * losses or limits can block, crowd out or close a trade of the agents that were
 * there before. They share only the parts every agent uses: the paper order
 * engine, the position manager with its two-second stop, the outcome reconciler,
 * the operator's halt and the end-of-day square-off.
 *
 * Exits and recovery run whether or not entries are allowed: switching off never
 * strands an open position.
 */
@Injectable()
export class InstitutionalExecutionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstitutionalExecutionService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly passes = new Map<string, TraderPass>();
  /** Setups a profile refused for a reason that cannot change; logged once. */
  private readonly settled = new Set<string>();
  /** The last refusal of a setup, so the same words are not written every ten seconds. */
  private readonly said = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrderService,
    private readonly marketPrice: MarketPriceService,
    private readonly accounts: ExecutionAccountService,
    private readonly positions: PositionManagerService,
    private readonly control: ExecutionControlService,
    private readonly leader: LeaderElectionService,
    private readonly zone: ZoneExecutionService,
    private readonly contracts: ContractSelectorService,
    private readonly measure: InstitutionalMeasureService,
  ) {}

  onModuleInit(): void {
    if ((process.env.PAPER_EXECUTION_ENABLED ?? 'false').trim().toLowerCase() !== 'true') return;
    this.leader.register(INSTITUTIONAL_EXECUTION_JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  lastPass(profileId: string): TraderPass | null { return this.passes.get(profileId) ?? null; }
  async gate(): Promise<EntryGate> { return entryGate(await this.measure.latest()); }

  async tick(now = new Date()): Promise<void> {
    if (this.running || !this.leader.isLeader(INSTITUTIONAL_EXECUTION_JOB)) return;
    this.running = true;
    try {
      // Stocks before options, so a stock that is held already is not held a second time as an option.
      const profiles = (await this.prisma.executionProfile.findMany({ where: { agent: { in: [...INSTITUTIONAL_AGENTS] }, environment: 'PAPER' } })).sort((a, b) => INSTITUTIONAL_AGENTS.indexOf(a.agent) - INSTITUTIONAL_AGENTS.indexOf(b.agent));
      if (profiles.length === 0) return;
      const gate = institutionalOn() ? await this.gate() : entryGate(null);
      for (const p of profiles) {
        try { this.passes.set(p.id, await this.run(p, gate, now)); } catch (err) { this.logger.error(`${p.name}: pass failed: ${(err as Error).message}`); }
      }
    } catch (err) {
      this.logger.warn(`institutional pass skipped: ${(err as Error).message.split('\n')[0]}`);
    } finally { this.running = false; }
  }

  /** One pass of one profile: recovery, exits, then entries if they are open. Public for tests. */
  async run(profile: Profile, gate: EntryGate, now: Date): Promise<TraderPass> {
    const pass = (state: TraderPass['state'], text: string, candidates = 0, opened = 0): TraderPass => ({ at: now, state, text, candidates, opened });
    await this.zone.recover(profile, now);
    if (profile.agent === INSTITUTIONAL_OPTIONS) await this.exitAtLevels(profile, now);

    if (!gate.allowed) return pass('watching', gate.text);
    if ((await this.control.state()).entriesHalted) return pass('halted', 'An operator has stopped new trades for every agent.');
    if (!profile.enabled) return pass('disarmed', 'This trader is not armed.');
    const minute = istParts(now).minuteOfDay;
    if (!isTradingDay(now) || minute < SESSION_OPEN_MINUTE || minute >= Math.min(LAST_ENTRY, profile.squareOffMinute)) return pass('market_closed', !isTradingDay(now) ? 'The market is closed today.' : minute < SESSION_OPEN_MINUTE ? 'Waiting for the market to open.' : 'No new trade this late in the day.');

    const setups = await this.prisma.institutionalSetup.findMany({
      where: { state: 'returned', biggerResult: 'pass', ruleVersion: INSTITUTIONAL_RULES_VERSION, returnedAt: { gte: new Date(now.getTime() - MAX_RETURN_AGE_MS) }, ...(profile.agent === INSTITUTIONAL_STOCKS ? { kind: 'STOCK' } : {}) },
      orderBy: { returnedAt: 'desc' }, take: 50,
    });
    const taken = new Set((await this.prisma.executionIntent.findMany({ where: { idempotencyKey: { in: setups.map((s) => institutionalKey(profile.id, s.setupKey)) } }, select: { idempotencyKey: true } })).map((i) => i.idempotencyKey));
    const open = setups.filter((s) => !taken.has(institutionalKey(profile.id, s.setupKey)) && !this.settled.has(`${profile.id}|${s.setupKey}`)).slice(0, MAX_PER_PASS);
    let opened = 0;
    for (const s of open) if (await this.tryEntry(profile, s, now)) opened += 1;
    return pass('ready', setups.length === 0 ? 'Watching for a return to an order block.' : `${setups.length} ${setups.length === 1 ? 'setup' : 'setups'} at the block just now.`, setups.length, opened);
  }

  /** Closes an option when its stock or index reaches the level of the setup. Its premium stop stays as a second safety. */
  private async exitAtLevels(profile: Profile, now: Date): Promise<void> {
    const held = await this.prisma.executionPosition.findMany({ where: { profileId: profile.id, state: 'OPEN' }, select: { id: true, intentId: true, symbol: true } });
    if (held.length === 0) return;
    const [records, quotes] = await Promise.all([
      this.prisma.setupRecord.findMany({ where: { tradeKey: { in: held.map((h) => intentKey(h.intentId)) } }, select: { tradeKey: true, side: true, plan: true } }),
      this.marketPrice.liveQuotes(held.map((h) => h.symbol), now).catch(() => []),
    ]);
    for (const h of held) {
      const r = records.find((x) => x.tradeKey === intentKey(h.intentId)), q = quotes.find((x) => x.symbol === h.symbol);
      if (!r || !q?.marketOpen || !q.updatedAt || now.getTime() - q.updatedAt.getTime() > profile.maxQuoteAgeMs) continue;
      const plan = r.plan as unknown as RecordPlan, hit = levelReached(r.side as SetupSide, q.ltp, plan);
      if (hit) await this.positions.requestExit(h.id, hit, `${h.symbol} at ${q.ltp} reached the ${hit === 'STOP' ? 'stop' : 'target'} of the setup (${(hit === 'STOP' ? plan.stop! : plan.target!).toFixed(2)}).`, now);
    }
  }

  private async tryEntry(profile: Profile, setup: Setup, now: Date): Promise<boolean> {
    const symbol = setup.symbol.toUpperCase(), side = setup.side as SetupSide, levels = setup.levels as unknown as SetupLevels;
    const options = profile.agent === INSTITUTIONAL_OPTIONS;
    const refuse = (reason: string, checkId: string | null, checks: PolicyCheck[], final: boolean, outcome: ExecutionEvaluationOutcome = ExecutionEvaluationOutcome.REJECTED) => {
      const key = `${profile.id}|${setup.setupKey}`, words = checkId ?? reason;
      if (final) this.settled.add(key);
      if (this.said.get(key) === words) return false;
      if (this.said.size > 2_000) this.said.clear();
      this.said.set(key, words);
      this.ledger(profile, now, symbol, outcome, reason, checkId, checks, null);
      return false;
    };

    const auth = await this.accounts.authorize({ environment: profile.environment, accountScope: profile.accountScope, accountUserId: profile.accountUserId, symbol, agent: profile.agent }, { allowedSymbols: [symbol], allowedAgents: [...INSTITUTIONAL_AGENTS] });
    if (!auth.authorized) return refuse(auth.reason ?? 'The account did not allow it.', auth.checks.find((c) => !c.passed)?.id ?? null, auth.checks, true, ExecutionEvaluationOutcome.UNAUTHORIZED);

    const quote = await this.marketPrice.liveQuotes([symbol], now).then((q) => q[0] ?? null).catch(() => null);
    const feed = await this.marketPrice.feedFreshness();
    const age = assessFreshness({ now, quotedAt: feed.quotedAt, marketOpen: feed.marketOpen, maxQuoteAgeMs: profile.maxQuoteAgeMs }).checks.find((c) => c.id === 'quote-age');
    const entrySide = side === 'long' ? ('BUY' as const) : ('SELL' as const);
    const quoteAgeMs = quote?.updatedAt ? Math.max(0, now.getTime() - quote.updatedAt.getTime()) : null;
    const spot = quote ? (options ? quote.ltp : modelPaperFill({ side: entrySide, ltp: quote.ltp, bid: quote.bid, ask: quote.ask, quantity: 1, quoteAgeMs, marketOpen: quote.marketOpen, orderType: 'MARKET' }).fillPrice) : 0;
    const minuteOfDay = istParts(now).minuteOfDay;
    const seen = assessSetupEntry({
      now, minuteOfDay, lastEntryMinute: LAST_ENTRY, setup: { side, state: setup.state, returnedAt: setup.returnedAt, biggerResult: setup.biggerResult, levels }, quote,
      entry: spot, maxQuoteAgeMs: profile.maxQuoteAgeMs, feedFresh: age?.passed ?? false, feedDetail: age?.detail ?? 'The age of the feed could not be read.',
    });
    // A live price may still come into order while the return is fresh; the setup itself cannot.
    if (!seen.ok || !seen.plan || !quote) return refuse(seen.reason ?? 'The setup does not hold now.', seen.failedCheckId, seen.checks, ['setup-returned', 'setup-fresh', 'setup-bigger-picture', 'setup-before-cutoff'].includes(seen.failedCheckId ?? ''));
    const plan = seen.plan;

    // ---- what is bought or sold
    let contract: TradableContract | null = null;
    if (options) {
      const found = await this.contracts.resolveOption(symbol, asLevelPlan(plan, side), now);
      if (!found.ok) return refuse(found.detail, 'contract-available', seen.checks, true);
      contract = found.contract;
    }
    const tradedSymbol = contract?.tradedSymbol ?? symbol;
    let instrument;
    try { instrument = await this.marketPrice.resolveInstrument(tradedSymbol); } catch (err) { return refuse(`${tradedSymbol} is not known to the paper engine: ${(err as Error).message}`, 'instrument-unresolvable', seen.checks, false, ExecutionEvaluationOutcome.FAILED); }
    if (instrument.type !== (options ? 'OPTION' : 'EQUITY')) return refuse(`${tradedSymbol} is a ${instrument.type}.`, 'instrument-unresolvable', seen.checks, true);
    const orderSide = options ? ('BUY' as const) : entrySide;
    const price = options ? await this.marketPrice.getPrice(instrument).catch(() => null) : quote;
    if (!price) return refuse(`${tradedSymbol} has no live price.`, 'stock-quote-fresh', seen.checks, false);
    const fillAt = (quantity: number) => modelPaperFill({ side: orderSide, ltp: price.ltp, bid: price.bid, ask: price.ask, quantity, quoteAgeMs, marketOpen: price.marketOpen, orderType: 'MARKET' });
    const entry = fillAt(instrument.lotSize).fillPrice;
    const stop = contract ? contract.tradable.stop : plan.stop, target = contract ? contract.tradable.target : plan.target;
    if (options && !(stop < entry && entry < target)) return refuse('The premium has moved past the plan of this contract.', 'contract-available', seen.checks, false);

    // ---- size and limits
    const facts = await this.zone.gatherFacts(profile, instrument.id, now);
    const sameName = await this.prisma.executionPosition.count({ where: { userId: profile.accountUserId, symbol, state: { in: ['OPEN', 'EXITING'] } } });
    const size = sizeByRisk({ equity: facts.walletEquity, riskPct: Number(profile.riskPerTradePct), allocationPct: Number(profile.capitalAllocationPct), entry, stop, lotSize: instrument.lotSize });
    const sized = fillAt(Math.max(size.quantity, instrument.lotSize)), cost = sized.fillPrice * size.quantity;
    const policy = evaluateZonePolicy({
      enabled: profile.enabled, environment: profile.environment, minuteOfDay, marketOpen: quote.marketOpen, squareOffMinute: profile.squareOffMinute,
      maxOpenPositions: profile.maxOpenPositions, maxOrdersPerDay: profile.maxOrdersPerDay, maxLossPerDay: Number(profile.maxLossPerDay), openPositions: facts.profileOpenPositions, ordersToday: facts.ordersToday,
      realizedPnlToday: facts.realizedPnlToday, drawdown: computeDailyDrawdown(facts.tradesToday, facts.walletEquity - facts.realizedPnlToday), maxDrawdownPct: num(profile.maxDrawdownPct),
      exposure: computeExposure({ openPremiumAtRisk: facts.profileOpenNotional, proposedCost: cost, walletEquity: facts.walletEquity }), maxPortfolioExposurePct: num(profile.maxPortfolioExposurePct),
      accountExposure: computeExposure({ openPremiumAtRisk: facts.accountOpenNotional, proposedCost: cost, walletEquity: facts.walletEquity }), accountMaxExposurePct: 100,
      symbolOpenOnAccount: facts.symbolOpenOnAccount || sameName > 0, riskPlanOk: size.quantity > 0, riskPlanReason: size.reason, riskPlanCheckId: size.checkId, estimatedCost: cost, availableCash: facts.availableCash,
    });
    const gates = [...seen.checks, ...policy.checks];
    // A limit is no property of the setup: it may be free again while the return is still fresh.
    if (!policy.allowed) return refuse(policy.reason ?? 'A limit is reached.', policy.failedCheckId, gates, false);

    // ---- decision, record, order. The record comes first: no trade without its setup.
    const kept: SetupContract | null = contract ? { symbol: tradedSymbol, optionType: contract.optionType!, strike: contract.strike!, expiry: tradedSymbol.split(':')[1].replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'), entry, stop, target } : null;
    let intentId: string;
    try {
      intentId = await this.prisma.$transaction(async (tx) => {
        const created = await tx.executionIntent.create({
          data: {
            profileId: profile.id, idempotencyKey: institutionalKey(profile.id, setup.setupKey), status: ExecutionIntentStatus.PROPOSED, environment: 'PAPER', agent: profile.agent,
            strategyId: INSTITUTIONAL_STRATEGY_ID, strategyName: INSTITUTIONAL_STRATEGY_NAME, strategyVersion: INSTITUTIONAL_RULES_VERSION, symbol, underlyingSpot: quote.ltp, side: orderSide,
            instrumentKind: options ? 'OPTION' : 'EQUITY', optionType: contract?.optionType ?? null, strike: contract?.strike ?? null, expiry: contract?.expiry ?? null, bias: side === 'long' ? 'bullish' : 'bearish',
            contractSymbol: tradedSymbol, lots: size.quantity / instrument.lotSize, quantity: size.quantity, productType: 'MIS', orderType: 'MARKET', confidence: null,
            rationale: [`${side === 'long' ? 'Long' : 'Short'} setup on ${symbol}: ${INSTITUTIONAL_STRATEGY_NAME.toLowerCase()}.`], decidedAt: now, walletEquity: facts.walletEquity, allocatedCapital: cost,
            riskBudget: Math.abs(entry - stop) * size.quantity, rewardTarget: Math.abs(target - entry) * size.quantity, plannedEntryPrice: entry, stopPrice: stop, targetPrice: target,
            riskPlan: { setup: plan, size } as unknown as Prisma.InputJsonValue, fillModel: sized as unknown as Prisma.InputJsonValue, confirmations: gates as unknown as Prisma.InputJsonValue,
            evidence: { setupId: setup.id, steps: setup.steps, nextPool: levels.nextPool } as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });
        await tx.setupRecord.create({
          data: recordRow({
            tradeKey: intentKey(created.id), agent: profile.agent, strategyId: INSTITUTIONAL_STRATEGY_ID, strategyName: INSTITUTIONAL_STRATEGY_NAME, ruleVersion: INSTITUTIONAL_RULES_VERSION, symbol, timeframe: '5m', side,
            decidedAt: now, candleAt: setup.returnedAt!, steps: setup.steps as unknown as RecordStep[], plan: { entry: plan.entry, stop: plan.stop, target: plan.target }, contract: kept, proof: setup.proof,
          }),
        });
        return created.id;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return false; // another pass has it
      return refuse(`The setup could not be stored, so no order was placed: ${(err as Error).message.split('\n')[0]}`, null, gates, false, ExecutionEvaluationOutcome.FAILED);
    }

    try {
      const order = await withEdge('api.institutional-execution->api.paper-oms', () => this.orders.placeOrder(profile.accountUserId, { symbol: tradedSymbol, side: orderSide, type: 'MARKET', quantity: size.quantity, productType: 'MIS', placedByAgent: profile.agent, executionIntentId: intentId }), { isLinkFailure: omsLinkFailure });
      const filled = order.status === 'FILLED' && order.avgFillPrice != null, rejected = order.status === 'REJECTED', paid = Number(order.avgFillPrice);
      await this.prisma.$transaction(async (tx) => {
        await tx.executionIntent.update({
          where: { id: intentId },
          data: {
            status: rejected ? ExecutionIntentStatus.FAILED : filled ? ExecutionIntentStatus.FILLED : ExecutionIntentStatus.SUBMITTED, submittedAt: new Date(),
            fillModel: { ...sized, reconciliation: reconcileFill(sized, filled ? paid : null) } as unknown as Prisma.InputJsonValue,
            ...(rejected ? { rejectReason: `The paper engine refused the order: ${order.rejectReason ?? 'no reason given'}`, rejectCheckId: OMS_REJECTED } : {}),
          },
        });
        if (!filled) return;
        await tx.executionOutcome.create({ data: { intentId, entryPrice: paid, quantity: order.filledQuantity, realizedPnl: 0, charges: order.charges ?? 0, result: 'OPEN', exitReason: 'PENDING', entryAt: new Date() } });
        await tx.executionPosition.create({
          data: {
            intentId, profileId: profile.id, userId: profile.accountUserId, instrumentId: instrument.id, contractSymbol: tradedSymbol, productType: 'MIS', symbol, optionType: contract?.optionType ?? null, state: 'OPEN',
            quantity: order.filledQuantity, initialQuantity: order.filledQuantity, entryPrice: paid, entryAt: new Date(), stopPrice: stop, targetPrice: Math.max(0.05, target),
            highWaterPrice: paid, lowWaterPrice: paid, lastPrice: paid, lastPriceAt: new Date(), unrealizedPnl: 0,
          },
        });
      });
      const words = `${order.status}: ${orderSide} ${size.quantity} ${tradedSymbol}; stop ${stop.toFixed(2)}, target ${target.toFixed(2)}.`;
      this.ledger(profile, now, symbol, rejected ? ExecutionEvaluationOutcome.FAILED : filled ? ExecutionEvaluationOutcome.FILLED : ExecutionEvaluationOutcome.SUBMITTED, words, rejected ? OMS_REJECTED : null, gates, intentId);
      this.logger.log(`${profile.name}: ${words}`);
      return filled;
    } catch (err) {
      const message = orderErrorText(err);
      await this.prisma.executionIntent.update({ where: { id: intentId }, data: { status: ExecutionIntentStatus.FAILED, rejectReason: `Submission raised: ${message}`, rejectCheckId: SUBMISSION_RAISED } });
      this.ledger(profile, now, symbol, ExecutionEvaluationOutcome.FAILED, `Submission raised: ${message}`, SUBMISSION_RAISED, gates, intentId);
      this.logger.error(`${profile.name}: ${tradedSymbol} was not submitted: ${message}`);
      return false;
    }
  }

  /** What was judged and why. Never stops a decision. */
  private ledger(p: Profile, at: Date, symbol: string, outcome: ExecutionEvaluationOutcome, reason: string, checkId: string | null, gates: PolicyCheck[], intentId: string | null): void {
    void this.prisma.executionEvaluationLog.create({ data: { profileId: p.id, agent: p.agent, symbol, at, outcome, reason, checkId, strategyId: INSTITUTIONAL_STRATEGY_ID, strategyName: INSTITUTIONAL_STRATEGY_NAME, gates: gates as unknown as Prisma.InputJsonValue, intentId } })
      .catch((err: Error) => this.logger.warn(`ledger row not written: ${err.message.split('\n')[0]}`));
  }
}

const num = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));

/** The plan in the shape the contract selector reads. */
function asLevelPlan(p: SetupPlan, direction: SetupSide): LevelPlan {
  const sign = direction === 'long' ? 1 : -1, atr = p.risk / p.riskAtr;
  return {
    direction, entry: p.entry, stop: p.stop, target: p.target, riskPerUnit: p.risk, rewardPerUnit: p.risk * p.rewardR, plannedRR: p.rewardR, atr, riskAtr: p.riskAtr, targetAtr: p.riskAtr * p.rewardR,
    firstRewardPrice: p.entry + sign * p.risk, anchor: { archetype: 'sweep-reclaim', level: p.stop, note: 'Beyond the end of the sweep' },
  } as LevelPlan;
}
