import { afterEach, describe, expect, it, vi } from 'vitest';
import { primaryFrontendUrl } from '../common/frontend-url';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GOOGLE_STATE_COOKIE, GoogleOauthService } from './google-oauth.service';

afterEach(() => vi.unstubAllEnvs());

type Row = Record<string, unknown>;

/** Only the calls `loginWithGoogle` makes; the data written is what is asserted. */
function harness(byEmail: Row) {
  const updates: Row[] = [];
  const revoked: Row[] = [];
  const tx = {
    user: {
      findUnique: async ({ where }: { where: Row }) => ('googleId' in where ? null : byEmail),
      update: async ({ data }: { data: Row }) => {
        updates.push(data);
        return { ...byEmail, ...data };
      },
    },
    $queryRaw: async () => [],
    refreshToken: {
      updateMany: async (args: Row) => {
        revoked.push(args);
        return { count: 1 };
      },
      create: async () => ({}),
    },
    auditEvent: { create: async () => ({}) },
  };
  const prisma = { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaService;
  const service = Object.create(AuthService.prototype) as AuthService;
  Object.assign(service, {
    prisma,
    audit: async () => undefined,
    notifyLogin: () => undefined,
    issue: async (id: string, email: string) => ({ accessToken: 'a', refreshToken: 'r', user: { id, email } }),
  });
  return { service, updates, revoked };
}

const profile = { googleId: 'g-1', email: 'u@example.com', emailVerified: true };

describe('linking Google to an account that already has the address', () => {
  it('drops the password and sessions of an account whose address was never proven', async () => {
    const h = harness({ id: 'u1', email: 'u@example.com', passwordHash: 'set-by-a-stranger', emailVerifiedAt: null });
    await h.service.loginWithGoogle(profile);
    expect(h.updates[0]).toMatchObject({ googleId: 'g-1', passwordHash: null, termsAcceptedAt: null, termsVersion: null });
    expect(h.revoked[0]).toMatchObject({ where: { userId: 'u1', revokedAt: null } });
  });

  it('keeps both for an account whose address was proven', async () => {
    const h = harness({ id: 'u1', email: 'u@example.com', passwordHash: 'own', emailVerifiedAt: new Date() });
    await h.service.loginWithGoogle(profile);
    expect(h.updates[0]).not.toHaveProperty('passwordHash');
    expect(h.revoked).toHaveLength(0);
  });
});

describe('the state cookie', () => {
  it('reaches the callback when the API sits behind /api', () => {
    const google = { start: () => ({ url: 'https://accounts.example/', rawState: 'abc' }) };
    const controller = Object.create(AuthController.prototype) as AuthController;
    Object.assign(controller, { google });
    const headers: Record<string, string> = {};
    controller.startGoogle({ setHeader: (k: string, v: string) => (headers[k] = v), redirect: () => undefined });
    expect(headers['Set-Cookie']).toContain(`${GOOGLE_STATE_COOKIE}=abc`);
    // A cookie limited to /auth is not sent to /api/auth/google/callback.
    expect(headers['Set-Cookie']).toMatch(/; Path=\/;/);
    expect(headers['Set-Cookie']).toContain('HttpOnly');
  });
});

describe('FRONTEND_URL holding several addresses', () => {
  it('uses the first one for links and redirects', () => {
    vi.stubEnv('FRONTEND_URL', 'https://a.example.com/, https://b.example.com');
    expect(primaryFrontendUrl()).toBe('https://a.example.com');
    expect(new GoogleOauthService().frontendUrl).toBe('https://a.example.com');
  });
});
