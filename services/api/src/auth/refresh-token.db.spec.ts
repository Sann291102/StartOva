import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

/**
 * Renewing a session against a REAL Postgres: one winner however many ask at
 * once, and a copied token ends every session. STUBBED: the mail queue and the
 * signing of access tokens.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/auth/refresh-token.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('refresh-token.db.spec refuses port 5433 (the shared dev database).');

describe.skipIf(!DATABASE_URL)('renewing a session (real Postgres)', () => {
  let prisma: PrismaService;
  let userId: string;
  let mails: string[];
  let service: AuthService;
  const hash = (t: string) => createHash('sha256').update(t).digest('hex');
  const signIn = async () => ((await (service as unknown as { issue(id: string, email: string): Promise<{ refreshToken: string }> }).issue(userId, 'x')).refreshToken);
  const open = () => prisma.refreshToken.count({ where: { userId, revokedAt: null } });
  const age = (token: string, ms: number) => prisma.refreshToken.update({ where: { tokenHash: hash(token) }, data: { rotatedAt: new Date(Date.now() - ms) } });

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
  }, 60_000);
  beforeEach(async () => {
    mails = [];
    userId = (await prisma.user.create({ data: { email: `refresh-${randomUUID()}@example.com` } })).id;
    service = Object.create(AuthService.prototype) as AuthService;
    Object.assign(service, { prisma, refreshDays: 30, jwt: { sign: () => 'access' }, email: { dispatch: (_t: string, _to: string, f: { EventTitle: string }) => mails.push(f.EventTitle) } });
  });
  afterAll(async () => {
    if (!prisma) return;
    const mine = { user: { email: { startsWith: 'refresh-', endsWith: '@example.com' } } };
    await prisma.refreshToken.deleteMany({ where: mine });
    await prisma.auditEvent.deleteMany({ where: mine });
    await prisma.user.deleteMany({ where: mine.user });
    await prisma.$disconnect();
  });

  it('ten requests at once: one gets a new token, and nobody else is signed out', async () => {
    const token = await signIn();
    await signIn(); // another device
    const answers = await Promise.allSettled(Array.from({ length: 10 }, () => service.refresh(token)));
    expect(answers.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    expect(await open()).toBe(2);
    expect(mails).toEqual([]);
  });

  it('a used token that comes back later ends every session and tells the person', async () => {
    const token = await signIn();
    const { refreshToken: next } = await service.refresh(token);
    await signIn();
    await age(token, 61_000);
    await expect(service.refresh(token)).rejects.toMatchObject({ status: 401 });
    expect(await open()).toBe(0);
    await expect(service.refresh(next)).rejects.toMatchObject({ status: 401 });
    expect(mails).toEqual(['You were signed out everywhere']);
  });

  it('a token ended by logging out is refused and ends nothing else', async () => {
    const token = await signIn();
    await signIn();
    await service.logout(userId, token);
    await prisma.refreshToken.update({ where: { tokenHash: hash(token) }, data: { revokedAt: new Date(Date.now() - 86_400_000) } });
    await expect(service.refresh(token)).rejects.toMatchObject({ status: 401 });
    expect(await open()).toBe(1);
  });
});
