import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import type { PriceAlert, Prisma } from '@prisma/client';
import { istDateKey } from '@startova/market-data';
import { LeaderElectionService } from '../common/leader-election';
import { nonOverlapping } from '../common/non-overlapping';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { EmailService } from '../mail/email.service';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { MarketPriceService, type LiveQuoteRead } from '../sim/market-price.service';
import { alertText, alertTitle, isLine, isMet, levelNow, valueOf, type AlertKind, type AlertRule } from './alert-rules';

const JOB = 'price-alerts';
const POLL_MS = 5_000;
/** Alerts read at once; a pass goes on until it has seen them all. */
const BATCH = 2_000;
/** Everything a person can have, also those that were sent. */
const MOST_ROWS = 200;

export const ALERTS_CAPABILITY = 'price_alerts';
/** Used only when even the free plan has no `price_alerts` grant. */
export const FREE_ALERTS = 5;

export interface AlertInput {
  symbol: string;
  kind: AlertKind;
  value: number;
  line?: { from: string; step: number; minutes?: number };
  byEmail?: boolean;
}
export interface AlertChange {
  kind?: AlertKind;
  value?: number;
  byEmail?: boolean;
  paused?: boolean;
}

/** A line is read from a chart that is open now, so its candle is never old. A long holiday fits in. */
const LINE_DAYS = 15;
const refuseMet = (symbol: string, now: string) => new BadRequestException(`${symbol} is there already, at ${now}. Choose a value it has not reached.`);

/**
 * Price alerts. The person types the value; StartOva never suggests one. An alert
 * is sent once: it then stands as sent until the person turns it on again.
 */
