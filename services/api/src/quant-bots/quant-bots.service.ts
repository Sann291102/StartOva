import { emitHeartbeat } from '@startova/ai-core';
import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import type { Prisma, QuantBot } from '@prisma/client';
import { INDEX_DAYS, closeVolatility, decideRange, decideSpread, decideStraddle, oneMinuteCheck, stakeDip, stakeSteady, stakeTrend, type Check, type OptionDecision } from '@startova/strategy-core';
import { istDateKey } from '@startova/market-data';
import { LeaderElectionService } from '../common/leader-election';
import { DisciplineService } from '../discipline/discipline.service';
import { ExecutionControlService } from '../paper-execution/execution-control.service';
import { PrismaService } from '../prisma/prisma.service';
import { MarketPriceService, buildOptionSymbol } from '../sim/market-price.service';
import { OrderService } from '../sim/order.service';
import { FUND, INDEX_KINDS, KINDS, LIMITS, isWeeklyExpiry, phaseOf, quantBotsOn, tradingDayBefore, type Kind } from './quant-bots';
import { QuantMarketService, type NiftyChain } from './quant-market.service';
import { QuantTradesService, type PlanLeg } from './quant-trades.service';

const JOB = 'api-quant-bots';
const COMPONENT = 'api.quant-bots';
const TICK_MS = 30_000;
const SUMS_MS = 30_000;
const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
interface Say { act: 'trade' | 'wait' | 'hold'; why: string; checks: Check[] }

/**
 * Six fixed rules that trade on paper by themselves, for admins while it is being tried.
 *
 * A bot decides once a day, and the decision is stored with its numbers before anything is
 * bought. No model takes part. New trades stay inside the limits of `LIMITS`, the person's
 * own trading limits and the general stop switch; an open trade is looked after whatever
 * happens, also when the bot is switched off.
 */
