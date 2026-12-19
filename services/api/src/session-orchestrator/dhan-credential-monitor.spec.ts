import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DhanCredentialMonitorService,
  assessCredential,
  type BridgeCredentialRead,
} from './dhan-credential-monitor.service';

const NOW = Date.parse('2026-12-18T00:00:00Z'); // 05:30 IST

function read(over: Partial<BridgeCredentialRead> = {}): BridgeCredentialRead {
  return {
    reachable: true,
    healthy: true,
    source: 'env',
    lastFault: null,
    tokenExpiresAt: '2026-12-18T01:49:00Z',
    fingerprint: 'abc123def456',
    ...over,
  };
}

describe('assessCredential', () => {
  it('is ok with plenty of life left', () => {
    const a = assessCredential(read({ tokenExpiresAt: '2026-12-18T20:00:00Z' }), NOW);
    expect(a.level).toBe('ok');
    expect(a.status).toBe('ok');
  });

  it('warns under three hours and again under one hour', () => {
    expect(assessCredential(read(), NOW).level).toBe('warn-180'); // 109 min
    const soon = assessCredential(read({ tokenExpiresAt: '2026-12-18T00:45:00Z' }), NOW);
    expect(soon.level).toBe('warn-60');
    expect(soon.status).toBe('degraded');
    expect(soon.detail).toContain('npm run dhan:login');
  });

  it('is an error once expired, even if nothing has refused the token yet', () => {
    const a = assessCredential(read({ tokenExpiresAt: '2026-12-17T23:59:00Z', healthy: true }), NOW);
    expect(a.level).toBe('expired');
    expect(a.status).toBe('error');
  });

  it('is an error when Dhan refuses the token', () => {
    const a = assessCredential(read({ healthy: false, lastFault: '401 invalid token' }), NOW);
    expect(a.level).toBe('rejected');
    expect(a.detail).toContain('401 invalid token');
  });

  it('says plainly when no token is installed at all', () => {
    const a = assessCredential(read({ healthy: false, source: 'none', fingerprint: null, tokenExpiresAt: null }), NOW);
    expect(a.level).toBe('missing');
    expect(a.detail).toContain('No Dhan access token is installed');
  });

  it('says it cannot tell when the bridge is down, rather than guessing', () => {
    const a = assessCredential(read({ reachable: false }), NOW);
    expect(a.level).toBe('unknown');
    expect(a.status).toBe('degraded');
  });
});

describe('DhanCredentialMonitorService alerts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPERATOR_ALERT_EMAILS;
  });

  function make(bridge: Record<string, unknown>) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(bridge), { status: 200 })),
    );
    const findMany = vi.fn(async () => [{ id: 'admin-1' }]);
    const prisma = { user: { findMany } };
    const leader = { register: vi.fn(), isLeader: vi.fn(() => true) };
    const createManyUnique = vi.fn(async () => 1);
    const notifications = { createManyUnique };
    const svc = new DhanCredentialMonitorService(prisma as never, leader as never, notifications as never);
    return { svc, findMany, createManyUnique };
  }

  it('alerts the named operators only, with a per-token per-level dedupe key', async () => {
    process.env.OPERATOR_ALERT_EMAILS = 'Ops@Example.com, second@example.com';
    const h = make({ credential: { healthy: true, source: 'env', tokenExpiresAt: '2026-12-18T00:45:00Z', fingerprint: 'fp1' } });
    const a = await h.svc.tick(NOW);
    expect(a?.level).toBe('warn-60');
    expect(h.findMany).toHaveBeenCalledWith({
      where: { email: { in: ['ops@example.com', 'second@example.com'], mode: 'insensitive' } },
      select: { id: true },
    });
    expect(h.createManyUnique).toHaveBeenCalledWith('admin-1', [
      expect.objectContaining({ category: 'broker', dedupeKey: 'dhan-token:fp1:warn-60' }),
    ]);
  });

  it('sends nothing when no operators are configured (health surfaces still show it)', async () => {
    const h = make({ credential: { healthy: false, source: 'none', fingerprint: null, tokenExpiresAt: null } });
    const a = await h.svc.tick(NOW);
    expect(a?.level).toBe('missing');
    expect(h.createManyUnique).not.toHaveBeenCalled();
  });

  it('dedupes a missing-token alert per day, not forever', async () => {
    process.env.OPERATOR_ALERT_EMAILS = 'ops@example.com';
    const h = make({ credential: { healthy: false, source: 'none', fingerprint: null, tokenExpiresAt: null } });
    await h.svc.tick(NOW);
    expect(h.createManyUnique).toHaveBeenCalledWith('admin-1', [expect.objectContaining({ dedupeKey: 'dhan-token:none-2026-12-18:missing' })]);
  });

  it('does not alert while the token is healthy', async () => {
    const h = make({ credential: { healthy: true, source: 'env', tokenExpiresAt: '2026-12-18T20:00:00Z', fingerprint: 'fp1' } });
    await h.svc.tick(NOW);
    expect(h.createManyUnique).not.toHaveBeenCalled();
  });

  it('never puts a token in the alert', async () => {
    process.env.OPERATOR_ALERT_EMAILS = 'ops@example.com';
    const h = make({ credential: { healthy: false, source: 'env', lastFault: 'refused', tokenExpiresAt: null, fingerprint: 'fp2' } });
    await h.svc.tick(NOW);
    const body = JSON.stringify(h.createManyUnique.mock.calls);
    expect(body).not.toMatch(/[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/);
  });
});
