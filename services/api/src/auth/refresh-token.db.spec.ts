import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

/**
 * Renewing a session against a REAL Postgres: one open session however many ask at
 * once, a lost answer signs nobody out, and a copied token ends every session. STUBBED: the mail queue and the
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

  it('ten requests at once: one session stays open, and nobody else is signed out', async () => {
    const token = await signIn();
    await signIn(); // another device
    const answers = await Promise.allSettled(Array.from({ length: 10 }, () => service.refresh(token)));
    expect(answers.some((a) => a.status === 'fulfilled')).toBe(true);
    expect(await open()).toBe(2);
    expect(mails).toEqual([]);
  });

  it('a used token that comes back later ends every session and tells the person', async () => {
    const token = await signIn();
    const { refreshToken: second } = await service.refresh(token);
    const { refreshToken: third } = await service.refresh(second);
    await signIn();
    await age(token, 61_000);
    await expect(service.refresh(token)).rejects.toMatchObject({ status: 401 });
    expect(await open()).toBe(0);
    await expect(service.refresh(third)).rejects.toMatchObject({ status: 401 });
    expect(mails).toEqual(['You were signed out everywhere']);
  });

  it('a lost answer signs nobody out, even a day later and twice in a row', async () => {
    const token = await signIn();
    await signIn(); // another device
    const lost = await service.refresh(token);
    await age(token, 86_400_000);
    await service.refresh(token); // lost as well
    await age(token, 86_400_000);
    const { refreshToken: kept } = await service.refresh(token);
    expect(await open()).toBe(2);
    expect(mails).toEqual([]);
    // Whoever holds the lost one is found out once the kept one was used.
    await service.refresh(kept);
    await age(lost.refreshToken, 61_000);
    await expect(service.refresh(lost.refreshToken)).rejects.toMatchObject({ status: 401 });
    expect(await open()).toBe(0);
  });

  it('two who take turns with one session are found out', async () => {
    const first = await signIn();
    const { refreshToken: mine } = await service.refresh(first);
    await service.refresh(first); // the copy, while mine was not used yet
    await age(mine, 61_000);
    await expect(service.refresh(mine)).rejects.toMatchObject({ status: 401 });
    expect(await open()).toBe(0);
    expect(mails).toHaveLength(1);
  });

  it('an old copy cannot end the sessions opened after a password reset', async () => {
    const token = await signIn();
    await service.refresh((await service.refresh(token)).refreshToken);
    await service.logout(userId); // what a reset does: ends all of them
    await signIn();
    await age(token, 61_000);
    await expect(service.refresh(token)).rejects.toMatchObject({ status: 401 });
    expect(await open()).toBe(1);
    expect(mails).toEqual([]);
  });

  it('a session ended by logging out is not opened again by the token before it', async () => {
    const token = await signIn();
    const { refreshToken: next } = await service.refresh(token);
    await service.logout(userId, next);
    await age(token, 61_000);
    await expect(service.refresh(token)).rejects.toMatchObject({ status: 401 });
    expect(await open()).toBe(0);
    expect(mails).toEqual([]);
  });

  it('no renewal survives the moment every session is ended', async () => {
    for (let round = 0; round < 15; round += 1) {
      const token = await signIn();
      await Promise.allSettled([service.refresh(token), service.logout(userId), service.refresh(token)]);
      expect(await open()).toBe(0);
    }
  });

  it('a session number stays the same through renewals, and names one sign-in', async () => {
    const again = (t: string) => service.refresh(t);
    const first = await service['issue'](userId, 'x');
    const second = await again((await again(first.refreshToken)).refreshToken);
    expect(second.sessionId).toBe(first.sessionId);
    const other = await service['issue'](userId, 'x');
    await again((await service['issue'](userId, 'x')).refreshToken);
    const { sessions } = await service.listSessions(userId, undefined, first.sessionId);
    expect(sessions.map((s) => s.current).sort()).toEqual([false, false, true]);
    // One of the others was never renewed: it has no `sessionId` in its row.
    expect(await service.revokeOtherSessions(userId, undefined, {}, first.sessionId)).toEqual({ revoked: 2 });
    await expect(again(other.refreshToken)).rejects.toMatchObject({ status: 401 });
    await service.logout('somebody-else', undefined, {}, first.sessionId);
    expect(await open()).toBe(1);
    await service.logout(userId, undefined, {}, first.sessionId);
    expect(await open()).toBe(0);
  });

  it('a browser drops the sign-ins that are over first, then the oldest, which ends', async () => {
    const held = [];
    for (let n = 0; n < 6; n += 1) {
      const s = await service['issue'](userId, 'x');
      await prisma.refreshToken.update({ where: { id: s.sessionId }, data: { createdAt: new Date(Date.now() - 60_000 + n * 1000) } });
      held.push({ id: s.sessionId, token: s.refreshToken });
    }
    await service.logout(userId, held[3]!.token);
    // The cookie of this one is a moment old: another tab renews it right now.
    await service.refresh(held[5]!.token);
    expect(await service.surplusSessions(held.slice(0, 4), 4)).toEqual([]);
    expect((await service.surplusSessions(held, 4)).sort()).toEqual([held[0]!.id, held[3]!.id].sort());
    expect(await open()).toBe(4);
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
