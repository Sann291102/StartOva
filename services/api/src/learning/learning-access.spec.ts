import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LearningApiService } from './learning.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { EntitlementsService, EntitlementDecision } from '../entitlements/entitlements.service';

/**
 * Entitlement + admin resolution for the Learning Platform.
 *
 * Pure, dependency-injected (a stub EntitlementsService) — no DB, no network,
 * matching services/api's existing guard-suite style. This is the security
 * boundary: which courses a user may open, and who counts as an administrator.
 */

function stubEntitlements(granted: Record<string, boolean>): EntitlementsService {
  return {
    async check(userId: string, capability: string): Promise<EntitlementDecision> {
      return {
        userId,
        capability,
        allowed: granted[capability] ?? false,
        reason: granted[capability] ? 'plan_grant' : 'no_subscription',
        decidedAt: new Date('2026-07-30T00:00:00Z'),
      };
    },
  } as unknown as EntitlementsService;
}

/** The account behind the token, as the database holds it. */
function stubUser(user: { email: string; emailVerifiedAt: Date | null } | null = null): PrismaService {
  return { user: { findUnique: async () => user } } as unknown as PrismaService;
}

const FREE_COURSE = { id: 'trading-basics', free: true };
const PREMIUM_COURSE = { id: 'price-action', free: false };

describe('LearningApiService — access control', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...savedEnv };
  });
  beforeEach(() => {
    delete process.env.LEARNING_ADMIN_EMAILS;
    delete process.env.LEARNING_PRO_CAPABILITY;
  });

  it('free course is open to everyone (no pro, not admin)', async () => {
    const svc = new LearningApiService(stubEntitlements({}), stubUser());
    const access = await svc.access('u1', 'nobody@example.com', FREE_COURSE);
    expect(access).toEqual({ allowed: true, reason: 'free' });
  });

  it('premium course is locked for a free user', async () => {
    const svc = new LearningApiService(stubEntitlements({}), stubUser());
    const access = await svc.access('u1', 'nobody@example.com', PREMIUM_COURSE);
    expect(access.allowed).toBe(false);
    expect(access.reason).toBe('requires_pro');
  });

  it('premium course unlocks with the Pro (sentinel) capability', async () => {
    const svc = new LearningApiService(stubEntitlements({ sentinel: true }), stubUser());
    const access = await svc.access('u1', 'nobody@example.com', PREMIUM_COURSE);
    expect(access).toEqual({ allowed: true, reason: 'pro' });
  });

  it('the Pro capability is configurable via LEARNING_PRO_CAPABILITY', async () => {
    process.env.LEARNING_PRO_CAPABILITY = 'learning';
    const svc = new LearningApiService(stubEntitlements({ learning: true, sentinel: false }), stubUser());
    expect((await svc.access('u1', 'x@x.com', PREMIUM_COURSE)).reason).toBe('pro');
  });

  it('admin (email allowlist) unlocks everything, no subscription needed', async () => {
    process.env.LEARNING_ADMIN_EMAILS = 'boss@example.com, admin@startova.example';
    const svc = new LearningApiService(stubEntitlements({}), stubUser({ email: 'admin@startova.example', emailVerifiedAt: new Date() }));
    expect((await svc.access('u1', 'admin@startova.example', PREMIUM_COURSE)).reason).toBe('admin');
    // case-insensitive
    expect((await svc.access('u1', 'ADMIN@STARTOVA.EXAMPLE', PREMIUM_COURSE)).reason).toBe('admin');
  });

  it('an allowlisted address that was never verified is not an admin', async () => {
    process.env.LEARNING_ADMIN_EMAILS = 'boss@example.com';
    const svc = new LearningApiService(stubEntitlements({}), stubUser({ email: 'boss@example.com', emailVerifiedAt: null }));
    expect(await svc.isAdmin('u1', 'boss@example.com')).toBe(false);
  });

  it('the address counts as the account holds it, not as the token claims it', async () => {
    process.env.LEARNING_ADMIN_EMAILS = 'boss@example.com';
    const svc = new LearningApiService(stubEntitlements({}), stubUser({ email: 'other@example.com', emailVerifiedAt: new Date() }));
    expect(await svc.isAdmin('u1', 'boss@example.com')).toBe(false);
  });

  it('admin via the learning_admin entitlement override', async () => {
    const svc = new LearningApiService(stubEntitlements({ learning_admin: true }), stubUser());
    expect(await svc.isAdmin('u1', 'nobody@example.com')).toBe(true);
    expect((await svc.access('u1', 'nobody@example.com', PREMIUM_COURSE)).reason).toBe('admin');
  });

  it('non-admin, non-pro user is not an admin', async () => {
    const svc = new LearningApiService(stubEntitlements({ sentinel: true }), stubUser());
    expect(await svc.isAdmin('u1', 'nobody@example.com')).toBe(false);
  });

  it('locked payload advertises the premium unlocks and an upgrade link', () => {
    const svc = new LearningApiService(stubEntitlements({}), stubUser());
    const payload = svc.lockedPayload();
    expect(payload.locked).toBe(true);
    expect(payload.title).toBe('Requires Learning Pro or StartOva Intelligence');
    expect(payload.unlocks).toContain('AI Teacher');
    expect(payload.unlocks).toContain('Quizzes');
    expect(payload.upgradeHref).toBe('/checkout?item=learning_monthly');
  });
});