@Injectable()
export class AlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlertsService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: MarketPriceService,
    private readonly notifications: NotificationService,
    private readonly entitlements: EntitlementsService,
    private readonly leader: LeaderElectionService,
    private readonly email: EmailService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.leader.register(JOB);
    this.timer = setInterval(() => void this.tick(), POLL_MS);
    this.timer.unref?.();
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ------------------------------------------------------------- the person

  async list(userId: string) {
    const [alerts, limit] = await Promise.all([
      this.prisma.priceAlert.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: MOST_ROWS }),
      this.limitFor(userId),
    ]);
    return { alerts: alerts.map(toDto), used: alerts.filter((a) => a.state !== 'SENT').length, limit };
  }

  async create(userId: string, input: AlertInput) {
    const rule = newRule(input);
    const quote = await this.quoteOf(input.symbol);
    this.refuseIfMet(input.symbol, input.kind, levelNow(rule), quote);
    const { displayName } = await this.prices.resolveInstrument(input.symbol);
    const limit = await this.limitFor(userId);
    const alert = await this.prisma.$transaction(async (tx) => {
      await this.takePlace(tx, userId, limit);
      if ((await tx.priceAlert.count({ where: { userId } })) >= MOST_ROWS) throw new ConflictException('Delete some of your sent alerts first.');
      // Pressed twice, or sent again after an answer that never arrived.
      if (await tx.priceAlert.findFirst({ where: { userId, symbol: input.symbol, kind: input.kind, value: input.value, lineFrom: rule.lineFrom, lineStep: rule.lineStep, lineMinutes: rule.lineMinutes, state: { not: 'SENT' } }, select: { id: true } })) throw new ConflictException('You have this alert already.');
      return tx.priceAlert.create({ data: { userId, symbol: input.symbol, name: displayName, ...rule, byEmail: input.byEmail ?? false } });
    });
    return toDto(alert);
  }

  /** Changing a sent alert, or taking away its pause, turns it on again. */
  async change(userId: string, id: string, input: AlertChange) {
    const old = await this.prisma.priceAlert.findFirst({ where: { id, userId } });
    if (!old) throw new NotFoundException('Alert not found');
    const kind = input.kind ?? (old.kind as AlertKind);
    const value = input.value ?? Number(old.value);
    const line = isLine(old.kind as AlertKind);
    if (line !== isLine(kind)) throw new BadRequestException(line ? 'This alert stands on your line. Make a new one for a price.' : 'Draw a line on the chart for this kind of alert.');
    if (line && value !== Number(old.value)) throw new BadRequestException('The price of a line cannot be typed. Draw the line again on the chart.');
    const rule = kind !== old.kind || value !== Number(old.value);
    const state = input.paused ? 'PAUSED' : input.paused === false || rule ? 'ACTIVE' : old.state;
    if (state === 'ACTIVE' && (rule || old.state !== 'ACTIVE')) this.refuseIfMet(old.symbol, kind, levelNow({ ...ruleOf(old), kind, value }), await this.quoteOf(old.symbol));
    const limit = await this.limitFor(userId);
    const alert = await this.prisma.$transaction(async (tx) => {
      if (old.state === 'SENT' && state !== 'SENT') await this.takePlace(tx, userId, limit);
      const { count } = await tx.priceAlert.updateMany({
        // Only the alert that was read: it may have been sent in this very moment.
        where: { id, userId, round: old.round, state: old.state },
        data: { kind, value, state, ...(input.byEmail === undefined ? {} : { byEmail: input.byEmail }), ...(state === 'ACTIVE' && old.state !== 'ACTIVE' ? { round: { increment: 1 }, sentAt: null, sentValue: null } : {}) },
      });
      if (count === 0) throw new ConflictException('This alert changed a moment ago. Look at it again.');
      return tx.priceAlert.findUniqueOrThrow({ where: { id } });
    });
    return toDto(alert);
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.priceAlert.deleteMany({ where: { id, userId } });
    if (count === 0) throw new NotFoundException('Alert not found');
  }

  async limitFor(userId: string): Promise<number> {
    const [mine, free] = await Promise.all([
      this.entitlements.liveGrants(userId),
      this.prisma.planGrant.findFirst({ where: { plan: { code: 'free' }, capability: ALERTS_CAPABILITY }, select: { quotaLimit: true } }),
    ]);
    const limits = mine.filter((g) => g.capability === ALERTS_CAPABILITY && g.quotaLimit != null).map((g) => g.quotaLimit as number);
    return limits.length ? Math.max(...limits) : (free?.quotaLimit ?? FREE_ALERTS);
  }

  /** One request of a person at a time, so that two together cannot pass the limit. */
  private async takePlace(tx: Prisma.TransactionClient, userId: string, limit: number): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`alerts:${userId}`}))`;
    const used = await tx.priceAlert.count({ where: { userId, state: { not: 'SENT' } } });
    if (used >= limit) throw new ConflictException(`You have ${used} of ${limit} alerts. Delete one to make another.`);
  }

  private async quoteOf(symbol: string): Promise<LiveQuoteRead> {
    let quote: LiveQuoteRead | undefined;
    try {
      [quote] = await this.prices.liveQuotes([symbol]);
    } catch {
      throw new ServiceUnavailableException('Prices cannot be read right now, so the alert cannot be checked. Try again in a minute.');
    }
    if (!quote) throw new BadRequestException(`There is no live price for ${symbol}, so no alert can be set on it.`);
    return quote;
  }

  /** Without this an alert on a value that is passed already would be sent at once. */
  private refuseIfMet(symbol: string, kind: AlertKind, value: number, quote: LiveQuoteRead): void {
    if (isMet(kind, value, quote)) throw refuseMet(symbol, valueOf(kind, quote)!);
  }

  // ---------------------------------------------------------------- the job

  private readonly tick = nonOverlapping(async () => {
    if (!this.leader.isLeader(JOB)) return;
    try {
      await this.pass();
    } catch (err) {
      // The bridge or the database is away: nothing is lost, the next pass looks again.
      this.logger.warn(`pass skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  /** Looks at every alert that is on, with one read of the bridge. */
  async pass(): Promise<number> {
    const now = new Date();
    let after: string | undefined;
    let sent = 0;
    for (;;) {
      const alerts = await this.prisma.priceAlert.findMany({ where: { state: 'ACTIVE', user: { suspendedAt: null }, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: 'asc' }, take: BATCH });
      if (alerts.length === 0) return sent;
      const quotes = new Map((await this.prices.liveQuotes([...new Set(alerts.map((a) => a.symbol))])).map((q) => [q.symbol, q]));
      for (const alert of alerts) {
        const quote = quotes.get(alert.symbol);
        if (!quote || !isMet(alert.kind as AlertKind, levelNow(ruleOf(alert), now), quote)) continue;
        try {
          if (await this.send(alert, quote)) sent += 1;
        } catch (err) {
          this.logger.warn(`alert ${alert.id} was not sent: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (alerts.length < BATCH) return sent;
      after = alerts[alerts.length - 1].id;
    }
  }

  /** The alert becomes "sent" and its message is written in one step: never one without the other, and never twice. */
  private async send(alert: PriceAlert, quote: LiveQuoteRead): Promise<boolean> {
    const kind = alert.kind as AlertKind;
    const now = valueOf(kind, quote)!;
    const level = levelNow(ruleOf(alert));
    const title = alertTitle(alert.symbol, kind, level);
    const body = alertText(kind, now, alert.createdAt, level);
    const message = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.priceAlert.updateMany({
        where: { id: alert.id, state: 'ACTIVE', round: alert.round, kind: alert.kind, value: alert.value },
        data: { state: 'SENT', sentAt: new Date(), sentValue: now },
      });
      if (count === 0) return null;
      return tx.notification.create({
        data: { userId: alert.userId, category: 'trade', title, body, dedupeKey: `alert:${alert.id}:${alert.round}`, metadata: { kind: 'price_alert', alertId: alert.id, symbol: alert.symbol, link: '/notifications?view=alerts' } },
      });
    });
    if (!message) return false;
    this.notifications.pushToStream(alert.userId, this.notifications.toItem(message));
    if (alert.byEmail) {
      const user = await this.prisma.user.findUnique({ where: { id: alert.userId }, select: { email: true, firstName: true, emailVerifiedAt: true } });
      if (user?.emailVerifiedAt) this.email.dispatch('price_alert', user.email, { FirstName: user.firstName || 'there', Title: title, Message: body }, { userId: alert.userId });
    }
    return true;
  }
}

const ruleOf = (a: PriceAlert): AlertRule => ({ kind: a.kind as AlertKind, value: Number(a.value), lineFrom: a.lineFrom, lineStep: a.lineStep, lineMinutes: a.lineMinutes });

/** What is stored of a new alert. A line belongs to the two line kinds and to no other. */
function newRule({ kind, value, line }: AlertInput, now = Date.now()): AlertRule {
  if (isLine(kind) !== !!line) throw new BadRequestException(line ? 'A line belongs to an alert on a line.' : 'Draw a line on the chart for this kind of alert.');
  if (!line) return { kind, value, lineFrom: null, lineStep: null, lineMinutes: null };
  const from = new Date(line.from);
  // The candle of today carries 05:30, and somebody may be awake before that.
  if (!(istDateKey(from) <= istDateKey(new Date(now)) && from.getTime() >= now - LINE_DAYS * 86_400_000)) throw new BadRequestException('The chart is too old for this alert. Load it again.');
  return { kind, value, lineFrom: from, lineStep: line.step, lineMinutes: line.minutes ?? null };
}

function toDto(a: PriceAlert) {
  return {
    id: a.id,
    symbol: a.symbol,
    name: a.name,
    kind: a.kind,
    value: Number(a.value),
    /** Where a line stands now; null for every other kind. */
    lineNow: isLine(a.kind as AlertKind) ? levelNow(ruleOf(a)) : null,
    state: a.state,
    byEmail: a.byEmail,
    sentAt: a.sentAt?.toISOString() ?? null,
    sentValue: a.sentValue,
    createdAt: a.createdAt.toISOString(),
  };
}
