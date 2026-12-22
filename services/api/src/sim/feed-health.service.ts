import { emitHeartbeat } from '@startova/ai-core';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { LeaderElectionService } from '../common/leader-election';
import { isTradingDay } from '../discipline/market-calendar';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { notifyOperators } from '../session-orchestrator/operator-alerts';
import { MarketPriceService } from './market-price.service';
import type { FeedHealth, FeedHealthRead } from './feed-health';

const HEALTH_JOB = 'feed-health-watch';

/** How often the feed's own health is read. */
const DEFAULT_WATCH_MS = 30_000;

/**
 * IST session bounds, in minutes from midnight — 09:15 to 15:30.
 *
 * Taken from the API's OWN calendar and never from the bridge's `marketOpen`
 * flag. `feedFreshness` returns `marketOpen: false` when the bridge is
 * unreachable, so an alert gated on the bridge's answer would be silenced by
 * exactly the fault it exists to report. Alerting on `unreachable`
 * unconditionally has the opposite failure — it would fire every night, when
 * the stack is legitimately off.
 */
const SESSION_OPEN_MINUTE = 9 * 60 + 15;
const SESSION_CLOSE_MINUTE = 15 * 60 + 30;

/**
 * How stale an index tick may get, during an open session, before a human is
 * told.
 *
 * ## Deliberately NOT the execution gate's 15 seconds
 *
 * `DEFAULT_MAX_QUOTE_AGE_MS` answers "may the agent act on this price", and 15
 * seconds is right for that: a stale price is a reason to refuse one trade,
 * and refusing is free. This answers "should a human be interrupted", where
 * being wrong is not free — a single late tick in a quiet minute is not an
 * outage, and an alert that cries wolf is an alert nobody reads.
 *
 * Two minutes, because the bridge re-broadcasts on a 30-second heartbeat even
 * when nothing ticks. Four missed heartbeats is no longer a quiet instrument.
 *
 * The two numbers are different on purpose. Pointing one at the other would
 * make a trade gate and an alarm threshold move together, which is how an
 * alarm ends up tuned by a decision nobody connected to it.
 */
const DEFAULT_STALE_ALERT_MS = 120_000;

/**
 * Grace after this process starts before anything is reported.
 *
 * The bridge's socket takes a moment to connect and its first ticks a moment
 * to arrive, so a restart passes briefly through `disconnected` and `silent`
 * on its way to healthy. Alerting on that would make every deploy page
 * somebody.
 */
const DEFAULT_STARTUP_GRACE_MS = 90_000;

/**
 * How long an outage must last before the operators get an in-app alert.
 *
 * The log line fires at once; a notification is an interruption, and the feed
 * client now replaces a dead socket by itself within about a minute (Task 5A).
 * A blip it heals on its own is not worth a notification; one that outlasts
 * this is.
 */
const DEFAULT_OPERATOR_ALERT_AFTER_MS = 60_000;

export interface FeedHealthStatus {
  /** The last reading, or null before the first one. */
  read: (FeedHealthRead & { at: string }) | null;
  /** The state currently being reported as a fault, if any. */
  alerting: FeedHealth | null;
  /** When the current episode began. */
  alertingSince: string | null;
  watchMs: number;
  staleAlertMs: number;
  /** Whether the API's own calendar says the session is open right now. */
  sessionOpen: boolean;
  /** Whether the operators have been notified about the current episode. */
  operatorsNotified: boolean;
}

