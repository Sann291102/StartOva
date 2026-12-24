import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { NotificationCategory, Prisma } from '@prisma/client';
import { Observable, Subject } from 'rxjs';
import { LeaderElectionService } from '../common/leader-election';
import { EmailService } from '../mail/email.service';
import { PrismaService } from '../prisma/prisma.service';

// schema.prisma defines Notification.category as the `NotificationCategory`
// Prisma enum; re-export it as the API-facing type so the allowed values stay
// in one place.
export type NotificationCategoryType = NotificationCategory;

export interface NotificationItem {
  id: string;
  category: NotificationCategoryType;
  title: string;
  body: string;
  time: string;
  /** The moment itself; `time` is words and grows old on an open page. */
  createdAt: string;
  read: boolean;
  /**
   * The producer's own structured payload, passed through untouched.
   *
   * Sentinel writes the alert tier here (`wait_and_watch` / `side_in_focus` /
   * `in_trade`) along with the watch it came from; billing writes `orderId`
   * and `link`.
   */
  metadata: unknown;
}

export interface CreateNotificationInput {
  category: NotificationCategoryType;
  title: string;
  body: string;
  metadata?: Record<string, unknown> | null;
  dedupeKey?: string;
}

const RETENTION_JOB = 'notification-log-retention';
const RETENTION_INTERVAL_MS = 12 * 60 * 60_000;
const NOTIFICATION_RETENTION_DAYS = 90;
const DELIVERY_LOG_RETENTION_DAYS = 180;

