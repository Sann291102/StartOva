import { Injectable, Logger } from '@nestjs/common';
import { loadDisplayPolicy, type DisplayPolicy } from '@startova/market-data';
import { PrismaService } from '../prisma/prisma.service';
import { istDayKey } from '../sim/ist-time.util';

/** UsageCounter metrics, one per display mode. */
export const VIEWER_METRICS = { live: 'md_viewer_live', delayed: 'md_viewer_delayed' } as const;

/** In-memory de-duplication is bounded; past this the set restarts (harmless: the write is idempotent). */
const MAX_SEEN_PER_DAY = 100_000;

export interface AudienceDay {
  /** IST calendar day, YYYY-MM-DD. */
  day: string;
  /** Distinct signed-in customers who used StartOva that day while prices were live. */
  live: number;
  /** ... while prices were delayed. */
  delayed: number;
}

/**
 * Counts, per IST day, the distinct signed-in customers who used StartOva
 * while prices were shown live or delayed (Task 9B).
 *
 * Why: per-user exchange fees are billed on how many users received real-time
 * data, and SEBI's para 2(iv) agreements ask for an audit trail of data use.
 * Signed-in use is the measure, because every workspace page carries the
 * price ticker. Anonymous visitors cannot be counted per user; that is a
 * licensing point for the owner, not something this pretends to measure.
 *
 * Storage is `UsageCounter` (userId, metric, periodKey = IST day), one row per
 * customer per day per mode, written once with an idempotent upsert, so two
 * API replicas or a restart never double-count. The in-memory set only saves
 * repeat writes; losing it costs one extra no-op upsert.
 */
@Injectable()
export class DisplayAudienceService {
  private readonly logger = new Logger(DisplayAudienceService.name);
  /** Throws at boot on a malformed setting, like the bridge does. */
  readonly policy: DisplayPolicy = loadDisplayPolicy();
  private seenDay = '';
  private readonly seen = new Set<string>();

  constructor(private readonly prisma: PrismaService) {}

  /** Record that this customer used the product now. Never throws, never blocks the request. */
  note(userId: string, now: Date = new Date()): void {
    if (!userId) return;
    const day = istDayKey(now);
    if (day !== this.seenDay || this.seen.size >= MAX_SEEN_PER_DAY) {
      this.seen.clear();
      this.seenDay = day;
    }
    const metric = VIEWER_METRICS[this.policy.mode];
    const key = `${metric}|${userId}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.prisma.usageCounter
      .upsert({
        where: { userId_metric_periodKey: { userId, metric, periodKey: day } },
        create: { userId, metric, periodKey: day, used: 1 },
        update: {},
      })
      .catch((err: unknown) => {
        // Try again on this customer's next request.
        this.seen.delete(key);
        this.logger.warn(`could not record a market-data viewer: ${(err as Error).message}`);
      });
  }

  /** Distinct customers per IST day for the last `days` days (1-366), newest first. */
  async audience(days: number, now: Date = new Date()): Promise<{ policy: DisplayPolicy; days: AudienceDay[] }> {
    const span = Math.max(1, Math.min(366, Math.floor(Number.isFinite(days) ? days : 30)));
    const keys: string[] = [];
    for (let i = 0; i < span; i++) keys.push(istDayKey(new Date(now.getTime() - i * 86_400_000)));
    const rows = await this.prisma.usageCounter.groupBy({
      by: ['metric', 'periodKey'],
      where: { metric: { in: [VIEWER_METRICS.live, VIEWER_METRICS.delayed] }, periodKey: { in: keys } },
      _count: { _all: true },
    });
    const byDay = new Map<string, AudienceDay>(keys.map((day) => [day, { day, live: 0, delayed: 0 }]));
    for (const row of rows) {
      const entry = byDay.get(row.periodKey);
      if (!entry) continue;
      if (row.metric === VIEWER_METRICS.live) entry.live = row._count._all;
      else entry.delayed = row._count._all;
    }
    return { policy: this.policy, days: keys.map((k) => byDay.get(k)!) };
  }
}