/**
 * Watches the feed's health and says something ONCE when it breaks.
 *
 * ## Why this is its own timer
 *
 * The obvious homes were the execution loops, and both are wrong: each is
 * gated on its own enable flag (`PAPER_EXECUTION_ENABLED`,
 * `AUTONOMOUS_EXECUTION_ENABLED`), and a dead feed matters whether or not
 * anything is trading on it. A health check that only runs when trading is
 * enabled cannot tell you why trading is not happening.
 *
 * ## Who hears about it
 *
 * The log line fires at once, and the console reads `status()`. Since Task 5B
 * the operators named in `OPERATOR_ALERT_EMAILS` also get an in-app
 * notification (the same path the Dhan token alerts use), once an outage has
 * lasted `FEED_OUTAGE_ALERT_AFTER_MS`, and one more when it ends. Customers
 * are never notified. There is still no mail or push channel: adding one is a
 * decision about where an operator wants to be woken, and it costs money.
 *
 * ## Once per EPISODE
 *
 * The state is true on every poll for as long as it lasts. Logging it per poll
 * would bury the transition that matters under its own repetition. One line
 * when it breaks, one when it recovers, with the duration.
 */
@Injectable()
export class FeedHealthService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FeedHealthService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  /**
   * Set at CONSTRUCTION, not in `onModuleInit`.
   *
   * Nest constructs this at process start, so construction is the moment the
   * grace should run from. Setting it when the timer starts left it at 0 for
   * any caller that reached `check()` another way — and 0 means "the grace
   * expired in 1970", which is the unsafe direction: it would report a feed
   * that is merely still connecting.
   */
  private startedAt = Date.now();
  private last: (FeedHealthRead & { at: string }) | null = null;
  private alerting: FeedHealth | null = null;
  private alertingSince: number | null = null;
  /** Set once the operators were told about the current episode. */
  private notifiedEpisode: number | null = null;

  constructor(
    private readonly marketPrice: MarketPriceService,
    private readonly leader: LeaderElectionService,
    // Optional so the service still runs (log + console only) where the
    // notification path is not wired, as before this alert existed.
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  private get watchMs(): number {
    return Number(process.env.FEED_HEALTH_WATCH_MS ?? DEFAULT_WATCH_MS);
  }
  private get staleAlertMs(): number {
    return Number(process.env.FEED_STALE_ALERT_MS ?? DEFAULT_STALE_ALERT_MS);
  }
  private get startupGraceMs(): number {
    return Number(process.env.FEED_HEALTH_STARTUP_GRACE_MS ?? DEFAULT_STARTUP_GRACE_MS);
  }
  private get operatorAlertAfterMs(): number {
    const raw = Number(process.env.FEED_OUTAGE_ALERT_AFTER_MS ?? DEFAULT_OPERATOR_ALERT_AFTER_MS);
    return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_OPERATOR_ALERT_AFTER_MS;
  }

  onModuleInit(): void {
    if ((process.env.FEED_HEALTH_WATCH_ENABLED ?? 'true').toLowerCase() === 'false') {
      this.logger.warn('feed-health watch is disabled (FEED_HEALTH_WATCH_ENABLED=false) — nothing will report a dead feed.');
      return;
    }
    this.leader.register(HEALTH_JOB);
    this.timer = setInterval(() => void this.tick(), this.watchMs);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(now: Date = new Date()): Promise<void> {
    if (!this.leader.isLeader(HEALTH_JOB)) return;
    if (this.running) return;
    this.running = true;
    try {
      const read = await this.check(now);
      // `ok` means the CHECK ran; the feed's own state is in the detail, and the
      // connection telemetry is where a dead feed turns red.
      emitHeartbeat('api.feed-health', 'ok', { detail: `feed ${read.health}: ${read.detail}`.slice(0, 280) });
    } catch (err) {
      // A health check that can throw into a timer is a health check that stops
      // reporting at the first hiccup.
      this.logger.warn(`feed-health check failed: ${(err as Error).message}`);
      emitHeartbeat('api.feed-health', 'error', { error: (err as Error).message });
    } finally {
      this.running = false;
    }
  }

  /**
   * One reading, and the decision about whether it is worth saying.
   *
   * `now` is injectable so the session window and the episode behaviour can be
   * asserted without waiting for a market to open.
   */
  async check(now: Date = new Date()): Promise<FeedHealthRead> {
    const read = await this.marketPrice.feedHealth(now, this.staleAlertMs);
    this.last = { ...read, at: now.toISOString() };

    // A fault only DURING an open session. Outside one, every state below
    // `ticking` is the normal condition of a stack that is off or a market
    // that is shut, and reporting it would train the operator to ignore this.
    const faulty = read.health !== 'ticking' && this.sessionOpen(now);
    const withinGrace = Date.now() - this.startedAt < this.startupGraceMs;

    if (faulty && !withinGrace) {
      if (this.alerting !== read.health) {
        // A CHANGE of state is worth a line even mid-episode: silent becoming
        // disconnected is new information about the cause.
        this.alerting = read.health;
        this.alertingSince ??= now.getTime();
        this.logger.error(`MARKET FEED ${read.health.toUpperCase()} during an open session. ${read.detail}`);
      }
      await this.notifyOutage(read, now);
      return read;
    }

    if (this.alerting != null && !faulty) {
      const heldFor = this.alertingSince == null ? null : Math.round((now.getTime() - this.alertingSince) / 1000);
      this.logger.log(
        `market feed recovered to ${read.health}${heldFor == null ? '' : ` after ${heldFor}s`}. ${read.detail}`,
      );
      const episode = this.alertingSince;
      this.alerting = null;
      this.alertingSince = null;
      if (episode != null && this.notifiedEpisode === episode) {
        this.notifiedEpisode = null;
        await this.sendOperatorAlert({
          title: 'Market feed recovered',
          body: `Live prices are flowing again${heldFor == null ? '' : ` after about ${formatDuration(heldFor)}`}. ${read.detail}`,
          dedupeKey: `feed-outage:${new Date(episode).toISOString()}:recovered`,
        });
      }
    }
    return read;
  }

  /**
   * Tell the operators once per episode, after it has lasted long enough.
   * Mid-episode cause changes stay in the log: one interruption per outage,
   * one when it ends.
   */
  private async notifyOutage(read: FeedHealthRead, now: Date): Promise<void> {
    const episode = this.alertingSince;
    if (episode == null || this.notifiedEpisode === episode) return;
    if (now.getTime() - episode < this.operatorAlertAfterMs) return;
    this.notifiedEpisode = episode;
    const minutes = Math.max(1, Math.round((now.getTime() - episode) / 60_000));
    await this.sendOperatorAlert({
      title: `Market feed ${read.health} during market hours`,
      body:
        `Live prices have not been flowing for about ${minutes} min. ${read.detail} ` +
        'Paper execution refuses stale prices until it recovers. Check the admin console > System.',
      dedupeKey: `feed-outage:${new Date(episode).toISOString()}:down`,
    });
  }

  private async sendOperatorAlert(alert: { title: string; body: string; dedupeKey: string }): Promise<void> {
    if (!this.prisma || !this.notifications) return;
    try {
      await notifyOperators(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { ...alert, body: alert.body.slice(0, 500), category: 'broker' },
      );
    } catch (err) {
      // An alert that cannot be stored must not stop the health check.
      this.logger.warn(`could not record the market feed alert: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The API's own calendar, never the bridge's flag. See `SESSION_OPEN_MINUTE`. */
  private sessionOpen(now: Date): boolean {
    if (!isTradingDay(now)) return false;
    const ist = new Date(now.getTime() + 330 * 60_000);
    const minuteOfDay = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return minuteOfDay >= SESSION_OPEN_MINUTE && minuteOfDay < SESSION_CLOSE_MINUTE;
  }

  /** What the console reads. Side-effect free: nothing here polls or alerts. */
  status(now: Date = new Date()): FeedHealthStatus {
    return {
      read: this.last,
      alerting: this.alerting,
      alertingSince: this.alertingSince == null ? null : new Date(this.alertingSince).toISOString(),
      watchMs: this.watchMs,
      staleAlertMs: this.staleAlertMs,
      sessionOpen: this.sessionOpen(now),
      operatorsNotified: this.alertingSince != null && this.notifiedEpisode === this.alertingSince,
    };
  }
}

function formatDuration(seconds: number): string {
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 6) / 10} h`;
}
