import { ServiceUnavailableException } from '@nestjs/common';
import { OtpPurpose } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailService } from '../mail/email.service';
import { missingMailProvider } from '../mail/mail-config';
import type { MailService } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { EmailVerificationService } from './email-verification.service';
import { OtpService } from './otp.service';

/**
 * A production server never hands a sign-in code or a verification link to the
 * caller, whatever the state of its mail and SMS settings. Without this, a
 * server deployed with those settings blank answers `POST /auth/password/forgot`
 * with the reset code for any registered address.
 */

const created: unknown[] = [];

function prisma(): PrismaService {
  return {
    otp: {
      count: async () => 0,
      findFirst: async () => null,
      updateMany: async () => ({ count: 0 }),
      create: async (args: unknown) => {
        created.push(args);
        return {};
      },
    },
    emailDeliveryLog: { create: async () => ({ id: 'log-1' }) },
  } as unknown as PrismaService;
}

/** Console mode: nothing configured, so the sender returns its preview. */
const consoleMail = {
  send: async () => ({ delivered: false, preview: 'Your StartOva code is 123456.' }),
  provider: 'console',
} as unknown as MailService;

function otpService() {
  const db = prisma();
  return new OtpService(db, consoleMail, new SmsService(), new EmailService(db, consoleMail));
}

describe('in production, with no mail or SMS provider', () => {
  beforeEach(() => {
    created.length = 0;
    vi.stubEnv('NODE_ENV', 'production');
    for (const key of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) vi.stubEnv(key, '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([OtpPurpose.login, OtpPurpose.password_reset, OtpPurpose.email_verify])(
    'does not return the %s code',
    async (purpose) => {
      expect(await otpService().request('u@example.com', purpose)).toEqual({});
    },
  );

  it('refuses a phone code with 503 and mints nothing', async () => {
    await expect(otpService().request('+919876543210', OtpPurpose.phone_verify)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(created).toHaveLength(0);
  });

  it('does not return the verification link', async () => {
    const db = prisma();
    const svc = new EmailVerificationService(db, new EmailService(db, consoleMail));
    expect(await svc.issue({ id: 'u1', email: 'u@example.com' })).toEqual({});
  });
});

describe('outside production', () => {
  it('still returns the code, so sign-in can be tested without a provider', async () => {
    const res = await otpService().request('u@example.com', OtpPurpose.password_reset);
    expect(res.devCode).toMatch(/^\d{6}$/);
  });
});

describe('missingMailProvider', () => {
  it('names the settings when there is no provider, also when console mode was asked for', () => {
    expect(missingMailProvider({})).toMatch(/EMAIL_HOST/);
    expect(missingMailProvider({ EMAIL_PROVIDER: 'console' })).toMatch(/EMAIL_HOST/);
  });

  it('is content with a configured provider', () => {
    expect(missingMailProvider({ EMAIL_HOST: 'smtp.example.com', EMAIL_USERNAME: 'u', EMAIL_PASSWORD: 'p' })).toBeNull();
  });
});
