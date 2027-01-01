import { describe, expect, it } from 'vitest';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { createThrottlerStorage, RedisThrottlerStorage } from './redis-throttler.storage';

describe('createThrottlerStorage', () => {
  it('uses in-process memory when REDIS_URL is unset', async () => {
    const storage = createThrottlerStorage({}, { log: () => undefined, warn: () => undefined });
    expect(storage).toBeInstanceOf(ThrottlerStorageService);
    const hit = await storage.increment('k', 60_000, 10, 60_000, 'global');
    expect(hit.totalHits).toBe(1);
    expect(hit.isBlocked).toBe(false);
  });
});

describe('RedisThrottlerStorage fallback', () => {
  it('falls back to memory when Redis throws', async () => {
    const memory = new ThrottlerStorageService();
    const redis = {
      status: 'ready',
      pttl: async () => {
        throw new Error('redis down');
      },
    };
    const storage = new RedisThrottlerStorage(redis as never, memory, { warn: () => undefined });
    const hit = await storage.increment('k', 60_000, 10, 60_000, 'global');
    expect(hit.totalHits).toBe(1);
  });
});
