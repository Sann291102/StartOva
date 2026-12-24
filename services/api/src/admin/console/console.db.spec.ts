import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AccountService } from '../../account/account.service';
import type { AuthService } from '../../auth/auth.service';
import { EntitlementsService } from '../../entitlements/entitlements.service';
import { LearningQualityService } from '../../learning/v2/learning-quality.service';
import { ExecutionControlService } from '../../paper-execution/execution-control.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { RegistryService } from '../../registry/registry.service';
import type { AdminActor } from '../operator/operator-rights';
import { ConsoleService } from './console.service';

const URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(URL)) throw new Error('console.db.spec refuses to run against port 5433.');

/** The people, operators and records of the console against a real Postgres. Everybody here is made up. */
describe.skipIf(!URL)('the console’s own reads (real Postgres)', () => {
  let prisma: PrismaService;
  let desk: ConsoleService;
  const tag = randomUUID().slice(0, 8);
  const address = (name: string) => `${name}-${tag}@example.com`;
  const ids: Record<string, string> = {};
  const auth = { resendVerification: vi.fn(async () => ({ devVerifyUrl: 'http://secret' })), requestPasswordReset: vi.fn(async () => ({ ok: true, devCode: '123456' })), revokeOtherSessions: vi.fn(async () => ({ revoked: 2 })) };
  const registry = { snapshot: vi.fn(async () => ({ processes: [{ name: 'Analysis', status: 'down' }, { name: 'API', status: 'up' }] })) };
  const operator = async (name: string, role: string) => (await prisma.operatorAccount.create({ data: { email: address(name), passwordHash: 'x', role } })).id;
  const actor = (id: string, role: AdminActor['role'] = 'owner'): AdminActor => ({ id: `operator:${id}`, email: address('owner'), role });

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    prisma = new PrismaService();
    await prisma.$connect();
    const quality = new LearningQualityService(prisma);
    desk = new ConsoleService(prisma, new AccountService(prisma, new EntitlementsService(prisma)), auth as unknown as AuthService, quality, new ExecutionControlService(prisma), registry as unknown as RegistryService);
    const plan = await prisma.plan.findFirstOrThrow({ where: { code: 'intelligence' } });
    const old = new Date(Date.now() - 40 * 86_400_000);
    for (const name of ['fresh', 'paying', 'ending', 'free']) ids[name] = (await prisma.user.create({ data: { email: address(name), emailVerifiedAt: new Date(), passwordHash: 'a-secret-hash', createdAt: name === 'fresh' ? new Date() : old } })).id;
    await prisma.subscription.create({ data: { userId: ids.paying!, planId: plan.id, billingProvider: 'stripe', billingReference: `pi_${tag}`, expiresAt: new Date(Date.now() + 20 * 86_400_000) } });
    await prisma.subscription.create({ data: { userId: ids.ending!, planId: plan.id, expiresAt: new Date(Date.now() + 2 * 86_400_000) } });
    await prisma.subscription.create({ data: { userId: ids.free!, planId: plan.id, expiresAt: new Date(Date.now() - 86_400_000) } });
  }, 60_000);
  afterAll(async () => {
    if (!prisma) return;
    const mine = Object.values(ids);
    await prisma.auditEvent.deleteMany({ where: { OR: [{ userId: { in: mine } }, { metadata: { path: ['operatorEmail'], equals: address('owner') } }] } });
    await prisma.subscription.deleteMany({ where: { userId: { in: mine } } });
    await prisma.user.deleteMany({ where: { id: { in: mine } } });
    await prisma.operatorAccount.deleteMany({ where: { email: { contains: tag } } });
    await prisma.$disconnect();
  });

  it('finds people by their address and by what they hold', async () => {
    const found = async (group: 'all' | 'free' | 'paying' | 'ending' | 'new') => (await desk.customers({ q: tag.toUpperCase(), group, page: 0 })).customers.map((c) => c.email.split('-')[0]).sort();
    expect(await found('all')).toEqual(['ending', 'free', 'fresh', 'paying']);
    // A pass that has ended is not a plan any more.
    expect(await found('free')).toEqual(['free', 'fresh']);
    expect(await found('paying')).toEqual(['paying']);
    expect(await found('ending')).toEqual(['ending']);
    expect(await found('new')).toEqual(['fresh']);
    const { customers } = await desk.customers({ q: address('paying'), group: 'all', page: 0 });
    expect(customers[0]!.plans).toEqual([expect.objectContaining({ code: 'intelligence', until: expect.any(Date) })]);
    expect((await desk.customers({ q: tag, group: 'all', page: 1 })).customers).toEqual([]);
  });

  it('shows one customer without a secret, and writes down who looked', async () => {
    const shown = await desk.customer(ids.paying!, actor('one', 'support'));
    expect(shown).toMatchObject({ account: { email: address('paying'), signIn: { password: true, google: false, phone: false } }, plans: [{ code: 'intelligence', state: 'active', renewal: 'manual' }], learning: { answered: 0, accuracy: null } });
    expect(JSON.stringify(shown)).not.toContain('a-secret-hash');
    const record = await prisma.auditEvent.findFirstOrThrow({ where: { eventType: 'admin.customer_opened', metadata: { path: ['customerId'], equals: ids.paying! } } });
    expect(record.metadata).toMatchObject({ operatorId: 'operator:one', role: 'support' });
    await expect(desk.customer(randomUUID(), actor('one'))).rejects.toMatchObject({ status: 404 });
  });

  it('sends links to the person only', async () => {
    const support = actor('one', 'support');
    expect(await desk.sendVerification(ids.free!, support)).toEqual({ ok: true });
    expect(await desk.sendPasswordReset(ids.free!, support)).toEqual({ ok: true });
    expect(auth.requestPasswordReset).toHaveBeenCalledWith(address('free'));
    expect(await desk.signOutEverywhere(ids.free!, support)).toEqual({ revoked: 2 });
    await expect(desk.signOutEverywhere(randomUUID(), support)).rejects.toMatchObject({ status: 404 });
    // An account with admin rights is for the owner only.
    await prisma.user.update({ where: { id: ids.fresh! }, data: { isAdmin: true } });
    await expect(desk.signOutEverywhere(ids.fresh!, support)).rejects.toMatchObject({ status: 403 });
    expect(await desk.signOutEverywhere(ids.fresh!, actor('one'))).toEqual({ revoked: 2 });
  });

  it('changes a role, but not one’s own, and never leaves the console without an owner', async () => {
    const others = await prisma.operatorAccount.findMany({ where: { role: 'owner', disabledAt: null }, select: { id: true } });
    const [a, b] = [await operator('owner', 'owner'), await operator('second', 'owner')];
    await expect(desk.setOperator(a, { role: 'support' }, actor(a))).rejects.toMatchObject({ status: 400 });
    // For this test only the two are owners.
    await prisma.operatorAccount.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { role: 'agents' } });
    try {
      const both = await Promise.allSettled([desk.setOperator(b, { role: 'billing' }, actor(a)), desk.setOperator(a, { enabled: false }, actor(b))]);
      expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await prisma.operatorAccount.count({ where: { role: 'owner', disabledAt: null } })).toBe(1);
    } finally {
      await prisma.operatorAccount.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { role: 'owner' } });
    }
    expect((await desk.operators()).operators.find((o) => o.id === b)).not.toHaveProperty('passwordHash');
  });

  it('sorts the record into groups and finds a person or an operator in it', async () => {
    await prisma.auditEvent.create({ data: { userId: ids.free!, eventType: 'user.login.failure', ip: '192.0.2.10' } });
    await prisma.auditEvent.create({ data: { eventType: 'admin.action', metadata: { action: 'POST /admin/notifications/broadcast', operatorEmail: address('owner'), asked: { title: `Closed on Saturday ${tag}` }, answer: { notified: 3 } } } });
    const kinds = async (group: 'all' | 'operators' | 'billing' | 'signin', q: string) => (await desk.audit({ group, q, hours: 24 })).rows.map((r) => r.eventType);
    expect(await kinds('signin', address('free'))).toEqual(['user.login.failure']);
    expect(await kinds('billing', address('free'))).toEqual([]);
    expect(await kinds('operators', address('owner'))).toContain('admin.action');
    const all = await desk.auditTotals(24);
    expect(all.totals.people).toBeGreaterThan(0);
    expect(all.totals.refused).toBeGreaterThan(0);
    expect(all.kinds.find((k) => k.eventType === 'user.login.failure')!.count).toBeGreaterThan(0);
    expect((await desk.announcements()).announcements.some((a) => JSON.stringify(a.metadata).includes(tag))).toBe(true);
  });

  it('says what needs somebody, by role, and does not hide what it cannot read', async () => {
    const event = await prisma.stripeWebhookEvent.create({ data: { eventId: `evt_${tag}`, type: 'invoice.paid', status: 'failed' } });
    try {
      const kinds = async (role: AdminActor['role']) => (await desk.attention(actor('one', role))).items.map((i) => i.kind);
      expect(await kinds('billing')).toEqual(expect.arrayContaining(['service_down', 'webhook_failed']));
      expect(await kinds('support')).not.toContain('webhook_failed');
      registry.snapshot.mockRejectedValueOnce(new Error('away'));
      expect((await desk.attention(actor('one', 'support'))).items).toContainEqual(expect.objectContaining({ kind: 'not_known', text: 'The services cannot be read right now' }));
    } finally {
      await prisma.stripeWebhookEvent.delete({ where: { id: event.id } });
    }
  });
});
