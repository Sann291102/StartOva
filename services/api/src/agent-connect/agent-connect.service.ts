import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ACCESS_MS, AGENT_CLIENT, AGENT_SCOPE, CODE_MS, CONNECTION_MS, REFRESH_MS, REUSE_GRACE_MS, answerTo, fingerprint, newSecret, provesChallenge, readAsk, sameResource } from './agent-grants';

export interface Keys { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }
/** The words of the protocol. A program reads them, so they say nothing about why. */
export type Refusal = { error: 'invalid_request' | 'invalid_grant' | 'invalid_client' | 'invalid_target' | 'unsupported_grant_type' };
export interface ConnectedAgent { id: string; name: string; connectedAt: string; lastUsedAt: string | null }

/** "Last active" is written at most this often. */
const SEEN_MS = 30_000;

/**
 * Lets a person's own AI program in, and out again.
 *
 * Its keys are random words, kept as fingerprints, and are no StartOva sign-in: the
 * ordinary guard reads signed tokens and this one never does, so neither opens the
 * other's doors. Admins only. That, a suspension and a changed password are looked up
 * on every call, so each of them ends a connection without anyone pressing anything.
 */
@Injectable()
export class AgentConnectService {
  constructor(private readonly prisma: PrismaService) {}

  async mayConnect(userId: string): Promise<boolean> {
    return Boolean((await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } }))?.isAdmin);
  }

  /** The address of the account, so a person sees which of theirs it is. Null when it may not connect. */
  async accountFor(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true, email: true } });
    return user?.isAdmin ? user.email : null;
  }

  /** The person pressed Allow. Makes the connection and the one-time code for it. */
  async allow(person: { sub: string; sv?: number }, query: Record<string, unknown>, base: string, now = new Date()): Promise<{ to: string }> {
    const read = readAsk(query, base);
    if (!read.ok) throw new ForbiddenException(read.problem);
    const userId = person.sub, user = await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true, sessionVersion: true } });
    if (!user?.isAdmin) throw new ForbiddenException('Connecting your own AI is not open to this account yet.');
    // A sign-in from before a password change makes no connection that would outlive it.
    if ((person.sv ?? 0) !== user.sessionVersion) throw new ForbiddenException('Your sign-in is out of date. Log in again.');
    const code = newSecret();
    await this.prisma.$transaction(async (tx) => {
      const made = await tx.agentConnection.create({ data: { userId, clientId: AGENT_CLIENT.id, sessionVersion: user.sessionVersion, tokens: { create: { hash: fingerprint(code), kind: 'code', challenge: read.ask.challenge, redirectUri: read.ask.redirectUri, expiresAt: new Date(now.getTime() + CODE_MS) } } } });
      await tx.auditEvent.create({ data: { userId, eventType: 'agent-connect.allowed', metadata: { connectionId: made.id } } });
    });
    return { to: answerTo(read.ask, base, { code }) };
  }

  /** `POST /agents/token`: a code for keys, or a renewal for new keys. */
  async token(body: Record<string, unknown>, base: string, now = new Date()): Promise<Keys | Refusal> {
    if (body.client_id !== undefined && body.client_id !== AGENT_CLIENT.id) return { error: 'invalid_client' };
    if (body.resource !== undefined && !sameResource(body.resource, base)) return { error: 'invalid_target' };
    if (body.grant_type === 'authorization_code') return this.fromCode(body, now);
    if (body.grant_type === 'refresh_token') return this.renew(body.refresh_token, now);
    return { error: typeof body.grant_type === 'string' ? 'unsupported_grant_type' : 'invalid_request' };
  }

  private async fromCode(body: Record<string, unknown>, now: Date): Promise<Keys | Refusal> {
    const row = await this.read(body.code, 'code');
    if (!row) return { error: 'invalid_grant' };
    // Taken by exactly one request, before anything else is looked at: a wrong guess uses it up too.
    const first = (await this.prisma.agentToken.updateMany({ where: { hash: row.hash, usedAt: null }, data: { usedAt: now } })).count === 1;
    // A code that comes twice was seen by somebody else, so what it opened is closed.
    if (!first) { await this.end(row.connectionId, now); return { error: 'invalid_grant' }; }
    if (row.expiresAt <= now || body.redirect_uri !== row.redirectUri || !provesChallenge(body.code_verifier, row.challenge ?? '') || !(await this.stillGood(row.connection, now))) return { error: 'invalid_grant' };
    await this.prisma.agentConnection.update({ where: { id: row.connectionId }, data: { connectedAt: now } });
    return this.newKeys(row.connectionId, now);
  }

  private async renew(secret: unknown, now: Date): Promise<Keys | Refusal> {
    const row = await this.read(secret, 'refresh');
    if (!row || row.expiresAt <= now || !(await this.stillGood(row.connection, now))) return { error: 'invalid_grant' };
    if (row.usedAt && now.getTime() - row.usedAt.getTime() > REUSE_GRACE_MS) { await this.end(row.connectionId, now); return { error: 'invalid_grant' }; }
    await this.prisma.agentToken.updateMany({ where: { hash: row.hash, usedAt: null }, data: { usedAt: now } });
    await this.prisma.agentToken.deleteMany({ where: { connectionId: row.connectionId, expiresAt: { lte: now } } });
    return this.newKeys(row.connectionId, now);
  }

  /** Who is asking, or null. Every call of a program passes here. */
  async whoIs(header: string | undefined, now = new Date()): Promise<{ userId: string; connectionId: string } | null> {
    const row = header?.startsWith('Bearer ') ? await this.read(header.slice(7), 'access') : null;
    if (!row || row.expiresAt <= now || !(await this.stillGood(row.connection, now))) return null;
    const { id, userId, lastUsedAt } = row.connection;
    if (!lastUsedAt || now.getTime() - lastUsedAt.getTime() > SEEN_MS) await this.prisma.agentConnection.update({ where: { id }, data: { lastUsedAt: now } });
    return { userId, connectionId: id };
  }

  async list(userId: string): Promise<ConnectedAgent[]> {
    const rows = await this.prisma.agentConnection.findMany({ where: { userId, revokedAt: null, connectedAt: { not: null }, tokens: { some: { kind: 'refresh', expiresAt: { gt: new Date() } } } }, orderBy: { connectedAt: 'desc' }, take: 20 });
    return rows.map((r) => ({ id: r.id, name: AGENT_CLIENT.name, connectedAt: r.connectedAt!.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null }));
  }

  /** Always allowed, also for somebody who may no longer connect: it only ever closes. */
  async disconnect(userId: string, id: string): Promise<void> {
    if (!(await this.prisma.agentConnection.findFirst({ where: { id, userId }, select: { id: true } }))) throw new NotFoundException('There is no such connection.');
    await this.end(id, new Date());
  }

  /** The program itself signs out. Says nothing about whether the key was known. */
  async revoke(secret: unknown): Promise<void> {
    const row = (await this.read(secret, 'refresh')) ?? (await this.read(secret, 'access'));
    if (row) await this.end(row.connectionId, new Date());
  }

  private async newKeys(connectionId: string, now: Date): Promise<Keys> {
    const access = newSecret(), refresh = newSecret(), until = (ms: number) => new Date(now.getTime() + ms);
    await this.prisma.agentToken.createMany({ data: [{ hash: fingerprint(access), connectionId, kind: 'access', expiresAt: until(ACCESS_MS) }, { hash: fingerprint(refresh), connectionId, kind: 'refresh', expiresAt: until(REFRESH_MS) }] });
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: AGENT_SCOPE };
  }

  private async read(secret: unknown, kind: 'code' | 'access' | 'refresh') {
    if (typeof secret !== 'string' || secret.length !== 43) return null;
    return this.prisma.agentToken.findFirst({ where: { hash: fingerprint(secret), kind }, include: { connection: true } });
  }

  /** Read each time and not remembered, so a right that is taken away is gone with the next call. */
  private async stillGood(c: { userId: string; revokedAt: Date | null; sessionVersion: number; createdAt: Date }, now: Date): Promise<boolean> {
    if (c.revokedAt || now.getTime() - c.createdAt.getTime() > CONNECTION_MS) return false;
    const user = await this.prisma.user.findUnique({ where: { id: c.userId }, select: { isAdmin: true, suspendedAt: true, sessionVersion: true } });
    return !!user?.isAdmin && !user.suspendedAt && user.sessionVersion === c.sessionVersion;
  }

  private async end(id: string, now: Date): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.agentConnection.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.agentToken.deleteMany({ where: { connectionId: id } }),
    ]);
  }
}
