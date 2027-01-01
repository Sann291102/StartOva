import { describe, expect, it, vi } from 'vitest';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { AccountService } from './account.service';

/**
 * The account overview reads only the caller's own rows and decides each
 * subscription's state by the entitlement rule. Unit level: Prisma is a stub;
 * the EntitlementsService is the real one (its state helpers touch no I/O).
 */

const DAY = 86_400_000;
const NOW = new Date('2026-12-22T10:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * DAY);
const plan = (code: string, graceDays = 0) => ({ code, name: code, graceDays });
const sub = (over: Record<string, unknown>) => ({
  id: 's',
  status: 'ACTIVE',
  startedAt: at(-10),
  expiresAt: at(10),
  trialEndsAt: null,
  canceledAt: null,
  billingProvider: 'stripe',
  billingReference: 'pi_x',
  cancelAtPeriodEnd: false,
  plan: plan('intelligence'),
  ...over,
});

function harness(subs: unknown[], overrides: unknown[] = [], orders: unknown[] = []) {
  const prisma = {
    user: {
      findUnique: vi.fn(async () => ({
        id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', emailVerifiedAt: NOW, createdAt: at(-100), lockedUntil: null, avatar: null,
      })),
    },
    subscription: { findMany: vi.fn(async () => subs) },
    entitlementOverride: { findMany: vi.fn(async () => overrides) },
    billingOrder: { findMany: vi.fn(async () => orders) },
  };
  const svc = new AccountService(prisma as never, new EntitlementsService({} as never));
  return { svc, prisma };
}

describe('account overview', () => {
  it('reads every table by the caller id only, bounded', async () => {
    const h = harness([]);
    await h.svc.overview('u1', NOW);
    expect(h.prisma.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u1' } }));
    expect(h.prisma.subscription.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1' }, take: 50 }));
    expect(h.prisma.billingOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1' }, take: 50 }));
    expect(h.prisma.entitlementOverride.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'u1' }) }));
  });

  it('a running prepaid pass is active, renews manually, and counts down from the server clock', async () => {
    const { svc } = harness([sub({ id: 'p1' })]);
    const o = await svc.overview('u1', NOW);
    expect(o.current).toHaveLength(1);
    expect(o.current[0]).toMatchObject({ id: 'p1', state: 'active', renewal: 'manual', source: 'payment', canCancel: false, isAddOn: false });
    expect(o.current[0].remainingSeconds).toBe(10 * 86_400);
  });

  it('Basic days behind Gold say from when they run, and how many they are', async () => {
    const { svc } = harness([sub({ id: 'g', expiresAt: at(28), plan: plan('intelligence_gold') }), sub({ id: 'b', expiresAt: at(48), plan: plan('intelligence_basic') }), sub({ id: 'l', expiresAt: at(48), billingReference: 'sub_1', plan: plan('learning_pro') })]);
    const by = Object.fromEntries((await svc.overview('u1', NOW)).current.map((s) => [s.id, s]));
    expect(by.b).toMatchObject({ waitsUntil: at(28).toISOString(), remainingSeconds: 20 * 86_400 });
    expect(by.g).toMatchObject({ waitsUntil: null, remainingSeconds: 28 * 86_400 });
    expect(by.l).toMatchObject({ waitsUntil: null });
  });

  it('a pass past its end date is expired even before the sweep marks it, and is history only', async () => {
    const { svc } = harness([sub({ id: 'p2', expiresAt: at(-1) })]);
    const o = await svc.overview('u1', NOW);
    expect(o.current).toHaveLength(0);
    expect(o.history[0]).toMatchObject({ id: 'p2', state: 'expired', renewal: 'none', remainingSeconds: null });
  });

  it('a recurring subscription in its grace days is still current', async () => {
    const { svc } = harness([sub({ id: 'r1', billingReference: 'sub_x', expiresAt: at(-1), plan: plan('learning_pro', 3) })]);
    const o = await svc.overview('u1', NOW);
    expect(o.current[0]).toMatchObject({ state: 'grace', renewal: 'auto', canCancel: true });
    expect(o.current[0].remainingSeconds).toBe(2 * 86_400);
  });

  it('a recurring subscription set to stop can be resumed', async () => {
    const { svc } = harness([sub({ billingReference: 'sub_y', cancelAtPeriodEnd: true })]);
    const o = await svc.overview('u1', NOW);
    expect(o.current[0]).toMatchObject({ renewal: 'ends', canCancel: false, canResume: true });
  });

  it('a disputed pass shows as paused, with no countdown', async () => {
    const { svc } = harness([sub({ status: 'SUSPENDED' })]);
    const o = await svc.overview('u1', NOW);
    expect(o.current[0]).toMatchObject({ state: 'paused', remainingSeconds: null });
  });

  it('add-ons are listed apart from plans, and canceled rows only in history', async () => {
    const { svc } = harness([
      sub({ id: 'a1', plan: plan('autonomous_paper') }),
      sub({ id: 'c1', status: 'CANCELED', canceledAt: at(-2) }),
    ]);
    const o = await svc.overview('u1', NOW);
    expect(o.addOns.map((s) => s.id)).toEqual(['a1']);
    expect(o.current).toHaveLength(0);
    expect(o.history.find((s) => s.id === 'c1')).toMatchObject({ state: 'canceled' });
  });

  it('shows an operator grant only when the newest override for it grants', async () => {
    const { svc } = harness(
      [],
      [
        { capability: 'sentinel', granted: false, expiresAt: null, createdAt: at(-1) },
        { capability: 'sentinel', granted: true, expiresAt: null, createdAt: at(-5) },
        { capability: 'ai_research', granted: true, expiresAt: at(3), createdAt: at(-1) },
      ],
    );
    const o = await svc.overview('u1', NOW);
    expect(o.grants.map((g) => g.capability)).toEqual(['ai_research']);
  });

  it('reports a locked account as locked', async () => {
    const h = harness([]);
    h.prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u1', email: 'a@example.com', firstName: null, lastName: null, emailVerifiedAt: null, createdAt: at(-1), lockedUntil: at(1), avatar: null,
    } as never);
    const o = await h.svc.overview('u1', NOW);
    expect(o.identity).toMatchObject({ status: 'locked', emailVerified: false });
  });
});
