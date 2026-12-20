import { describe, expect, it } from 'vitest';
import { ACCESS_TEXT, accessGate, decideAccess, expiryProblem, type AccessFacts, type AccessGate } from './intelligence-access';
import { IntelligenceAccessService } from './intelligence-access.service';
import { bannedWording } from './evidence-record';

const NOW = new Date('2026-12-21T06:00:00Z');
const CUTOFF = new Date('2026-12-21T00:00:00Z');
const ON: AccessGate = { mode: 'on', cutoff: CUTOFF };
const OFF: AccessGate = { mode: 'off' };
const facts = (over: Partial<AccessFacts> = {}): AccessFacts => ({ override: null, sentinelNow: false, addonPlan: false, sentinelBeforeCutoff: false, ...over });

describe('the add-on gate switch', () => {
  it('is off unless asked for, and on only with a past, explicit cutoff', () => {
    expect(accessGate({}, NOW)).toEqual({ mode: 'off' });
    expect(accessGate({ INTELLIGENCE_ADDON_GATE: 'off', INTELLIGENCE_ADDON_CUTOFF: CUTOFF.toISOString() }, NOW)).toEqual({ mode: 'off' });
    expect(accessGate({ INTELLIGENCE_ADDON_GATE: 'on', INTELLIGENCE_ADDON_CUTOFF: '2026-12-21T05:30:00+05:30' }, NOW)).toEqual({ mode: 'on', cutoff: CUTOFF });
  });

  it('stays off when the cutoff is missing, malformed, date-only or in the future (rule 6)', () => {
    expect(accessGate({ INTELLIGENCE_ADDON_GATE: 'on' }, NOW)).toEqual({ mode: 'misconfigured', problem: 'cutoff_missing' });
    expect(accessGate({ INTELLIGENCE_ADDON_GATE: 'on', INTELLIGENCE_ADDON_CUTOFF: 'yesterday' }, NOW)).toMatchObject({ problem: 'cutoff_invalid' });
    expect(accessGate({ INTELLIGENCE_ADDON_GATE: 'on', INTELLIGENCE_ADDON_CUTOFF: '2026-12-21' }, NOW)).toMatchObject({ problem: 'cutoff_invalid' });
    expect(accessGate({ INTELLIGENCE_ADDON_GATE: 'on', INTELLIGENCE_ADDON_CUTOFF: '2027-01-01T00:00:00Z' }, NOW)).toMatchObject({ problem: 'cutoff_in_future' });
    // Misconfigured decides exactly like off.
    const mis = accessGate({ INTELLIGENCE_ADDON_GATE: 'on' }, NOW);
    for (const f of [facts({ sentinelNow: true }), facts(), facts({ sentinelNow: true, sentinelBeforeCutoff: true })]) {
      expect(decideAccess(mis, f)).toEqual(decideAccess(OFF, f));
    }
  });
});

describe('who gets in (owner decision, 2026-12-20)', () => {
  it('gate off: today\'s rule, the sentinel capability', () => {
    expect(decideAccess(OFF, facts({ sentinelNow: true }))).toMatchObject({ allowed: true, reason: 'sentinel', gate: 'off' });
    expect(decideAccess(OFF, facts())).toMatchObject({ allowed: false, reason: 'no_sentinel' });
  });

  it('rules 1, 2 and 6: switching the gate on keeps every Sentinel subscriber from before the cutoff', () => {
    const existing = facts({ sentinelNow: true, sentinelBeforeCutoff: true });
    expect(decideAccess(OFF, existing).allowed).toBe(true);
    expect(decideAccess(ON, existing)).toMatchObject({ allowed: true, reason: 'existing_sentinel', gate: 'on' });
  });

  it('rule 3: a new Sentinel subscriber needs the add-on', () => {
    expect(decideAccess(ON, facts({ sentinelNow: true }))).toMatchObject({ allowed: false, reason: 'addon_required' });
    expect(decideAccess(ON, facts({ sentinelNow: true, addonPlan: true }))).toMatchObject({ allowed: true, reason: 'addon_plan' });
    // An existing subscriber whose Sentinel access has since ended is not let in by history alone.
    expect(decideAccess(ON, facts({ sentinelBeforeCutoff: true }))).toMatchObject({ allowed: false, reason: 'addon_required' });
  });

  it('rule 4: an admin grant or revoke wins in either mode, and says until when', () => {
    const until = new Date('2027-01-31T00:00:00Z');
    expect(decideAccess(ON, facts({ override: { granted: true, expiresAt: until } }))).toEqual({ allowed: true, reason: 'admin_grant', gate: 'on', until: until.toISOString() });
    expect(decideAccess(OFF, facts({ sentinelNow: true, override: { granted: false, expiresAt: until } }))).toMatchObject({ allowed: false, reason: 'admin_revoked' });
    expect(decideAccess(ON, facts({ sentinelNow: true, sentinelBeforeCutoff: true, override: { granted: false, expiresAt: until } }))).toMatchObject({ allowed: false });
  });

  it('customer-facing words carry no price, checkout or instruction', () => {
    for (const t of Object.values(ACCESS_TEXT)) {
      expect(bannedWording(t), t).toEqual([]);
      expect(t).not.toMatch(/\b(checkout|pay|price|₹|\$)\b/i);
    }
  });

  it('an admin expiry must be in the future and at most 400 days ahead', () => {
    expect(expiryProblem(new Date(NOW.getTime() - 1), NOW)).toBe('in_past');
    expect(expiryProblem(new Date('nope'), NOW)).toBe('in_past');
    expect(expiryProblem(new Date(NOW.getTime() + 401 * 86_400_000), NOW)).toBe('too_far');
    expect(expiryProblem(new Date(NOW.getTime() + 30 * 86_400_000), NOW)).toBeNull();
  });
});