@Injectable()
export class NotificationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationService.name);
  private readonly streams = new Map<string, Subject<NotificationItem>>();
  private retentionTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly leader?: LeaderElectionService,
    @Optional() private readonly email?: EmailService,
  ) {}

  onModuleInit(): void {
    if (!this.leader || process.env.NODE_ENV === 'test') return;
    this.leader.register(RETENTION_JOB);
    this.retentionTimer = setInterval(() => {
      if (this.leader?.isLeader(RETENTION_JOB)) void this.cleanupOldRecords().catch(() => undefined);
    }, RETENTION_INTERVAL_MS);
    this.retentionTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.retentionTimer) clearInterval(this.retentionTimer);
    for (const s of this.streams.values()) s.complete();
    this.streams.clear();
  }

  /** Real-time notification stream for a signed-in user. */
  observe(userId: string): Observable<NotificationItem> {
    return this.subjectFor(userId).asObservable();
  }

  /** Push an already-persisted notification to any open SSE listeners for `userId`. */
  pushToStream(userId: string, item: NotificationItem): void {
    this.streams.get(userId)?.next(item);
  }

  private subjectFor(userId: string): Subject<NotificationItem> {
    let sub = this.streams.get(userId);
    if (!sub) {
      sub = new Subject<NotificationItem>();
      this.streams.set(userId, sub);
    }
    return sub;
  }

  toItem(n: {
    id: string;
    category: NotificationCategoryType;
    title: string;
    body: string;
    read: boolean;
    metadata: unknown;
    createdAt: Date;
  }): NotificationItem {
    return {
      id: n.id,
      category: n.category,
      title: n.title,
      body: n.body,
      time: this.formatTime(n.createdAt),
      createdAt: n.createdAt.toISOString(),
      read: n.read,
      metadata: n.metadata ?? null,
    };
  }

  async list(userId: string, limit = 50): Promise<NotificationItem[]> {
    const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? Math.trunc(limit) : 50, 1), 100);
    const notifications = await this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
    });

    return notifications.map((n) => this.toItem(n));
  }

  async unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { userId, read: false },
    });
  }

  async markRead(userId: string, id: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id, userId },
      data: { read: true },
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.notification.deleteMany({ where: { id, userId } });
    if (count === 0) throw new NotFoundException('Message not found');
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
  }

  async create(userId: string, input: CreateNotificationInput): Promise<NotificationItem> {
    try {
      const notification = await this.prisma.notification.create({
        data: {
          userId,
          category: input.category,
          title: input.title,
          body: input.body,
          ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
          ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
        },
      });
      const item = this.toItem(notification);
      this.pushToStream(userId, item);
      return item;
    } catch (err) {
      if (input.dedupeKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.notification.findUnique({
          where: { userId_dedupeKey: { userId, dedupeKey: input.dedupeKey } },
        });
        if (existing) return this.toItem(existing);
      }
      throw err;
    }
  }

  /**
   * Atomically persist multiple notifications using `dedupeKey` uniqueness,
   * then push any newly written rows to the user's real-time SSE stream.
   */
  async createManyUnique(userId: string, inputs: Array<CreateNotificationInput & { dedupeKey: string }>): Promise<number> {
    if (inputs.length === 0) return 0;
    const keys = inputs.map((i) => i.dedupeKey);
    const res = await this.prisma.notification.createMany({
      data: inputs.map((input) => ({
        userId,
        category: input.category,
        title: input.title,
        body: input.body,
        dedupeKey: input.dedupeKey,
        ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
      })),
      skipDuplicates: true,
    });
    if (res.count > 0 && this.streams.has(userId)) {
      const created = await this.prisma.notification.findMany({
        where: { userId, dedupeKey: { in: keys } },
        orderBy: { createdAt: 'asc' },
      });
      for (const row of created) this.pushToStream(userId, this.toItem(row));
    }
    return res.count;
  }

  /**
   * Everyone an announcement reaches: each account that has not muted
   * announcements, and whether it can also be emailed. The count an operator
   * confirms and the send itself both read this, so they cannot disagree.
   */
  /** Everybody but the ones who muted announcements, and the suspended: they cannot sign in to read one. */
  private async announcementRecipients() {
    const users = await this.prisma.user.findMany({
      where: { suspendedAt: null },
      select: {
        id: true,
        email: true,
        firstName: true,
        emailVerifiedAt: true,
        preferences: { where: { key: 'notifications' }, select: { value: true } },
      },
    });
    return users
      .filter((u) => {
        const pref = u.preferences[0]?.value as { categories?: Record<string, boolean> } | undefined;
        return pref?.categories?.announcement !== false;
      })
      .map((u) => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName,
        canEmail: Boolean(u.emailVerifiedAt && this.email && EmailService.isDeliverable(u.email)),
      }));
  }

  /** How many accounts and mailboxes a broadcast would reach now. Sends nothing. */
  async broadcastRecipients(): Promise<{ accounts: number; emails: number; everyone: number }> {
    const [recipients, everyone] = await Promise.all([this.announcementRecipients(), this.prisma.user.count({ where: { suspendedAt: null } })]);
    return { everyone, accounts: recipients.length, emails: recipients.filter((r) => r.canEmail).length };
  }

  /**
   * Operator broadcast: sends a system announcement to all users who have not
   * muted `announcement` in `UserPreference`. Optionally emails verified users.
   */
  async broadcastAnnouncement(input: {
    title: string;
    body: string;
    sendEmail?: boolean;
    dedupeKey?: string;
    actorId?: string;
  }): Promise<{ notified: number; emailed: number }> {
    const recipients = await this.announcementRecipients();

    const dedupeKey = input.dedupeKey || `announcement:${Date.now()}`;
    // Sent again after an answer that never arrived: who has it gets neither a second message nor a second email.
    const have = new Set((await this.prisma.notification.findMany({ where: { dedupeKey }, select: { userId: true } })).map((n) => n.userId));
    let notified = 0;
    let emailed = 0;

    for (const u of recipients) {
      if (have.has(u.id)) {
        notified += 1;
        continue;
      }
      try {
        await this.create(u.id, {
          category: 'announcement',
          title: input.title,
          body: input.body,
          dedupeKey,
          metadata: { source: 'admin', actorId: input.actorId ?? null },
        });
        notified += 1;
      } catch (err) {
        this.logger.warn(`announcement write failed for ${u.id}: ${err instanceof Error ? err.message : String(err)}`);
      }

      if (input.sendEmail && u.canEmail) {
        this.email?.dispatch(
          'system_announcement',
          u.email,
          { FirstName: u.firstName || 'there', Title: input.title, Message: input.body },
          { userId: u.id },
        );
        emailed += 1;
      }
    }
    return { notified, emailed };
  }

  /** Delete expired notification and delivery-log rows per retention policy. */
  async cleanupOldRecords(): Promise<{ notifications: number; emailLogs: number; webhookEvents: number }> {
    const notifCutoff = new Date(Date.now() - NOTIFICATION_RETENTION_DAYS * 86_400_000);
    const logCutoff = new Date(Date.now() - DELIVERY_LOG_RETENTION_DAYS * 86_400_000);

    const [n, e, w] = await Promise.all([
      this.prisma.notification.deleteMany({ where: { createdAt: { lt: notifCutoff } } }),
      this.prisma.emailDeliveryLog.deleteMany({ where: { createdAt: { lt: logCutoff } } }),
      this.prisma.stripeWebhookEvent.deleteMany({ where: { receivedAt: { lt: logCutoff }, status: { in: ['processed', 'ignored'] } } }),
    ]);
    if (n.count || e.count || w.count) {
      this.logger.log(`Retention cleanup: removed ${n.count} notifications, ${e.count} email logs, ${w.count} webhook events`);
    }
    return { notifications: n.count, emailLogs: e.count, webhookEvents: w.count };
  }

  private formatTime(date: Date): string {
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
}
