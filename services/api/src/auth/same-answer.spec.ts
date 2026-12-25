import * as bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { EmailVerificationService } from './email-verification.service';
import { OtpService } from './otp.service';

/** Nobody can learn from an answer, or from how long it takes, whether an address has an account. */
vi.mock('bcryptjs', async (load) => {
  const loaded = await load<typeof import('bcryptjs') & { default?: typeof import('bcryptjs') }>();
  const real = loaded.default ?? loaded;
  return { ...real, default: real, compare: vi.fn(real.compare) };
});
afterEach(() => { vi.unstubAllEnvs(); vi.mocked(bcrypt.compare).mockClear(); });

const quietLog = { warn: () => undefined };
function signInService(user: object | null) {
  const service = Object.create(AuthService.prototype) as AuthService;
  Object.assign(service, { log: quietLog, audit: async () => undefined, recordFailedLogin: async () => undefined, prisma: { user: { findUnique: async () => user } } });
  return service;
}

describe('a refused sign-in', () => {
  const hash = bcrypt.hashSync('right-password-1', 12);
  it.each([
    ['unknown address', null],
    ['Google-only account', { id: 'u', passwordHash: null }],
    ['locked account, right password', { id: 'u', passwordHash: hash, lockedUntil: new Date(Date.now() + 60_000) }],
    ['wrong password', { id: 'u', passwordHash: bcrypt.hashSync('another-1', 12), lockedUntil: null }],
  ])('%s: the same words after the same work', async (_, user) => {
    await expect(signInService(user).login('a@example.com', 'right-password-1')).rejects.toMatchObject({ status: 401, message: 'Invalid credentials' });
    expect(bcrypt.compare).toHaveBeenCalledOnce();
    expect(vi.mocked(bcrypt.compare).mock.calls[0]![1]).toMatch(/^\$2[aby]\$12\$/);
  });
});

describe('asking for a reset code in production', () => {
  const ask = (user: object | null, request: () => Promise<object>) => {
    vi.stubEnv('NODE_ENV', 'production');
    const service = Object.create(AuthService.prototype) as AuthService;
    Object.assign(service, { log: quietLog, audit: async () => undefined, prisma: { user: { findUnique: async () => user } }, otp: { request } });
    return service.requestPasswordReset('a@example.com');
  };
  it('does not wait for the mail and does not report a second request within a minute', async () => {
    const unknown = await ask(null, async () => ({}));
    expect(await ask({ id: 'u' }, () => new Promise(() => undefined))).toEqual(unknown);
    expect(await ask({ id: 'u' }, async () => { throw new Error('A code was just sent.'); })).toEqual(unknown);
  });
});

describe('trying codes for an address', () => {
  const answer = async (row: object | null) => {
    const service = Object.create(OtpService.prototype) as OtpService;
    Object.assign(service, { prisma: { otp: { findFirst: async () => row, updateMany: async () => ({ count: ((row as { attempts?: number } | null)?.attempts ?? 0) < 5 ? 1 : 0 }) } } });
    return service.verify('a@example.com', 'password_reset', '123456').catch((e: Error) => e.message);
  };
  it('says the same with no code, a wrong code and a code used up by wrong tries', async () => {
    const live = { id: 'o', codeHash: 'x', expiresAt: new Date(Date.now() + 60_000) };
    const unknown = await answer(null);
    expect(await answer({ ...live, attempts: 0 })).toBe(unknown);
    expect(await answer({ ...live, attempts: 99 })).toBe(unknown);
  });
});

describe('asking for a new verification link in production', () => {
  const ask = (user: object | null, recent: object | null, sendTemplate: () => Promise<object>) => {
    vi.stubEnv('NODE_ENV', 'production');
    const otp = { findFirst: async () => recent, updateMany: async () => undefined, create: async () => undefined };
    return new EmailVerificationService({ user: { findUnique: async () => user }, otp } as never, { sendTemplate } as never).resend('a@example.com');
  };
  it('answers the same for an unknown address, a second request and a slow mail', async () => {
    const pending = { id: 'u', email: 'a@example.com', firstName: null, emailVerifiedAt: null };
    const unknown = await ask(null, null, async () => ({}));
    expect(await ask(pending, { id: 'o' }, async () => ({}))).toEqual(unknown);
    expect(await ask(pending, null, () => new Promise(() => undefined))).toEqual(unknown);
  });
});