// ---------------------------------------------------------------- service, with in-memory stores

type Override = { userId: string; capability: string; granted: boolean; reason: string; grantedBy: string; expiresAt: Date | null; createdAt: Date };
type Sub = { userId: string; createdAt: Date; capabilities: string[] };

function harness(opts: { overrides?: Override[]; subs?: Sub[]; sentinel?: Record<string, boolean>; addon?: Record<string, boolean> } = {}) {
  const overrides = [...(opts.overrides ?? [])];
  const audits: Array<{ userId: string; eventType: string; metadata: Record<string, unknown> }> = [];
  const users = [
    { id: 'u-old', email: 'old@example.com' },
    { id: 'u-new', email: 'new@example.com' },
  ];
  const live = (o: Override, now: Date) => !o.expiresAt || o.expiresAt > now;
  const prisma = {
    entitlementOverride: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const now = new Date();
        const rows = overrides
          .filter((o) => o.userId === where.userId && o.capability === where.capability)
          .filter((o) => (where.OR ? live(o, now) : true))
          .filter((o) => (where.granted === undefined ? true : o.granted === where.granted))
          .filter((o) => (where.createdAt ? o.createdAt < (where.createdAt as { lt: Date }).lt : true))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return rows[0] ?? null;
      },
      findMany: async ({ where }: { where: { userId: string; capability: string } }) =>
        overrides.filter((o) => o.userId === where.userId && o.capability === where.capability).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      create: ({ data }: { data: Omit<Override, 'createdAt'> }) => ({ kind: 'override', data }),
    },
    subscription: {
      findFirst: async ({ where }: { where: { userId: string; createdAt: { lt: Date } } }) =>
        (opts.subs ?? []).find((s) => s.userId === where.userId && s.createdAt < where.createdAt.lt && s.capabilities.includes('sentinel')) ?? null,
    },
    auditEvent: { create: ({ data }: { data: (typeof audits)[number] }) => ({ kind: 'audit', data }) },
    user: { findUnique: async ({ where }: { where: { email: string } }) => users.find((u) => u.email === where.email) ?? null },
    $transaction: async (ops: Array<{ kind: string; data: never }>) => {
      for (const op of ops) {
        if (op.kind === 'override') overrides.push({ ...(op.data as Omit<Override, 'createdAt'>), createdAt: new Date(Date.now() + overrides.length) });
        else audits.push(op.data);
      }
      return ops;
    },
  };
  const entitlements = {
    check: async (userId: string, capability: string) => ({ allowed: capability === 'sentinel' ? !!opts.sentinel?.[userId] : !!opts.addon?.[userId] }),
  };
  const svc = new IntelligenceAccessService(prisma as never, entitlements as never);
  return { svc, overrides, audits };
}

