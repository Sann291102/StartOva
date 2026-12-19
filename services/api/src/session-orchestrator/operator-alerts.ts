import type { Logger } from '@nestjs/common';
import type { NotificationService } from '../notification/notification.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Operational alerts go to the people who run StartOva, never to customers.
 *
 * The pre-market readiness alert used `broadcastAnnouncement`, which notifies
 * EVERY user — so a dead Dhan token at 08:30 told every trader on the platform.
 * And `User.isAdmin` is not "the operator" either (21 of 68 accounts on
 * 2026-12-17). So the recipients are named explicitly:
 *
 *   OPERATOR_ALERT_EMAILS=you@example.com,partner@example.com
 *
 * When it is unset nothing is sent (the alert still shows on every health
 * surface as a heartbeat, and in the logs), and that is said once in the log.
 */
let warnedUnset = false;

export function operatorEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.OPERATOR_ALERT_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export async function notifyOperators(
  deps: { prisma: Pick<PrismaService, 'user'>; notifications?: Pick<NotificationService, 'createManyUnique'>; logger?: Pick<Logger, 'warn'> },
  alert: { title: string; body: string; dedupeKey: string; category?: 'broker' | 'announcement' },
): Promise<number> {
  if (!deps.notifications) return 0;
  const emails = operatorEmails();
  if (emails.length === 0) {
    if (!warnedUnset) {
      warnedUnset = true;
      deps.logger?.warn('OPERATOR_ALERT_EMAILS is not set, so operational alerts are shown on health surfaces only, not sent as notifications.');
    }
    return 0;
  }
  const users = await deps.prisma.user.findMany({ where: { email: { in: emails, mode: 'insensitive' } }, select: { id: true } });
  let sent = 0;
  for (const u of users) {
    sent += await deps.notifications.createManyUnique(u.id, [
      { category: alert.category ?? 'broker', title: alert.title, body: alert.body, dedupeKey: alert.dedupeKey },
    ]);
  }
  return sent;
}
