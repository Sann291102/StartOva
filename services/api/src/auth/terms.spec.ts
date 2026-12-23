import { TERMS_VERSION } from '@startova/types';
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

type Row = Record<string, unknown>;

/** Google and phone sign-in make an account without asking about the Terms. */
function harness(user: Row) {
  const audits: unknown[][] = [];
  const row: Row = { id: 'u1', email: 'u@example.com', createdAt: new Date(0), emailVerifiedAt: null, ...user };
  const prisma = {
    user: {
      findUnique: async () => row,
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if ('termsAcceptedAt' in where && row.termsAcceptedAt !== where.termsAcceptedAt) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  } as unknown as PrismaService;
  const service = Object.create(AuthService.prototype) as AuthService;
  Object.assign(service, { prisma, audit: async (...args: unknown[]) => void audits.push(args) });
  return { service, row, audits };
}

describe('accepting the Terms', () => {
  it('is asked of an account that never did, and recorded with version and date', async () => {
    const { service, row, audits } = harness({ termsAcceptedAt: null });
    expect(await service.me('u1')).toMatchObject({ termsAccepted: false });
    expect(await service.acceptTerms('u1')).toMatchObject({ termsAccepted: true });
    expect(row).toMatchObject({ termsVersion: TERMS_VERSION, termsAcceptedAt: expect.any(Date) });
    expect(audits).toEqual([['user.terms.accepted', 'u1', expect.anything(), { version: TERMS_VERSION }]]);
  });

  it('keeps the first date when it is sent twice', async () => {
    const first = new Date('2026-12-01T00:00:00Z');
    const { service, row, audits } = harness({ termsAcceptedAt: first });
    await service.acceptTerms('u1');
    expect(row.termsAcceptedAt).toBe(first);
    expect(audits).toEqual([]);
  });
});