describe('IntelligenceAccessService', () => {
  const ENV = { ...process.env };
  const setGate = (on: boolean) => {
    process.env.INTELLIGENCE_ADDON_GATE = on ? 'on' : 'off';
    process.env.INTELLIGENCE_ADDON_CUTOFF = new Date(Date.now() - 3600_000).toISOString();
  };
  const restore = () => {
    process.env.INTELLIGENCE_ADDON_GATE = ENV.INTELLIGENCE_ADDON_GATE;
    process.env.INTELLIGENCE_ADDON_CUTOFF = ENV.INTELLIGENCE_ADDON_CUTOFF;
    if (ENV.INTELLIGENCE_ADDON_GATE === undefined) delete process.env.INTELLIGENCE_ADDON_GATE;
    if (ENV.INTELLIGENCE_ADDON_CUTOFF === undefined) delete process.env.INTELLIGENCE_ADDON_CUTOFF;
  };

  it('turning the gate on keeps the existing subscriber and asks the new one for the add-on', async () => {
    const { svc } = harness({
      subs: [
        { userId: 'u-old', createdAt: new Date(Date.now() - 30 * 86_400_000), capabilities: ['sentinel'] },
        { userId: 'u-new', createdAt: new Date(), capabilities: ['sentinel'] },
      ],
      sentinel: { 'u-old': true, 'u-new': true },
    });
    try {
      setGate(false);
      expect((await svc.decide('u-old')).allowed).toBe(true);
      expect((await svc.decide('u-new')).allowed).toBe(true);
      setGate(true);
      expect(await svc.decide('u-old')).toMatchObject({ allowed: true, reason: 'existing_sentinel' });
      expect(await svc.decide('u-new')).toMatchObject({ allowed: false, reason: 'addon_required' });
    } finally {
      restore();
    }
  });

  it('an admin Sentinel grant from before the cutoff also counts as existing', async () => {
    const { svc } = harness({
      overrides: [{ userId: 'u-old', capability: 'sentinel', granted: true, reason: 'tester', grantedBy: 'x', expiresAt: null, createdAt: new Date(Date.now() - 86_400_000) }],
      sentinel: { 'u-old': true },
    });
    try {
      setGate(true);
      expect(await svc.decide('u-old')).toMatchObject({ allowed: true, reason: 'existing_sentinel' });
    } finally {
      restore();
    }
  });

  it('admin grant and revoke: reason and expiry stored, audit row names the admin, newest wins, history kept', async () => {
    const { svc, overrides, audits } = harness({ sentinel: { 'u-new': true } });
    try {
      setGate(true);
      const until = new Date(Date.now() + 30 * 86_400_000);
      const granted = await svc.adminSet({ email: 'new@example.com', granted: true, reason: 'Beta tester access', expiresAt: until, actor: { id: 'operator:op1', email: 'ops@example.com' } });
      expect(granted.decision).toMatchObject({ allowed: true, reason: 'admin_grant', until: until.toISOString() });
      expect(overrides[0]).toMatchObject({ userId: 'u-new', capability: 'intelligence_addon', granted: true, reason: 'Beta tester access', grantedBy: 'operator:op1 (ops@example.com)', expiresAt: until });
      expect(audits[0]).toMatchObject({ userId: 'u-new', eventType: 'intelligence.access.granted', metadata: { actor: 'operator:op1', reason: 'Beta tester access' } });

      const revoked = await svc.adminSet({ email: 'new@example.com', granted: false, reason: 'Beta tester left', expiresAt: until, actor: { id: 'operator:op1', email: null } });
      expect(revoked.decision).toMatchObject({ allowed: false, reason: 'admin_revoked' });
      expect(revoked.history.map((h) => [h.granted, h.inForce])).toEqual([
        [false, true],
        [true, false],
      ]);
      expect(audits.map((a) => a.eventType)).toEqual(['intelligence.access.granted', 'intelligence.access.revoked']);
    } finally {
      restore();
    }
  });

  it('refuses a past or far expiry, and an unknown email, writing nothing', async () => {
    const { svc, overrides, audits } = harness();
    const actor = { id: 'u-admin', email: null };
    await expect(svc.adminSet({ email: 'new@example.com', granted: true, reason: 'Beta tester access', expiresAt: new Date(Date.now() - 1000), actor })).rejects.toThrow(/future/);
    await expect(svc.adminSet({ email: 'new@example.com', granted: true, reason: 'Beta tester access', expiresAt: new Date(Date.now() + 500 * 86_400_000), actor })).rejects.toThrow(/400 days/);
    await expect(svc.adminSet({ email: 'nobody@example.com', granted: true, reason: 'Beta tester access', expiresAt: new Date(Date.now() + 86_400_000), actor })).rejects.toThrow(/No user/);
    expect(overrides).toEqual([]);
    expect(audits).toEqual([]);
  });

  it('the caller\'s own view names no checkout', async () => {
    const { svc } = harness({ sentinel: { 'u-new': true } });
    try {
      setGate(true);
      expect(await svc.mine('u-new')).toMatchObject({ allowed: false, reason: 'addon_required', checkout: 'not_available' });
    } finally {
      restore();
    }
  });
});
