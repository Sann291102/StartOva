import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';

const RETENTION_JOB = 'footprint-retention';
const RUN_EVERY_MS = 6 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const DEFAULT_RETENTION_DAYS = 30;

export function footprintRetentionDays(raw = process.env.FOOTPRINT_RETENTION_DAYS): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_RETENTION_DAYS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_RETENTION_DAYS;
  return Math.floor(parsed);
}

/**
 * Deletes raw `FootprintMinute` rows older than `FOOTPRINT_RETENTION_DAYS`
 * (default 30 days; 0 disables pruning). Strictly runs on the leader replica.
 */
@Injectable()
export class FootprintRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FootprintRetentionService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
  ) {}

  onModuleInit(): void {
    const days = footprintRetentionDays();
    if (days === 0) {
      this.logger.log('footprint retention disabled (FOOTPRINT_RETENTION_DAYS=0)');
      return;
    }
    this.leader.register(RETENTION_JOB);
    this.timer = setInterval(() => void this.pruneOnce(), RUN_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async pruneOnce(now = Date.now()): Promise<number> {
    const days = footprintRetentionDays();
    if (days <= 0) return 0;
    if (!this.leader.isLeader(RETENTION_JOB)) return 0;
    const cutoff = new Date(now - days * DAY_MS);
    try {
      const result = await this.prisma.footprintMinute.deleteMany({
        where: { minute: { lt: cutoff } },
      });
      if (result.count > 0) {
        this.logger.log(`footprint retention deleted ${result.count} rows older than ${days}d (before ${cutoff.toISOString()})`);
      }
      return result.count;
    } catch (err) {
      this.logger.warn(`footprint retention failed: ${(err as Error).message}`);
      return 0;
    }
  }
}
