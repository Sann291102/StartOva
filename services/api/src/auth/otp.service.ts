import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomInt, scrypt, timingSafeEqual } from 'crypto';
import { OtpPurpose } from '@prisma/client';
import { mayDiscloseDevSecrets } from '../common/dev-disclosure';
import { primaryFrontendUrl } from '../common/frontend-url';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { SmsService } from '../sms/sms.service';
import { otpCode as buildOtpEmail } from '../mail/templates';
import { EmailService } from '../mail/email.service';

/**
 * One-time codes, over email or SMS.
 *
 * Design constraints, each of which shapes the code below:
 *
 *  · ACCOUNT ENUMERATION. `request()` reports the same thing whether or not
 *    the destination has an account. Callers must not branch on existence either.
 *  · BRUTE FORCE. A 6-digit code is 10^6, which is thin. Three defences:
 *    a 10-minute expiry, a hard cap of MAX_ATTEMPTS verifications per code,
 *    and invalidation of prior live codes whenever a new one is issued (so
 *    requesting repeatedly cannot widen the set of currently-valid codes).
 *  · TIMING / REPLAY. Codes are stored as a slow, salted hash and compared in constant time,
 *    and a consumed row is marked rather than deleted so a replay is
 *    distinguishable from an expiry.
 *
 * The channel is derived from the purpose rather than passed in, so a caller
 * cannot accidentally route a password-reset code to an attacker-supplied
 * phone number. `phone_verify` goes to SMS; everything else goes to mail.
 *
 * `randomInt` is used rather than `Math.random` — this is a credential.
 */

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
/** Throttle: refuse to mint a second code within this window. */
const RESEND_COOLDOWN_MS = 60 * 1000;
/**
 * Codes for one address or number in 24 hours. Limits per caller do not stop somebody with many addresses of their own;
 * this one does: at most 10 x 5 guesses a day in a million, and no flood of paid messages to one phone.
 */
const MAX_CODES_PER_DAY = 10;

const SUBJECTS: Record<OtpPurpose, string> = {
  login: 'Your StartOva sign-in code',
  password_reset: 'Your StartOva password reset code',
  email_verify: 'Verify your StartOva email',
  phone_verify: 'Your StartOva sign-in code',
};

