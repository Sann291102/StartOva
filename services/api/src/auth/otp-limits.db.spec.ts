import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import { OtpService } from './otp.service';

/**
 * How often a one-time code may be guessed, against a REAL Postgres. STUBBED: the mail.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/auth/otp-limits.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('otp-limits.db.spec refuses port 5433 (the shared dev database).');

describe.skipIf(!DATABASE_URL)('one-time codes (real Postgres)', () => {
  let prisma: PrismaService;
  let otp: OtpService;
  let to: string;
  const ask = async () => (await otp.request(to, 'password_reset')).devCode!;
  const guess = (code: string) => otp.verify(to, 'password_reset', code).then(() => true, () => false);
  const other = (code: string, n = 1) => String((Number(code) + n) % 1_000_000).padStart(6, '0');
  const older = () => prisma.otp.updateMany({ where: { destination: to }, data: { createdAt: new Date(Date.now() - 120_000) } });

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    otp = new OtpService(prisma, {} as never, {} as never, { sendTemplate: async () => ({ preview: 'not sent' }) } as never);
  }, 60_000);
  beforeEach(() => { to = `otp-${randomUUID()}@example.com`; });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.otp.deleteMany({ where: { destination: { startsWith: 'otp-', endsWith: '@example.com' } } });
    await prisma.$disconnect();
  });

  it('twenty wrong codes at the same moment use up the five tries, and the right one is too late', async () => {
    const code = await ask();
    expect(await Promise.all(Array.from({ length: 20 }, (_, i) => guess(other(code, i + 1))))).not.toContain(true);
    expect((await prisma.otp.findFirstOrThrow({ where: { destination: to } })).attempts).toBe(5);
    expect(await guess(code)).toBe(false);
  });

  it('the right code opens once, also when it is sent several times at once', async () => {
    const code = await ask();
    expect(await guess(other(code))).toBe(false);
    expect((await Promise.all([guess(code), guess(code), guess(code)])).filter(Boolean)).toHaveLength(1);
    expect(await guess(code)).toBe(false);
  });

  it('a code used up by guessing does not shorten the wait; one that was right does', async () => {
    const code = await ask();
    for (let i = 1; i <= 6; i++) await guess(other(code, i));
    await expect(ask()).rejects.toThrow('A code was just sent');
    await older();
    expect(await guess(await ask())).toBe(true);
    await expect(ask()).resolves.toMatch(/^\d{6}$/);
  });

  it('one address gets ten codes a day', async () => {
    const codeHash = createHash('sha256').update('x').digest('hex');
    const row = (hours: number) => ({ destination: to, purpose: 'password_reset' as const, codeHash, expiresAt: new Date(), consumedAt: new Date(), createdAt: new Date(Date.now() - hours * 3_600_000) });
    await prisma.otp.createMany({ data: [...Array.from({ length: 9 }, () => row(2)), row(25)] });
    await ask();
    await older();
    await expect(ask()).rejects.toThrow('Too many codes');
  });
});
