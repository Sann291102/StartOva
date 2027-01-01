import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthGuard } from '../auth/auth.guard';
import type { PrismaService } from '../prisma/prisma.service';
import { AgentConnectService, type Keys } from './agent-connect.service';
import { ACCESS_MS, AGENT_CLIENT, AGENT_SCOPE, CODE_MS, CONNECTION_MS, REFRESH_MS, REUSE_GRACE_MS } from './agent-grants';

/** Needs TEST_DATABASE_URL: single use, renewal and every way a connection ends are promises of the database. */
const url = process.env.TEST_DATABASE_URL, BASE = 'http://localhost:4101', BACK = 'http://localhost:53682/callback';

describe.skipIf(!url)('letting a person’s own AI in, on a real database', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: url ?? 'postgresql://none' } } }), svc = new AgentConnectService(prisma as unknown as PrismaService), people: string[] = [];
  beforeAll(() => prisma.$connect());
  afterAll(async () => { await prisma.auditEvent.deleteMany({ where: { userId: { in: people } } }); await prisma.user.deleteMany({ where: { id: { in: people } } }); await prisma.$disconnect(); });

  const person = async (isAdmin = true) => { const u = await prisma.user.create({ data: { email: `agent-${randomUUID()}@example.com`, isAdmin } }); people.push(u.id); return u.id; };
  const proof = () => { const word = randomBytes(32).toString('base64url'); return { word, challenge: createHash('sha256').update(word).digest('base64url') }; };
  const question = (challenge: string) => ({ client_id: AGENT_CLIENT.id, redirect_uri: BACK, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', resource: `${BASE}/mcp`, scope: AGENT_SCOPE, state: 's1' });
  const codeFor = async (userId: string, now = new Date()) => { const p = proof(); return { word: p.word, code: new URL((await svc.allow({ sub: userId }, question(p.challenge), BASE, now)).to).searchParams.get('code')! }; };
  const exchange = (c: { code: string; word: string }, change: Record<string, unknown> = {}, now = new Date()) => svc.token({ grant_type: 'authorization_code', client_id: AGENT_CLIENT.id, code: c.code, code_verifier: c.word, redirect_uri: BACK, resource: `${BASE}/mcp`, ...change }, BASE, now);
  const connect = async (userId: string) => (await exchange(await codeFor(userId))) as Keys;
  const renew = (refresh: string, now = new Date()) => svc.token({ grant_type: 'refresh_token', client_id: AGENT_CLIENT.id, refresh_token: refresh }, BASE, now);
  const who = (k: Keys, now = new Date()) => svc.whoIs(`Bearer ${k.access_token}`, now);
  const later = (ms: number) => new Date(Date.now() + ms);

  it('the whole way: allow, fetch the keys, be known, be listed', async () => {
    const id = await person(), keys = await connect(id);
    expect(keys).toMatchObject({ token_type: 'Bearer', scope: AGENT_SCOPE, expires_in: ACCESS_MS / 1000 });
    expect(await who(keys)).toMatchObject({ userId: id });
    const [one] = await svc.list(id);
    expect(one!.lastUsedAt).not.toBeNull();
    // Only fingerprints are kept.
    const kept = JSON.stringify(await prisma.agentToken.findMany({ where: { connection: { userId: id } } }));
    for (const secret of [keys.access_token, keys.refresh_token]) expect(kept).not.toContain(secret);
  });

  it('a customer is refused, and somebody who pressed Allow but never came back is not listed', async () => {
    await expect(svc.allow({ sub: await person(false) }, question(proof().challenge), BASE)).rejects.toThrow('not open to this account');
    const id = await person();
    await codeFor(id);
    expect(await svc.list(id)).toEqual([]);
  });

  it('a code works once. Twice means it was seen, and then everything it opened is closed', async () => {
    const id = await person(), c = await codeFor(id), keys = (await exchange(c)) as Keys;
    expect(await exchange(c)).toEqual({ error: 'invalid_grant' });
    expect(await who(keys)).toBeNull();
    expect(await svc.list(id)).toEqual([]);
  });

  it('two requests with one code at the same moment: never two sets of keys that work', async () => {
    const id = await person(), c = await codeFor(id);
    const made = (await Promise.all([exchange(c), exchange(c), exchange(c)])).filter((x): x is Keys => 'access_token' in x);
    expect(made.length).toBeLessThanOrEqual(1);
  });

  it.each([
    ['the wrong word', { code_verifier: randomBytes(32).toString('base64url') }], ['another address', { redirect_uri: 'http://localhost:1/callback' }], ['no word', { code_verifier: undefined }],
    ['another server', { resource: 'https://evil.example/mcp' }], ['another program', { client_id: 'other' }],
  ])('%s gets no keys', async (_what, change) => expect(await exchange(await codeFor(await person()), change)).toHaveProperty('error'));

  it('a code and a key end by themselves', async () => {
    const id = await person();
    expect(await exchange(await codeFor(id), {}, later(CODE_MS + 1_000))).toEqual({ error: 'invalid_grant' });
    const keys = await connect(id);
    expect(await who(keys, later(ACCESS_MS + 1_000))).toBeNull();
    expect(await renew(keys.refresh_token, later(REFRESH_MS + 1_000))).toEqual({ error: 'invalid_grant' });
  });

  it('renewal gives new keys. Two windows may renew at once; much later the old key closes the connection', async () => {
    const id = await person(), keys = await connect(id), next = (await renew(keys.refresh_token)) as Keys;
    expect(next.refresh_token).not.toBe(keys.refresh_token);
    expect(await renew(keys.refresh_token)).toHaveProperty('access_token');
    expect(await renew(keys.refresh_token, later(REUSE_GRACE_MS + 5_000))).toEqual({ error: 'invalid_grant' });
    expect(await who(next)).toBeNull();
  });

  it.each([
    ['the right is taken away', { isAdmin: false }], ['the account is suspended', { suspendedAt: new Date() }], ['the password is changed', { sessionVersion: { increment: 1 } }],
  ])('%s: the very next call is refused, and so is a renewal', async (_what, data) => {
    const id = await person(), keys = await connect(id);
    expect(await who(keys)).not.toBeNull();
    await prisma.user.update({ where: { id }, data });
    expect(await who(keys)).toBeNull();
    expect(await renew(keys.refresh_token)).toEqual({ error: 'invalid_grant' });
  });

  it('a sign-in from before a password change lets nobody in', async () => {
    const id = await person();
    await prisma.user.update({ where: { id }, data: { sessionVersion: { increment: 1 } } });
    await expect(svc.allow({ sub: id, sv: 0 }, question(proof().challenge), BASE)).rejects.toThrow('out of date');
  });

  it('however often it renews, a connection ends after ninety days', async () => {
    const id = await person(), keys = await connect(id);
    await prisma.agentConnection.updateMany({ where: { userId: id }, data: { createdAt: new Date(Date.now() - CONNECTION_MS - 1_000) } });
    expect(await who(keys)).toBeNull();
    expect(await renew(keys.refresh_token)).toEqual({ error: 'invalid_grant' });
  });

  it('disconnect is for one’s own connections only, and the program can sign out itself', async () => {
    const id = await person(), other = await person(), keys = await connect(id), [one] = await svc.list(id);
    await expect(svc.disconnect(other, one!.id)).rejects.toThrow('no such connection');
    expect(await who(keys)).not.toBeNull();
    await svc.disconnect(id, one!.id);
    expect(await who(keys)).toBeNull();
    const again = await connect(id);
    await svc.revoke(again.refresh_token);
    expect(await who(again)).toBeNull();
  });

  it('a key of a program is no StartOva sign-in, and a StartOva sign-in is no key', async () => {
    const id = await person(), keys = await connect(id), jwt = new JwtService({ secret: 'only-in-this-test' });
    const guard = new AuthGuard(jwt), request = (token: string) => ({ switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: `Bearer ${token}` } }) }) }) as never;
    expect(() => guard.canActivate(request(keys.access_token))).toThrow('Invalid token');
    expect(() => guard.canActivate(request(keys.refresh_token))).toThrow('Invalid token');
    expect(await svc.whoIs(`Bearer ${jwt.sign({ sub: id })}`)).toBeNull();
    expect(await svc.whoIs(`Bearer ${keys.refresh_token}`)).toBeNull();
    expect(await svc.whoIs(undefined)).toBeNull();
  });
});