/** SMS-delivered purposes. Everything not listed here goes over mail. */
const SMS_PURPOSES: ReadonlySet<OtpPurpose> = new Set<OtpPurpose>([OtpPurpose.phone_verify]);

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly sms: SmsService,
    private readonly templates: EmailService,
  ) {}

  /**
   * Mint a code and deliver it over the channel the purpose implies.
   *
   * Returns `devCode` ONLY when that channel is unconfigured, so local flows
   * are testable end to end. With a provider configured the code never leaves
   * the message.
   *
   * ── WHY THE DISCLOSURE TEST IS `preview`, NOT `!delivered` ───────────────
   *
   * That property was previously claimed here and not enforced. Both senders
   * return `delivered: false` for TWO different situations — no provider
   * configured, and a configured provider that refused the message — and this
   * method used to disclose the code for both. The second is a production
   * server: a SendGrid 429 at the free-tier cap, a Twilio outage, a rotated
   * key. In that window `POST /auth/otp/request` with someone else's address
   * answered with their login code, which is account takeover gated on nothing
   * but a provider hiccup, on exactly the endpoint that exists to prove
   * control of an address.
   *
   * `preview` is set in console mode and nowhere else, so it is the only
   * signal that means "this code was never dispatched anywhere". When a
   * provider was tried and failed, the caller is told the code was sent and
   * gets nothing: the send may in fact have succeeded, and the operator has
   * the real reason in the log either way.
   *
   * In production nothing is returned at all (`mayDiscloseDevSecrets`), and a
   * phone code is refused when no SMS provider is set: it could never arrive.
   */
  async request(rawDestination: string, purpose: OtpPurpose): Promise<{ devCode?: string }> {
    const destination = this.normalise(rawDestination, purpose);
    const disclose = mayDiscloseDevSecrets();
    if (!disclose && SMS_PURPOSES.has(purpose) && !this.sms.configured) {
      throw new ServiceUnavailableException('Phone sign-in is not available on this server.');
    }

    const recent = await this.prisma.otp.findFirst({
      where: {
        destination,
        purpose,
        // A code used up by wrong tries counts as well, or guessing would never have to wait. One that was right does not.
        OR: [{ consumedAt: null }, { attempts: { gte: MAX_ATTEMPTS } }],
        createdAt: { gt: new Date(Date.now() - RESEND_COOLDOWN_MS) },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (recent) {
      throw new BadRequestException('A code was just sent. Please wait a minute before requesting another.');
    }

    const today = await this.prisma.otp.count({ where: { destination, purpose, createdAt: { gt: new Date(Date.now() - 86_400_000) } } });
    if (today >= MAX_CODES_PER_DAY) {
      this.logger.warn(`no more ${purpose} codes for one destination today (${today} in 24 hours)`);
      throw new BadRequestException('Too many codes were asked for today. Please try again tomorrow.');
    }

    // Supersede any still-live code for this destination+purpose.
    await this.prisma.otp.updateMany({
      where: { destination, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.otp.create({
      data: { destination, purpose, codeHash: await this.hash(code, destination), expiresAt: new Date(Date.now() + CODE_TTL_MS) },
    });

    const minutes = Math.round(CODE_TTL_MS / 60000);

    if (SMS_PURPOSES.has(purpose)) {
      const result = await this.sms.send(
        destination,
        `Your StartOva code is ${code}. It expires in ${minutes} minutes.`,
      );
      return disclose && result.preview ? { devCode: code } : {};
    }

    // Password reset goes through the centralized template registry (with
    // delivery logging and retry). The disclosure rule is unchanged: the code
    // is returned only when `preview` proves it never left this process.
    if (purpose === OtpPurpose.password_reset) {
      const base = primaryFrontendUrl();
      const sent = await this.templates.sendTemplate('forgot_password', destination, {
        Email: destination,
        ResetCode: code,
        ExpiresInMinutes: String(minutes),
        ResetUrl: `${base}/reset`,
      });
      return disclose && sent.preview !== undefined ? { devCode: code } : {};
    }

    // `phone_verify` is handled above; everything reaching here is an
    // email purpose the template layer knows how to render.
    const email = buildOtpEmail({ code, purpose: purpose as 'login' | 'password_reset' | 'email_verify', minutes });
    const result = await this.templates.sendBuilt(`otp_${purpose}`, 1, destination, email);
    return disclose && result.preview !== undefined ? { devCode: code } : {};
  }

  /**
   * Check a code and consume it. Throws on every failure path with the same
   * shape of message — the caller learns "not valid", not why.
   */
  async verify(rawDestination: string, purpose: OtpPurpose, code: string): Promise<void> {
    const destination = this.normalise(rawDestination, purpose);
    // Done first and always: how long the answer takes says nothing about whether there is a code.
    const typed = await this.hash(code.trim(), destination);
    const row = await this.prisma.otp.findFirst({
      where: { destination, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (!row || row.expiresAt < new Date()) {
      throw new BadRequestException('That code is invalid or has expired.');
    }
    // The try is counted before the code is looked at, in one statement: guesses sent together cannot share a count.
    // The same words as for a wrong code: only an address with an account has a code to use up.
    const counted = await this.prisma.otp.updateMany({ where: { id: row.id, consumedAt: null, attempts: { lt: MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } });
    if (counted.count === 0 || !same(row.codeHash, typed)) {
      throw new BadRequestException('That code is invalid or has expired.');
    }

    // One code opens one door: of two right answers at the same moment only the first counts. The try is given back, so
    // a right code never looks like one that was used up by guessing.
    const used = await this.prisma.otp.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date(), attempts: { decrement: 1 } } });
    if (used.count === 0) throw new BadRequestException('That code is invalid or has expired.');
  }

  /**
   * Canonicalise before it is ever used as a lookup key, so "  A@B.com " and
   * "a@b.com" cannot hold two independent live codes. Phone numbers only have
   * whitespace stripped — validation that the result is E.164 belongs to the
   * DTO, not here.
   */
  private normalise(raw: string, purpose: OtpPurpose): string {
    return SMS_PURPOSES.has(purpose) ? raw.replace(/\s+/g, '') : raw.trim().toLowerCase();
  }

  /** Slow on purpose and different for each address: a million possible codes are nothing for a fast hash. */
  private hash(code: string, destination: string): Promise<string> {
    return new Promise((done, fail) => scrypt(code, `otp:${destination}`, 32, (err, key) => (err ? fail(err) : done(key.toString('hex')))));
  }
}

function same(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}
