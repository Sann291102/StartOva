import { describe, expect, it, vi } from 'vitest';
import type { LeaderElectionService } from '../common/leader-election';
import type { NotificationService } from '../notification/notification.service';
import type { PrismaService } from '../prisma/prisma.service';
import { CalendarWatchService } from './calendar-watch.service';

/** A year without a holiday list makes every weekday a trading day, silently. */
describe('CalendarWatchService', () => {
  const setup = () => {
    vi.stubEnv('OPERATOR_ALERT_EMAILS', 'operator@example.com');
    const createManyUnique = vi.fn(async () => 1);
    const prisma = { user: { findMany: async () => [{ id: 'op' }] } } as unknown as PrismaService;
    const leader = { register: () => undefined, isLeader: () => true } as unknown as LeaderElectionService;
    return { createManyUnique, watch: new CalendarWatchService(prisma, leader, { createManyUnique } as unknown as NotificationService) };
  };

  it('tells the operators a month before a year without a list', async () => {
    const { watch, createManyUnique } = setup();
    await watch.check(new Date('2027-12-05T06:00:00Z'));
    expect(createManyUnique).toHaveBeenCalledWith('op', [
      expect.objectContaining({ title: 'No exchange holidays for 2028', dedupeKey: 'calendar:2028:2027-12' }),
    ]);
  });

  it('is quiet while the coming month is covered', async () => {
    const { watch, createManyUnique } = setup();
    await watch.check(new Date('2026-12-23T06:00:00Z'));
    expect(createManyUnique).not.toHaveBeenCalled();
  });
});
