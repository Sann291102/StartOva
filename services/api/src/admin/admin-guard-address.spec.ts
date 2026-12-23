import type { ExecutionContext } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { AdminGuard } from './admin.guard';

/** Addresses end up in access logs, so neither secret may travel in one. */
const SECRET = 'an-operator-secret-for-this-test-only-0001';
const guard = new AdminGuard(
  { verify: () => ({ sub: 'u1' }) } as unknown as JwtService,
  { user: { findUnique: async () => ({ id: 'u1', email: 'a@example.com', isAdmin: true }) } } as unknown as PrismaService,
);
const ask = (req: object) =>
  guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ headers: {}, query: {}, ...req }) }) } as unknown as ExecutionContext);

describe('AdminGuard on the stream routes', () => {
  beforeEach(() => vi.stubEnv('ADMIN_API_TOKEN', SECRET));
  afterEach(() => vi.unstubAllEnvs());

  it('refuses the operator secret and the session in the address', async () => {
    const headers = { 'x-admin-token': SECRET };
    await expect(ask({ url: '/admin/stream', query: { admin_token: SECRET, access_token: 'jwt' } })).rejects.toThrow('Invalid admin token');
    await expect(ask({ url: '/admin/stream', headers, query: { access_token: 'jwt' } })).rejects.toThrow('Missing bearer token');
  });

  it('accepts both as headers', async () => {
    expect(await ask({ url: '/admin/stream', headers: { 'x-admin-token': SECRET, authorization: 'Bearer jwt' } })).toBe(true);
  });
});
