import { Logger } from '@nestjs/common';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import Redis from 'ioredis';

/**
 * Shared HTTP rate-limit counters.
 *
 * Redis is used when REDIS_URL is set, so two API replicas share one ceiling.
 * Unset, or if Redis errors, the in-process store is the fallback: a limiter
 * that cannot reach Redis must still meter, not open the door.
 *
 * AI daily quotas stay in Postgres (`AiUsageService` / `UsageCounter`).
 */

const PREFIX = 'startova:throttle:';

export function createThrottlerStorage(
  env: NodeJS.ProcessEnv = process.env,
  log: Pick<Logger, 'warn' | 'log'> = new Logger('ThrottlerStorage'),
): ThrottlerStorage {
  const memory = new ThrottlerStorageService();
  const url = env.REDIS_URL?.trim();
  if (!url) {
    log.log('REDIS_URL unset — HTTP rate limits use in-process memory.');
    return memory;
  }
  const redis = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableReadyCheck: true,
    lazyConnect: true,
  });
  redis.on('error', (err) => {
    log.warn(`Redis rate-limit store error: ${err.message}`);
  });
  log.log('HTTP rate limits use Redis.');
  return new RedisThrottlerStorage(redis, memory, log);
}

export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(
    private readonly redis: Redis,
    private readonly fallback: ThrottlerStorage,
    private readonly log: Pick<Logger, 'warn'> = new Logger('ThrottlerStorage'),
  ) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      return await incrementRedis(this.redis, key, ttl, limit, blockDuration, throttlerName);
    } catch (err) {
      this.log.warn(
        `Redis increment failed, using in-process fallback: ${err instanceof Error ? err.message : String(err)}`,
      );
      return this.fallback.increment(key, ttl, limit, blockDuration, throttlerName);
    }
  }
}

async function incrementRedis(
  redis: Redis,
  key: string,
  ttl: number,
  limit: number,
  blockDuration: number,
  throttlerName: string,
): Promise<ThrottlerStorageRecord> {
  const hitsKey = `${PREFIX}${throttlerName}:${key}`;
  const blockKey = `${hitsKey}:block`;
  const now = Date.now();

  void now;
  const blockedTtl = await redis.pttl(blockKey);
  if (blockedTtl > 0) {
    const hits = Number((await redis.get(hitsKey)) ?? limit + 1);
    const hitTtl = await redis.pttl(hitsKey);
    return {
      totalHits: hits,
      timeToExpire: Math.max(1, Math.ceil((hitTtl > 0 ? hitTtl : ttl) / 1000)),
      isBlocked: true,
      timeToBlockExpire: Math.max(1, Math.ceil(blockedTtl / 1000)),
    };
  }

  const hits = await redis.incr(hitsKey);
  if (hits === 1) await redis.pexpire(hitsKey, ttl);
  const hitTtl = await redis.pttl(hitsKey);
  const timeToExpire = Math.max(1, Math.ceil((hitTtl > 0 ? hitTtl : ttl) / 1000));

  if (hits > limit) {
    const blockMs = blockDuration > 0 ? blockDuration : ttl;
    await redis.set(blockKey, '1', 'PX', blockMs);
    return {
      totalHits: hits,
      timeToExpire,
      isBlocked: true,
      timeToBlockExpire: Math.max(1, Math.ceil(blockMs / 1000)),
    };
  }

  return {
    totalHits: hits,
    timeToExpire,
    isBlocked: false,
    timeToBlockExpire: 0,
  };
}
