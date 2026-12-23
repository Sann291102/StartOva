import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';

/**
 * Giving or taking admin rights, and the record of it, against a REAL Postgres.
 *
 * The console's operators are not Users, so their id cannot stand in
 * `AuditEvent.userId`. Written there, the database refused the record after the
 * rights had already changed: a change without a trace.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/admin/admin-rights.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('admin-rights.db.spec refuses port 5433 (the shared dev database).');

/** The service with only the database it uses here; its other dependencies are not touched. */
const withPrisma = (prisma: unknown): AdminService => Object.assign(Object.create(AdminService.prototype), { prisma });

describe.skipIf(!DATABASE_URL)('admin rights and their record (real Postgres)', () => {
  let prisma: PrismaService;
  let admin: AdminService;
  const email = `rights-${Date.now().toString(36)}@example.com`;
  let userId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    admin = withPrisma(prisma);
    userId = (await prisma.user.create({ data: { email } })).id;
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.auditEvent.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('records which operator changed whose rights', async () => {
    await admin.setAdmin(email, true, 'operator:op-1');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).isAdmin).toBe(true);
    const events = await prisma.auditEvent.findMany({ where: { userId, eventType: 'admin.granted' } });
    expect(events).toHaveLength(1);
    expect(events[0].metadata).toMatchObject({ actorId: 'operator:op-1', targetEmail: email });
  });

  it('changes nothing when the record cannot be written', async () => {
    const broken = withPrisma({
        $transaction: (act: (tx: unknown) => Promise<unknown>) =>
          prisma.$transaction((tx) => act({ user: tx.user, auditEvent: { create: async () => { throw new Error('audit unavailable'); } } })),
    });
    await expect(broken.setAdmin(email, false, 'operator:op-1')).rejects.toThrow('audit unavailable');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).isAdmin).toBe(true);
  });
});