@Injectable()
export class QuantBotsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QuantBotsService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** Shared by everybody who looks, safe to lose. */
  private sums: { at: number; read: Promise<Awaited<ReturnType<QuantBotsService['readSums']>>> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    private readonly market: QuantMarketService,
    private readonly trades: QuantTradesService,
    private readonly prices: MarketPriceService,
    private readonly orders: OrderService,
    private readonly control: ExecutionControlService,
    private readonly discipline: DisciplineService,
  ) {}

  onModuleInit(): void {
    if (!quantBotsOn()) return;
    this.leader.register(JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private async tick(): Promise<void> {
    if (this.running || !this.leader.isLeader(JOB)) return;
    this.running = true;
    try { await this.pass(new Date()); emitHeartbeat(COMPONENT, 'ok', { detail: 'looked at the clock and at every open trade' }); } catch (err) { this.logger.error('quant bots: the pass failed', err as Error); emitHeartbeat(COMPONENT, 'error', { error: 'the pass failed' }); } finally { this.running = false; }
  }

  // ---------------------------------------------------------------- the day's work

  async pass(now: Date): Promise<void> {
    // First what is already there: a trade cut off in the middle, one that is closing, one the expiry day has closed.
    for (const t of await this.prisma.quantBotTrade.findMany({ where: { state: { not: 'closed' } }, select: { id: true, state: true, openedAt: true } })) {
      try {
        // A plan is only good at the prices it was made at.
        if (t.state === 'opening' && now.getTime() - t.openedAt.getTime() > 5 * 60_000) await this.prisma.quantBotTrade.updateMany({ where: { id: t.id, state: 'opening' }, data: { state: 'closing', note: 'Not opened: it was cut off in the middle.' } });
        else if (t.state === 'opening') { await this.trades.carryOut(t.id); continue; }
        await this.trades.finish(t.id);
      } catch (err) { this.logger.warn(`quant bot trade ${t.id}: ${(err as Error).message}`); }
    }
    const phase = phaseOf(now);
    if (!phase) return;
    const day = istDateKey(now), kinds = KINDS.filter((k) => INDEX_KINDS.includes(k) === (phase === 'index'));
    const bots = await this.prisma.quantBot.findMany({
      where: { kind: { in: [...kinds] }, decisions: { none: { day } }, user: { isAdmin: true, suspendedAt: null }, OR: [{ on: true }, { trades: { some: { state: 'open' } } }] },
      orderBy: { createdAt: 'asc' },
    });
    if (bots.length === 0) return;
    const closes = await this.market.closes(tradingDayBefore(day));
    // Nothing is decided on old days. It asks again until the time of the day is over.
    if (closes.length < INDEX_DAYS) return void this.logger.warn(`quant bots wait: the closing price of NIFTY for ${tradingDayBefore(day)} is not stored`);
    const nifty = await this.prices.getPrice(await this.prices.resolveInstrument('NIFTY')).catch(() => null);
    if (!nifty?.marketOpen) return;
    const chain = phase === 'options' ? await this.market.chain(now) : null;
    if (phase === 'options' && !chain) return;
    for (const bot of bots) {
      try { await (chain ? this.option(bot, day, chain, closes) : this.index(bot, day, closes)); }
      catch (err) { this.logger.warn(`quant bot ${bot.kind}: ${(err as Error).message}`); }
    }
  }

  /** Writes the decision, and the trade with it. A second server that had the same idea fails on the unique key. */
  private async say(bot: QuantBot, day: string, d: Say, plan?: { legs: PlanLeg[]; maxLoss: number | null }): Promise<void> {
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.quantBotDecision.create({ data: { botId: bot.id, day, act: d.act, why: d.why, checks: d.checks as unknown as Prisma.InputJsonValue } });
      return plan ? this.trades.open(bot.id, plan.legs, plan.maxLoss, tx) : null;
    });
    if (!id) return;
    const done = await this.trades.carryOut(id);
    if (!done.ok) await this.prisma.quantBotDecision.update({ where: { botId_day: { botId: bot.id, day } }, data: { act: 'wait', why: `It wanted to trade, but the paper account said: ${done.why}` } });
  }

  private openTrade(bot: QuantBot) {
    return this.prisma.quantBotTrade.findFirst({ where: { botId: bot.id, state: { in: ['open', 'opening', 'closing'] } }, include: { bot: { select: { userId: true, kind: true } } } });
  }

  private async index(bot: QuantBot, day: string, closes: number[]): Promise<void> {
    const t = await this.openTrade(bot), fund = await this.prices.getPrice(await this.prices.resolveInstrument(FUND));
    const pot = await this.pot(bot.userId), have = t ? ([...(await this.trades.book(t)).open.values()][0] ?? 0) : 0, held = Math.min(1, (have * fund.ltp) / pot);
    const d = bot.kind === 'trend' ? stakeTrend(closes) : bot.kind === 'dip' ? stakeDip(closes, held) : stakeSteady(closes, held);
    // The steady bot keeps what it has unless its share changes by more than a tenth.
    const keep = have > 0 && d.stake > 0 && (bot.kind !== 'steady' || d.stake === held);
    const want = keep ? have : Math.floor((pot * d.stake) / fund.ask);
    if (want === have) return this.say(bot, day, { act: have > 0 ? 'hold' : 'wait', why: d.why, checks: d.checks });
    if (t && want === 0) { await this.say(bot, day, { act: 'trade', why: `${d.why} It sells.`, checks: d.checks }); return this.trades.close(t.id, d.why); }
    if (want > have) {
      const no = await this.refusal(bot, t !== null, day);
      if (no) return this.say(bot, day, { act: have > 0 ? 'hold' : 'wait', why: no, checks: d.checks });
    }
    if (t) { await this.say(bot, day, { act: 'trade', why: d.why, checks: d.checks }); return this.trades.resize(t.id, want, day); }
    return this.say(bot, day, { act: 'trade', why: d.why, checks: d.checks }, { legs: [{ symbol: FUND, side: 'BUY', quantity: want }], maxLoss: null });
  }

  private async option(bot: QuantBot, day: string, chain: NiftyChain, closes: number[]): Promise<void> {
    if (await this.openTrade(bot)) return this.say(bot, day, { act: 'hold', why: 'It holds its trade until the day the options end.', checks: [] });
    const first = isWeeklyExpiry(tradingDayBefore(day));
    const d: OptionDecision = bot.kind === 'range' ? decideRange(chain) : bot.kind === 'spread' ? decideSpread(chain, first, closes) : decideStraddle(chain, first, closes);
    if (d.act === 'wait') return this.say(bot, day, d);
    const lot = (await this.prices.resolveInstrument(buildOptionSymbol('NIFTY', chain.expiry, d.legs[0]!.strike, d.legs[0]!.type))).lotSize;
    const quantity = lot * LIMITS.lots, risk = d.maxLoss * quantity, pot = await this.pot(bot.userId);
    const checks: Check[] = [...d.checks, { label: `Largest loss for one lot of ${lot}, against its pot of ${money(pot)}`, value: money(risk), held: risk <= pot }];
    const legs: PlanLeg[] = d.legs.map((l) => ({ symbol: buildOptionSymbol('NIFTY', chain.expiry, l.strike, l.type), side: l.side, quantity }));
    // The account keeps one position for an option. A buy and a sale of the same one would cancel out, and both books would be wrong.
    const held = await this.prisma.position.findMany({ where: { userId: bot.userId, quantity: { not: 0 }, instrument: { symbol: { in: legs.map((l) => l.symbol) } } }, select: { quantity: true, instrument: { select: { symbol: true } } } });
    const against = held.some((p) => legs.some((l) => l.symbol === p.instrument.symbol && (l.side === 'BUY') !== p.quantity > 0));
    const no = risk > pot ? 'One lot could lose more than the whole pot.' : against ? 'You already hold the other side of one of these options.' : await this.refusal(bot, false, day, d.legs.length);
    if (no) return this.say(bot, day, { act: 'wait', why: no, checks });
    return this.say(bot, day, { act: 'trade', why: d.why, checks }, { legs, maxLoss: risk });
  }

  /** A tenth of the paper money, with what is held counted at its cost. */
  private async pot(userId: string): Promise<number> {
    const [w, held] = await Promise.all([this.orders.ensureWallet(userId), this.prisma.holding.findMany({ where: { userId }, select: { quantity: true, avgCost: true } })]);
    return ((Number(w.cashBalance) + Number(w.marginUsed) + held.reduce((a, h) => a + h.quantity * Number(h.avgCost), 0)) * LIMITS.potPct) / 100;
  }

  /** Why nothing new may be bought now, in the words the person reads. Null when it may. */
  private async refusal(bot: QuantBot, more: boolean, day: string, orders = 1): Promise<string | null> {
    if (!bot.on) return 'The bot is switched off, so it buys nothing new.';
    if ((await this.control.state()).entriesHalted) return 'New paper trades are stopped for all agents at the moment.';
    // Every leg is a trade for the person's own limit. Asked before the first one, so that no half trade has to be undone.
    const left = (await this.discipline.today(bot.userId)).session?.budget.remainingTrades;
    if (left !== undefined && left < orders) return `Your own limit leaves ${left} ${left === 1 ? 'trade' : 'trades'} for today, and this needs ${orders}. You can change it in Your trading rules.`;
    const mine = await this.prisma.quantBotTrade.findMany({ where: { bot: { userId: bot.userId }, OR: [{ state: { not: 'closed' } }, { closedAt: { gte: new Date(`${day}T00:00:00+05:30`) } }] }, include: { bot: { select: { userId: true, kind: true } } } });
    const running = mine.filter((t) => t.state !== 'closed');
    if (!more && running.length >= LIMITS.openTrades) return `${LIMITS.openTrades} trades are open, and that is the most for all bots together.`;
    const results = await Promise.all(mine.map(async (t) => (t.state === 'closed' ? Number(t.result ?? 0) : (await this.trades.worth(t)).worth)));
    if (results.some((r) => r === null)) return 'An open trade has no price now, so the loss of the day is not known.';
    const lost = results.reduce<number>((a, r) => a + Math.min(0, r!), 0);
    return lost <= -LIMITS.lossPerDay ? `The bots are ${money(-lost)} behind, and the limit is ${money(LIMITS.lossPerDay)}.` : null;
  }

  // ---------------------------------------------------------------- the person's side

  private async admin(userId: string): Promise<boolean> {
    return Boolean((await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } }))?.isAdmin);
  }
  private async require(userId: string): Promise<void> {
    if (!(await this.admin(userId))) throw new ForbiddenException('The Quant bots are not open to this account yet.');
  }

  private async readSums(now: Date) {
    const day = istDateKey(now), [chain, closes] = await Promise.all([this.market.chain(now).catch(() => null), this.market.closes(tradingDayBefore(day))]);
    const check = chain && oneMinuteCheck(chain, closeVolatility(closes, 20));
    return chain && check ? { at: now.toISOString(), spot: chain.spot, expiry: chain.expiry, daysLeft: chain.daysLeft, ...check } : null;
  }

  async view(userId: string, now = new Date()) {
    if (!(await this.admin(userId))) return { allowed: false as const };
    if (!this.sums || now.getTime() - this.sums.at > SUMS_MS) this.sums = { at: now.getTime(), read: this.readSums(now).catch(() => null) };
    const [sums, rows, pot] = await Promise.all([
      this.sums.read,
      this.prisma.quantBot.findMany({ where: { userId }, include: { decisions: { orderBy: { day: 'desc' }, take: 10 }, trades: { orderBy: { openedAt: 'desc' }, take: 20 } } }),
      this.pot(userId),
    ]);
    const bots = await Promise.all(KINDS.map(async (kind) => {
      const b = rows.find((r) => r.kind === kind);
      const trades = await Promise.all((b?.trades ?? []).map(async (t) => {
        const live = t.state === 'closed' ? null : await this.trades.worth({ ...t, bot: { userId, kind } });
        return { id: t.id, state: t.state, openedAt: t.openedAt, closedAt: t.closedAt, maxLoss: t.maxLoss === null ? null : Number(t.maxLoss), note: t.note, legs: live?.open ?? (t.plan as unknown as PlanLeg[]).map((l) => ({ symbol: l.symbol, quantity: l.side === 'BUY' ? l.quantity : -l.quantity })), result: live ? live.worth : t.result === null ? null : Number(t.result) };
      }));
      return { kind, on: b?.on ?? false, startedAt: b?.startedAt ?? null, trades, decisions: (b?.decisions ?? []).map(({ day, act, why, checks, at }) => ({ day, act, why, checks, at })) };
    }));
    return { allowed: true as const, limits: { ...LIMITS, pot }, sums, bots };
  }

  async turn(userId: string, kind: Kind, on: boolean) {
    await this.require(userId);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.quantBot.upsert({ where: { userId_kind: { userId, kind } }, create: { userId, kind, on, startedAt: on ? now : null }, update: { on, ...(on && { startedAt: now }) } }),
      this.prisma.auditEvent.create({ data: { userId, eventType: on ? 'quant-bot.started' : 'quant-bot.stopped', metadata: { kind } } }),
    ]);
    return { kind, on };
  }

  /** The person ends an open trade now. The bot is switched off with it, or it would buy again tomorrow. */
  async end(userId: string, kind: Kind) {
    await this.require(userId);
    const bot = await this.prisma.quantBot.findUnique({ where: { userId_kind: { userId, kind } } });
    const t = bot && (await this.openTrade(bot));
    if (!t) throw new NotFoundException('This bot has no open trade.');
    if (!(await this.prices.getPrice(await this.prices.resolveInstrument('NIFTY'))).marketOpen) throw new ServiceUnavailableException('The market is closed. You can close the trade when it is open.');
    await this.turn(userId, kind, false);
    await this.trades.close(t.id, 'You closed it.');
    const after = await this.prisma.quantBotTrade.findUnique({ where: { id: t.id }, select: { state: true } });
    return { closed: after?.state === 'closed' };
  }
}
