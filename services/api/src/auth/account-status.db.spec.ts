/**
 * Suspending an account, ending tokens, and adding or removing ways to sign in,
 * against a REAL Postgres.
 *
 *     TEST_DATABASE_URL=postgresql://…:5445/… npx vitest run src/auth/account-status.db.spec.ts
 *
 * Skips without TEST_DATABASE_URL and refuses port 5433 (the owner's database).
 */
import type { ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminService } from '../admin/admin.service';
import { AccountStateService, STATE_MS } from '../common/account-state.service';
import type { EmailService } from '../mail/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthGuard } from './auth.guard';
import { asSession, AuthService } from './auth.service';
import type { OtpService } from './otp.service';
import { SignInLinksService } from './sign-in-links.service';

const URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(URL)) throw new Error('account-status.db.spec refuses to run against port 5433.');
const PASSWORD = 'Test-only-1';

describe.skipIf(!URL)('account status and sign-in links (real Postgres)', () => {
  let prisma: PrismaService;
  let accounts: AccountStateService;
  let auth: AuthService;
  let admin: AdminService;
  let links: SignInLinksService;
  let hash: string;
  const jwt = new JwtService({ secret: 'test-only-secret-of-this-file' });
  const email = { dispatch: vi.fn() } as unknown as EmailService;
  const otp = { verify: vi.fn(async (_to: string, _why: string, code: string) => { if (code !== '123456') throw new Error('wrong code'); }) } as unknown as OtpService;
  const users: string[] = [];

  const person = async (over: object = {}) => {
    const user = await prisma.user.create({ data: { email: `status-${randomUUID()}@example.com`, passwordHash: hash, emailVerifiedAt: new Date(), ...over } });
    users.push(user.id);
    return user;
  };
  /** The guard as a route uses it. A second server has its own memory. */
  const enters = async (token: string, state = accounts) => {
    const context = { switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: `Bearer ${token}` } }) }) } as unknown as ExecutionContext;
    try { return await new AuthGuard(jwt, state).canActivate(context); } catch { return false; }
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    process.env.JWT_SECRET ??= 'test-only-secret-of-this-file';
    prisma = new PrismaService();
    await prisma.$connect();
    hash = await bcrypt.hash(PASSWORD, 4);
  }, 60_000);
  beforeEach(() => {
    accounts = new AccountStateService(prisma);
    auth = new AuthService(prisma, jwt, otp, email, {} as never, {} as never, { provisionInBackground: vi.fn() } as never, accounts);
    admin = new AdminService(prisma, accounts);
    links = new SignInLinksService(prisma, otp, email);
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
    await prisma.refreshToken.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('a suspended person is out at once here, within half a minute elsewhere, and cannot come back until restored', async () => {
    const user = await person();
    const elsewhere = new AccountStateService(prisma);
    const { accessToken, refreshToken } = asSession(await auth.login(user.email, PASSWORD));
    expect([await enters(accessToken), await enters(accessToken, elsewhere)]).toEqual([true, true]);

    await admin.setSuspended(user.email, 'TEST DATA reason', 'operator');
    expect(await enters(accessToken)).toBe(false);
    const claims = jwt.verify(accessToken);
    expect(await elsewhere.accepts(claims, Date.now() + STATE_MS + 1)).toBe(false);
    await expect(auth.refresh(refreshToken)).rejects.toMatchObject({ status: 401 });
    await expect(auth.login(user.email, PASSWORD)).rejects.toMatchObject({ status: 403, response: { code: 'ACCOUNT_SUSPENDED' } });
    // A wrong password says nothing about the suspension.
    await expect(auth.login(user.email, 'Wrong-1234')).rejects.toMatchObject({ status: 401 });

    await admin.setSuspended(user.email, null, 'operator');
    expect(await enters(accessToken)).toBe(false);
    expect(await enters(asSession(await auth.login(user.email, PASSWORD)).accessToken)).toBe(true);
    expect((await prisma.auditEvent.findMany({ where: { userId: user.id, eventType: { startsWith: 'account.' } }, orderBy: { createdAt: 'asc' } })).map((e) => e.eventType)).toEqual(['account.suspended', 'account.restored']);
  });

  it('an admin cannot be suspended, and an unknown address is named as such', async () => {
    const boss = await person({ isAdmin: true });
    await expect(admin.setSuspended(boss.email, 'TEST DATA', 'operator')).rejects.toMatchObject({ status: 400 });
    await expect(admin.setSuspended('nobody@example.com', 'TEST DATA', 'operator')).rejects.toMatchObject({ status: 404 });
  });

  it('a changed password ends every other device at once and keeps this one', async () => {
    const user = await person();
    const [here, there] = [asSession(await auth.login(user.email, PASSWORD)), asSession(await auth.login(user.email, PASSWORD))];
    await auth.changePassword(user.id, PASSWORD, 'New-only-2', {}, here.sessionId);
    expect(await enters(there.accessToken)).toBe(false);
    await expect(auth.refresh(there.refreshToken)).rejects.toMatchObject({ status: 401 });
    // This one renews by itself and goes on.
    expect(await enters((await auth.refresh(here.refreshToken)).accessToken)).toBe(true);
  });

  it('a token from before session versions still works until something ends it', async () => {
    const user = await person();
    const old = jwt.sign({ sub: user.id, email: user.email });
    expect(await enters(old)).toBe(true);
    await auth.revokeOtherSessions(user.id);
    expect(await enters(old)).toBe(false);
    expect(await enters(jwt.sign({ sub: randomUUID() }))).toBe(false);
  });

  it('adds a number only with its code, and never one of somebody else', async () => {
    const [me, other] = [await person(), await person({ phone: `+9190000${Math.floor(10_000 + Math.random() * 89_999)}` })];
    await expect(links.addPhone(me.id, other.phone!, '000000')).rejects.toThrow('wrong code');
    await expect(links.addPhone(me.id, other.phone!, '123456')).rejects.toMatchObject({ status: 409 });
    const mine = `+9180000${Math.floor(10_000 + Math.random() * 89_999)}`;
    await links.addPhone(me.id, mine, '123456');
    const shown = (await links.list(me.id)).phone!;
    expect(shown).not.toContain(mine.slice(3, 10));
    expect(shown.endsWith(mine.slice(-3))).toBe(true);
  });

  it('adds Google only for the person who asked, in the same answer of Google', async () => {
    const [me, other] = [await person(), await person()];
    const ticket = links.googleTicket(me, 'state-1');
    expect(await links.readGoogleTicket(ticket, 'state-1')).toBe(me.id);
    expect(await links.readGoogleTicket(null, 'state-1')).toBeNull();
    for (const bad of [me.id, `${other.id}.${ticket.split('.').slice(1).join('.')}`]) await expect(links.readGoogleTicket(bad, 'state-1')).rejects.toMatchObject({ status: 401 });
    await expect(links.readGoogleTicket(ticket, 'state-2')).rejects.toMatchObject({ status: 401 });
    // Not after ten minutes, and not after the sessions of the person were ended.
    await expect(links.readGoogleTicket(ticket, 'state-1', Date.now() + 11 * 60_000)).rejects.toMatchObject({ status: 401 });
    await auth.revokeOtherSessions(me.id);
    await expect(links.readGoogleTicket(ticket, 'state-1')).rejects.toMatchObject({ status: 401 });

    const google = { googleId: `g-${randomUUID()}`, email: 'another@example.com', emailVerified: true };
    const both = await Promise.allSettled([links.addGoogle(me.id, google), links.addGoogle(other.id, google)]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    // The address of the account stays what it was.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: me.id } })).email).toBe(me.email);
  });

  it('a stranger who registered an address first keeps nothing when its owner arrives', async () => {
    const phone = () => `+9160000${Math.floor(10_000 + Math.random() * 89_999)}`;
    const early = await person({ emailVerifiedAt: null });
    await expect(links.proveToAdd(early.id, PASSWORD)).rejects.toMatchObject({ status: 403 });
    await expect(links.addPhone(early.id, phone(), '123456')).rejects.toMatchObject({ status: 403 });

    // Even if a number got there in another way.
    await prisma.user.update({ where: { id: early.id }, data: { phone: phone(), phoneVerifiedAt: new Date() } });
    const theirs = asSession(await auth.login(early.email, PASSWORD)).accessToken;
    expect(await enters(theirs)).toBe(true);
    const owner = asSession(await auth.loginWithGoogle({ googleId: `g-${randomUUID()}`, email: early.email, emailVerified: true }));
    expect(await enters(theirs)).toBe(false);
    expect(await enters(owner.accessToken)).toBe(true);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: early.id } })).toMatchObject({ phone: null, passwordHash: null });

    // A Google account the person linked is not replaced by another one at the same address.
    await expect(auth.loginWithGoogle({ googleId: `g-${randomUUID()}`, email: early.email, emailVerified: true })).rejects.toMatchObject({ status: 409 });
  });

  it('a server that remembers the old state takes a newer token at once', async () => {
    const user = await person();
    expect(await enters(asSession(await auth.login(user.email, PASSWORD)).accessToken)).toBe(true);
    // Another server changes the account; this one is not told.
    const { sessionVersion } = await prisma.user.update({ where: { id: user.id }, data: { sessionVersion: { increment: 1 } } });
    expect(await enters(jwt.sign({ sub: user.id, email: user.email, sv: sessionVersion }))).toBe(true);
    expect(await enters(jwt.sign({ sub: user.id, email: user.email, sv: sessionVersion - 1 }))).toBe(false);
  });

  it('asks for the password where there is one', async () => {
    const user = await person();
    await expect(links.prove(user.id)).rejects.toMatchObject({ status: 403 });
    await expect(links.prove(user.id, 'Wrong-1234')).rejects.toMatchObject({ status: 403 });
    await expect(links.prove(user.id, PASSWORD)).resolves.toMatchObject({ id: user.id });
    await expect(links.prove((await person({ passwordHash: null, googleId: `g-${randomUUID()}` })).id)).resolves.toBeTruthy();
  });

  it('never removes the last way in, also when two are removed at once', async () => {
    const phone = () => `+9170000${Math.floor(10_000 + Math.random() * 89_999)}`;
    const user = await person({ passwordHash: null, googleId: `g-${randomUUID()}`, phone: phone() });
    const both = await Promise.allSettled([links.remove(user.id, 'google'), links.remove(user.id, 'phone')]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    // The number an account was made with stays, also when there is Google.
    const made = await person({ email: `${randomUUID()}@phone.startova.local`, phone: phone(), googleId: `g-${randomUUID()}` });
    await expect(links.remove(made.id, 'phone')).rejects.toMatchObject({ status: 400 });
    // A password on a made-up address of a phone account is no way in.
    const only = await person({ email: `${randomUUID()}@phone.startova.local`, phone: phone() });
    await expect(links.remove(only.id, 'phone')).rejects.toMatchObject({ status: 400 });
    const withPassword = await person({ phone: phone() });
    await links.remove(withPassword.id, 'phone');
    expect(await links.list(withPassword.id)).toEqual({ password: true, google: false, phone: null });
  });
});
