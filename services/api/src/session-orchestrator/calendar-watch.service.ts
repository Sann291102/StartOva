import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { hasCalendarFor, istDateKey } from '@startova/market-data';
import { LeaderElectionService } from '../common/leader-election';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { notifyOperators } from './operator-alerts';

const JOB = 'calendar-watch';
const EVERY_MS = 6 * 60 * 60_000;
const AHEAD_MS = 35 * 86_400_000;

/**
 * The holiday list is written by hand once a year. A year without one counts
 * every weekday as a trading day and nothing fails, so the operators hear about
 * it more than a month before, once in each month until the list is there.
 */
@Injectable()
export class CalendarWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CalendarWatchService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  onModuleInit(): void {
    this.leader.register(JOB);
    const run = () => void this.check().catch((e) => this.logger.warn(`calendar check failed: ${e}`));
    this.timer = setInterval(run, EVERY_MS);
    this.timer.unref?.();
    setTimeout(run, 60_000).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(now: Date = new Date()): Promise<void> {
    if (!this.leader.isLeader(JOB)) return;
    const missing = [now, new Date(now.getTime() + AHEAD_MS)].find((day) => !hasCalendarFor(day));
    if (!missing) return;
    const year = istDateKey(missing).slice(0, 4);
    const body = `The app has no list of exchange holidays for ${year}, so it would treat every weekday as a trading day. Add the list from the exchange circular to the trading calendar.`;
    this.logger.warn(body);
    await notifyOperators(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      { title: `No exchange holidays for ${year}`, body, dedupeKey: `calendar:${year}:${istDateKey(now).slice(0, 7)}`, category: 'announcement' },
    );
  }
}
