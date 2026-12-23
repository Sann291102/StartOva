import { afterEach, describe, expect, it, vi } from 'vitest';
import { DisplayAudienceService, VIEWER_METRICS } from './display-audience.service';

function fakePrisma() {
  return {
    usageCounter: {
      upsert: vi.fn(async () => ({})),
      groupBy: vi.fn(async () => [] as Array<{ metric: string; periodKey: string; _count: { _all: number } }>),
    },
  };
}

function service(prisma: ReturnType<typeof fakePrisma>) {
  return new DisplayAudienceService(prisma as never);
}

afterEach(() => {
  delete process.env.MARKET_DATA_DISPLAY_DELAY_MIN;
});

describe('DisplayAudienceService.note', () => {
  it('writes one idempotent row per customer per IST day, keyed by the live metric', async () => {
    const prisma = fakePrisma();
    const svc = service(prisma);
    const t = new Date('2026-12-23T04:00:00.000Z'); // 09:30 IST
    svc.note('user-1', t);
    svc.note('user-1', t);
    svc.note('user-2', t);
    expect(prisma.usageCounter.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.usageCounter.upsert.mock.calls[0]).toEqual([
      {
        where: { userId_metric_periodKey: { userId: 'user-1', metric: VIEWER_METRICS.live, periodKey: '2026-12-23' } },
        create: { userId: 'user-1', metric: VIEWER_METRICS.live, periodKey: '2026-12-23', used: 1 },
        update: {},
      },
    ]);
  });

  it('starts a new day at IST midnight, not UTC midnight', () => {
    const prisma = fakePrisma();
    const svc = service(prisma);
    svc.note('user-1', new Date('2026-12-23T18:00:00.000Z')); // 23:30 IST on the 23rd
    svc.note('user-1', new Date('2026-12-23T18:40:00.000Z')); // 00:10 IST on the 24th
    const days = prisma.usageCounter.upsert.mock.calls.map((c) => (c as unknown as [{ create: { periodKey: string } }])[0].create.periodKey);
    expect(days).toEqual(['2026-12-23', '2026-12-24']);
  });

  it('counts under the delayed metric when prices are delayed', () => {
    process.env.MARKET_DATA_DISPLAY_DELAY_MIN = '15';
    const prisma = fakePrisma();
    service(prisma).note('user-1');
    expect((prisma.usageCounter.upsert.mock.calls[0] as unknown as [{ create: { metric: string } }])[0].create.metric).toBe(
      VIEWER_METRICS.delayed,
    );
  });

  it('a failed write is retried on the next request and never throws into the caller', async () => {
    const prisma = fakePrisma();
    prisma.usageCounter.upsert.mockRejectedValueOnce(new Error('db down'));
    const svc = service(prisma);
    expect(() => svc.note('user-1')).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    svc.note('user-1');
    expect(prisma.usageCounter.upsert).toHaveBeenCalledTimes(2);
  });

  it('ignores an empty id', () => {
    const prisma = fakePrisma();
    service(prisma).note('');
    expect(prisma.usageCounter.upsert).not.toHaveBeenCalled();
  });

  it('refuses to start on a malformed delay setting', () => {
    process.env.MARKET_DATA_DISPLAY_DELAY_MIN = '15 minutes';
    expect(() => service(fakePrisma())).toThrow(/MARKET_DATA_DISPLAY_DELAY_MIN/);
  });
});

describe('DisplayAudienceService.audience', () => {
  it('returns every day in the window, newest first, with zeros where nobody came', async () => {
    const prisma = fakePrisma();
    prisma.usageCounter.groupBy.mockResolvedValueOnce([
      { metric: VIEWER_METRICS.live, periodKey: '2026-12-23', _count: { _all: 4 } },
      { metric: VIEWER_METRICS.delayed, periodKey: '2026-12-22', _count: { _all: 2 } },
      { metric: VIEWER_METRICS.live, periodKey: '2025-01-01', _count: { _all: 9 } }, // outside the window
    ]);
    const out = await service(prisma).audience(3, new Date('2026-12-23T06:00:00.000Z'));
    expect(out.policy).toEqual({ mode: 'live', delayMinutes: 0, via: 'Dhan' });
    expect(out.days).toEqual([
      { day: '2026-12-23', live: 4, delayed: 0 },
      { day: '2026-12-22', live: 0, delayed: 2 },
      { day: '2026-12-21', live: 0, delayed: 0 },
    ]);
  });

  it('bounds the window to 1..366 days', async () => {
    const prisma = fakePrisma();
    const svc = service(prisma);
    expect((await svc.audience(0)).days).toHaveLength(1);
    expect((await svc.audience(10_000)).days).toHaveLength(366);
    expect((await svc.audience(Number.NaN)).days).toHaveLength(30);
  });
});
