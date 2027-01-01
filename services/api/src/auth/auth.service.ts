import { Injectable, BadRequestException, ConflictException, Logger, UnauthorizedException, ForbiddenException, Optional } from '@nestjs/common';
import { TERMS_VERSION } from '@startova/types';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { randomBytes, createHash } from 'crypto';
import { OtpPurpose, type Prisma } from '@prisma/client';
import { mayDiscloseDevSecrets } from '../common/dev-disclosure';
import { AccountStateService } from '../common/account-state.service';
import { PrismaService } from '../prisma/prisma.service';
import { PersonaService } from '../ai/persona/persona.service';
import { OtpService } from './otp.service';
import { EmailService } from '../mail/email.service';
import { EmailVerificationService } from './email-verification.service';
import { StripeCustomerService } from '../billing/stripe-customer.service';
import { isAllowedPreferenceKey, MAX_PREFERENCE_BYTES } from './preference-keys';
import { TotpService } from './totp.service';

type RequestMeta = { ip?: string; userAgent?: string };
type Session = { accessToken: string; refreshToken: string; sessionId: string; user: { id: string; email: string } };
export type TotpChallenge = { needsTotp: true; challenge: string };
export const isTotpChallenge = (value: unknown): value is TotpChallenge =>
  !!value && typeof value === 'object' && (value as TotpChallenge).needsTotp === true && typeof (value as TotpChallenge).challenge === 'string';
export function asSession<T>(value: T | TotpChallenge): T {
  if (isTotpChallenge(value)) throw new Error('expected a session, not a TOTP challenge');
  return value;
}
type Exchange = { userId: string | null; session?: Session; copied?: { user: { id: string; email: string }; ended: number } };

/** Consecutive wrong passwords before the account is locked. */
export const MAX_FAILED_LOGINS = 5;
/** How long a lockout lasts. */
export const LOCKOUT_MINUTES = 15;

export interface SignupInput {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  acceptTerms: boolean;
}

/** The profile shape `/auth/me` returns. One place, so every route agrees. */
const PROFILE_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  country: true,
  experienceLevel: true,
  optionsFamiliarity: true,
  emailVerifiedAt: true,
  termsAcceptedAt: true,
  createdAt: true,
} as const;

/** What an unknown address is compared with. Nobody knows the password behind it. */
const NOBODYS_HASH = bcrypt.hash(randomBytes(24).toString('hex'), 12);
/** Two tabs may present the same refresh token within this time without it counting as copied. */
const REPEAT_GRACE_MS = 60_000;

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  readonly refreshDays = Number(process.env.REFRESH_TOKEN_DAYS || 30);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly otp: OtpService,
    private readonly email: EmailService,
    private readonly persona: PersonaService,
    private readonly verification: EmailVerificationService,
    private readonly customers: StripeCustomerService,
    @Optional() private readonly accounts?: AccountStateService,
    @Optional() private readonly totp?: TotpService,
  ) {}

  /** Human-readable IST timestamp for security emails — the audience is Indian
   *  retail traders, so local time is what "was this me?" is judged against. */
  private nowLabel(): string {
    return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST';
  }

  /**
   * Fire-and-forget security email on a successful sign-in.
   *
   * Modelled on `audit()` below: it must NEVER make a login slower or turn a
   * transient SMTP hiccup into a failed sign-in, so it is not awaited by the
   * caller and swallows its own errors. A synthetic phone placeholder address
   * (`…@phone.startova.local`) is skipped — nobody reads that mailbox.
   */
  private notifyLogin(email: string, method: 'password' | 'google' | 'phone' | string, meta: RequestMeta, userId?: string): void {
    const methodLabel = { password: 'Email and password', google: 'Google', phone: 'Phone code' }[method as 'password' | 'google' | 'phone'] ?? method;
    this.email.dispatch(
      'login_security_notification',
      email,
      {
        Email: email,
        EventTitle: 'New sign-in',
        EventDetail: `There was a new sign-in to your account ${email}. If this was you, no action is needed.`,
        When: this.nowLabel(),
        Method: methodLabel,
        Ip: meta.ip,
        Device: meta.userAgent,
      },
      { userId },
    );
  }

  /** Security email for a password change or reset. Fire-and-forget. */
  private notifyPasswordChanged(user: { id: string; email: string }, meta: RequestMeta): void {
    this.email.dispatch(
      'password_reset_confirmation',
      user.email,
      { Email: user.email, When: this.nowLabel(), Ip: meta.ip },
      { userId: user.id },
    );
  }

  /**
   * Password reset — step 1: email a one-time code.
   *
   * Account enumeration is the whole risk here, so the response is IDENTICAL
   * whether or not the address has an account: a code is only actually minted
   * and sent when the user exists, but the caller can never tell the
   * difference from the return value. `devCode` is surfaced only in dev (SMTP
   * unconfigured), and only when a user genuinely exists, so it cannot be used
   * to probe for accounts on a properly-configured deployment.
   */
  async requestPasswordReset(email: string, meta: RequestMeta = {}): Promise<{ ok: true; devCode?: string }> {
    const normalized = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email: normalized } });
    if (!user) {
      // Deliberately do nothing observable — same shape, no email sent.
      return { ok: true };
    }
    // Sending takes time and a second request within a minute is refused. Both
    // would tell a known address from an unknown one, so neither is waited for
    // or reported. A developer's machine waits, to show the code.
    const sent = this.otp
      .request(normalized, 'password_reset')
      .then(async ({ devCode }) => {
        await this.audit('user.password_reset.requested', user.id, meta);
        return devCode;
      })
      .catch((err: unknown) => {
        this.log.warn(`password reset code was not sent: ${err instanceof Error ? err.message : 'unknown fault'}`);
        return undefined;
      });
    if (!mayDiscloseDevSecrets()) return { ok: true };
    const devCode = await sent;
    return devCode ? { ok: true, devCode } : { ok: true };
  }

  /**
   * Password reset — step 2: verify the code and set the new password.
   *
   * On success EVERY existing session is revoked: a reset is exactly the
   * action you take when you fear the account is compromised, so leaving old
   * refresh tokens alive would defeat it.
   */
  async resetPassword(email: string, code: string, newPassword: string, meta: RequestMeta = {}): Promise<{ ok: true }> {
    const normalized = email.trim().toLowerCase();
    // Throws BadRequest on a wrong/expired/exhausted code — same generic
    // message the OTP service uses, so nothing leaks here either.
    await this.otp.verify(normalized, 'password_reset', code);

    const user = await this.prisma.user.findUnique({ where: { email: normalized } });
    if (!user) throw new BadRequestException('That code is invalid or has expired.');

    const passwordHash = await bcrypt.hash(newPassword, 12);
    // A successful reset also clears any lockout: proving control of the
    // mailbox is a stronger signal than the failed guesses that caused it.
    // An address that was never proven may have been registered by a stranger: the
    // ways in they added are not the owner's, and end with the old password.
    const strange = user.emailVerifiedAt ? {} : { googleId: null, phone: null, phoneVerifiedAt: null };
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash, failedLoginCount: 0, lockedUntil: null, ...strange } });
    await this.endSessions(user.id, {}, true);
    await this.audit('user.password_reset.success', user.id, meta);
    // Security email, fire-and-forget (same discipline as notifyLogin): the
    // password change has already been committed; email delivery must not be
    // able to roll it back or slow it down.
    this.notifyPasswordChanged(user, meta);
    return { ok: true };
  }

  /**
   * `aiPersonaName` carries the name the user gave their assistant on the
   * landing page, before this account existed (`AI-PERSONA.md` §2).
   *
   * Applied best-effort: it is validated server-side like any other write, and
   * a rejected name leaves the column null for onboarding to ask again rather
   * than failing the signup. Losing an account over a bad assistant name would
   * be an absurd trade, and the name is the least important thing in this call.
   */
  async signup(input: SignupInput, meta: RequestMeta = {}, aiPersonaName?: unknown) {
    if (input.acceptTerms !== true) {
      throw new BadRequestException('You must accept the Terms of Service and Privacy Policy to create an account.');
    }
    const normalizedEmail = input.email.trim().toLowerCase();
    // Accounts made with a phone number hold an address there; nobody may take it before the owner of the number comes.
    if (normalizedEmail.endsWith('@phone.startova.local')) throw new BadRequestException('Please use an email address that you can read.');
    const firstName = input.firstName.trim();
    const lastName = input.lastName.trim();
    if (!firstName || !lastName) throw new BadRequestException('First and last name are required.');

    const existing = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) throw new BadRequestException('Email already registered');
    const passwordHash = await bcrypt.hash(input.password, 12);
    let user;
    try {
      user = await this.prisma.user.create({
        data: { email: normalizedEmail, passwordHash, firstName, lastName, termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION },
      });
    } catch (err) {
      // Two concurrent signups for one address both pass the findUnique above;
      // the unique index decides, and the loser gets the same answer.
      if ((err as { code?: string })?.code === 'P2002') throw new BadRequestException('Email already registered');
      throw err;
    }
    await this.persona.applyAtSignup(user.id, aiPersonaName);
    await this.audit('user.signup.success', user.id, meta);

    // The verification email is awaited (so a dev deployment can hand back the
    // console-mode link), but it never fails the signup: the account exists,
    // and "resend verification" recovers a lost email.
    const { devVerifyUrl } = await this.verification.issue(user).catch(() => ({ devVerifyUrl: undefined }));
    // One Stripe Customer per user, created in the background. A Stripe outage
    // must never fail registration; the error is recorded on the user row and
    // provisioning is retried (sweep + lazily before any billing call).
    this.customers.provisionInBackground(user.id);

    const tokens = await this.issue(user.id, user.email);
    const result = { ...tokens, user: { ...tokens.user, emailVerified: false } };
    return devVerifyUrl ? { ...result, devVerifyUrl } : result;
  }

  /** Redeem a verification link. Sends the welcome email the first time only. */
  async verifyEmail(token: string, meta: RequestMeta = {}) {
    const result = await this.verification.verify(token);
    if (result.outcome === 'verified') {
      await this.audit('user.email.verified', result.userId, meta);
      this.email.dispatch('welcome', result.email, { FirstName: result.firstName || 'there' }, { userId: result.userId });
    }
    return { status: result.outcome, email: result.email };
  }

  /** Ask for a new verification link. Enumeration-safe. */
  async resendVerification(email: string, meta: RequestMeta = {}) {
    const result = await this.verification.resend(email);
    await this.audit('user.email.verification_resent', null, meta);
    return result;
  }

  async login(email: string, password: string, meta: RequestMeta = {}) {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    // Always one comparison, whoever is asking for: an answer that comes faster
    // for an unknown address, a Google-only account or a locked one would say so.
    const matches = await bcrypt.compare(password, user?.passwordHash ?? (await NOBODYS_HASH));
    if (!user) {
      await this.audit('user.login.failure', null, meta, { email: email.trim().toLowerCase() });
      throw new UnauthorizedException('Invalid credentials');
    }
    // A Google-only or phone-only account has no password credential. The answer
    // is the same as for a wrong password, so this cannot be used to discover
    // which accounts are Google-linked.
    if (!user.passwordHash) {
      await this.audit('user.login.failure', user.id, meta, { reason: 'no_password_credential' });
      throw new UnauthorizedException('Invalid credentials');
    }
    // Lockout. A locked account answers exactly like a wrong password, also for
    // the right one: a distinct "locked" message would tell an attacker which
    // addresses are registered, and a success would let guessing go on.
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.audit('user.login.failure', user.id, meta, { reason: 'locked' });
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!matches) {
      await this.recordFailedLogin(user, meta);
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    }
    if (user.totpEnabledAt) return this.challenge(user.id, user.email);
    // First the session: a suspended person gets none, and then there was no sign-in to record.
    const tokens = await this.issue(user.id, user.email);
    await this.audit('user.login.success', user.id, meta);
    this.notifyLogin(user.email, 'password', meta, user.id);
    return { ...tokens, user: { ...tokens.user, emailVerified: Boolean(user.emailVerifiedAt) } };
  }

  /** Finish a sign-in that already passed the first factor. */
  async completeTotp(challenge: string, code: string, meta: RequestMeta = {}) {
    let claims: { sub?: string; email?: string; kind?: string };
    try {
      claims = this.jwt.verify(challenge);
    } catch {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (claims.kind !== 'totp' || !claims.sub) throw new UnauthorizedException('Invalid credentials');
    if (!this.totp || !(await this.totp.verifyLogin(claims.sub, code))) {
      await this.audit('user.login.failure', claims.sub, meta, { reason: 'totp' });
      throw new UnauthorizedException('Invalid credentials');
    }
    const user = await this.prisma.user.findUnique({ where: { id: claims.sub }, select: { id: true, email: true, emailVerifiedAt: true, suspendedAt: true } });
    if (!user) throw new UnauthorizedException('Invalid credentials');
    const tokens = await this.issue(user.id, user.email);
    await this.audit('user.login.success', user.id, meta, { method: 'totp' });
    this.notifyLogin(user.email, 'password', meta, user.id);
    return { ...tokens, user: { ...tokens.user, emailVerified: Boolean(user.emailVerifiedAt) } };
  }

  private challenge(userId: string, email: string): TotpChallenge {
    return { needsTotp: true, challenge: this.jwt.sign({ sub: userId, email, kind: 'totp' }, { expiresIn: '5m' }) };
  }

  /**
   * Count a wrong password. The increment is atomic (`increment`), so parallel
   * guesses cannot all read the same count. Crossing the threshold locks the
   * account for LOCKOUT_MINUTES and tells its owner by email.
   */
  private async recordFailedLogin(user: { id: string; email: string }, meta: RequestMeta) {
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    await this.audit('user.login.failure', user.id, meta);
    if (updated.failedLoginCount >= MAX_FAILED_LOGINS) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000) },
      });
      await this.audit('user.login.locked', user.id, meta, { minutes: LOCKOUT_MINUTES });
      this.email.dispatch(
        'login_security_notification',
        user.email,
        {
          Email: user.email,
          EventTitle: 'Sign-in temporarily locked',
          EventDetail: `After ${MAX_FAILED_LOGINS} wrong passwords in a row, sign-in to ${user.email} is paused for ${LOCKOUT_MINUTES} minutes. If this was you, wait and try again, or reset your password.`,
          When: this.nowLabel(),
          Method: 'Email and password',
          Ip: meta.ip,
          Device: meta.userAgent,
        },
        { userId: user.id },
      );
    }
  }

  /**
   * Google sign-in. Called with an already-verified profile — this method
   * trusts its input, so the caller (GoogleOauthService) is responsible for
   * having validated the token with Google first.
   *
   * Three cases, in order:
   *  1. Known googleId       → sign in.
   *  2. Known email, no link → LINK the Google identity to the existing
   *     account rather than failing. Google has verified the address, so the
   *     person controls that mailbox; refusing here would strand anyone who
   *     signed up with a password and later clicked "Continue with Google".
   *  3. Neither              → create the account.
   *
   * Case 2 is why `emailVerified` is required: linking on an unverified
   * address would let anyone who can set a Google profile email to yours take
   * over your StartOva account.
   */
  async loginWithGoogle(
    profile: { googleId: string; email: string; emailVerified: boolean },
    meta: RequestMeta = {},
  ) {
    const email = profile.email.trim().toLowerCase();

    const linked = await this.prisma.user.findUnique({ where: { googleId: profile.googleId } });
    if (linked) {
      if (linked.totpEnabledAt) return this.challenge(linked.id, linked.email);
      const tokens = await this.issue(linked.id, linked.email);
      await this.audit('user.login.success', linked.id, meta, { method: 'google' });
      this.notifyLogin(linked.email, 'google', meta, linked.id);
      return tokens;
    }

    if (!profile.emailVerified) {
      throw new UnauthorizedException('Google account email is not verified');
    }

    const byEmail = await this.prisma.user.findUnique({ where: { email } });
    if (byEmail) {
      // An account whose address was never proven may have been registered by
      // someone else, waiting for the owner of the address to arrive. Google has
      // now shown who that owner is, so whatever was set up before ends here:
      // its password, its other ways in, and every session opened with them.
      const unproven = !byEmail.emailVerifiedAt;
      // A Google account the person chose themselves is not replaced by another one.
      if (!unproven && byEmail.googleId) throw new ConflictException('Another Google account is linked to this address.');
      const updated = await this.prisma.$transaction(async (tx) => {
        if (unproven) {
          await this.lockSessions(tx, byEmail.id);
          await tx.refreshToken.updateMany({
            where: { userId: byEmail.id, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }
        return tx.user.update({
          where: { id: byEmail.id },
          data: {
            googleId: profile.googleId,
            emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date(),
            // What a stranger agreed to is not the owner's agreement either.
            ...(unproven
              ? { passwordHash: null, phone: null, phoneVerifiedAt: null, sessionVersion: { increment: 1 }, termsAcceptedAt: null, termsVersion: null }
              : {}),
          },
        });
      });
      if (unproven) this.accounts?.forget(updated.id);
      await this.audit('user.google.linked', updated.id, meta);
      if (updated.totpEnabledAt) return this.challenge(updated.id, updated.email);
      const tokens = await this.issue(updated.id, updated.email);
      this.notifyLogin(updated.email, 'google', meta, updated.id);
      return tokens;
    }

    // New account with no passwordHash — Google is the only credential until
    // the user sets a password.
    const created = await this.prisma.user.create({
      data: { email, googleId: profile.googleId, emailVerifiedAt: new Date() },
    });
    await this.audit('user.signup.success', created.id, meta, { method: 'google' });
    this.customers.provisionInBackground(created.id);
    this.email.dispatch('welcome', created.email, { FirstName: 'there' }, { userId: created.id });
    return this.issue(created.id, created.email);
  }

  /**
   * Phone sign-in — step 1: SMS a one-time code.
   *
   * Unlike password reset, this one mints a code for numbers with no account
   * too, because a successful verify CREATES the account (see below). There is
   * therefore nothing to enumerate: every valid number gets the same response
   * whether or not it is already registered.
   */
  async requestPhoneCode(phone: string, meta: RequestMeta = {}): Promise<{ ok: true; devCode?: string }> {
    const normalised = phone.replace(/\s+/g, '');
    const { devCode } = await this.otp.request(normalised, OtpPurpose.phone_verify);
    await this.audit('user.phone.code_requested', null, meta, { phone: normalised });
    return devCode ? { ok: true, devCode } : { ok: true };
  }

  /**
   * Phone sign-in — step 2: verify the code, then sign in or register.
   *
   * A verified phone number is treated as sufficient to create an account, so
   * this doubles as signup. The synthesised email is a placeholder the user
   * can change later; it is marked with a reserved domain so it is obvious in
   * the database that nobody ever typed it.
   */
  async verifyPhoneCode(phone: string, code: string, meta: RequestMeta = {}) {
    const normalised = phone.replace(/\s+/g, '');
    await this.otp.verify(normalised, OtpPurpose.phone_verify, code);

    const existing = await this.prisma.user.findUnique({ where: { phone: normalised } });
    if (existing) {
      await this.prisma.user.update({
        where: { id: existing.id },
        data: { phoneVerifiedAt: new Date() },
      });
      if (existing.totpEnabledAt) return this.challenge(existing.id, existing.email);
      const tokens = await this.issue(existing.id, existing.email);
      await this.audit('user.login.success', existing.id, meta, { method: 'phone' });
      this.notifyLogin(existing.email, 'phone', meta, existing.id);
      return tokens;
    }

    const created = await this.prisma.user.create({
      data: {
        email: `${normalised.replace(/\D/g, '')}@phone.startova.local`,
        phone: normalised,
        phoneVerifiedAt: new Date(),
      },
    });
    await this.audit('user.signup.success', created.id, meta, { method: 'phone' });
    this.customers.provisionInBackground(created.id);
    return this.issue(created.id, created.email);
  }

  async refresh(refreshToken: string, meta: RequestMeta = {}) {
    const tokenHash = this.hash(refreshToken);
    const outcome = await this.prisma.$transaction((tx) => this.exchange(tx, tokenHash));
    if (outcome.session) {
      await this.audit('session.refresh.success', outcome.userId, meta);
      return outcome.session;
    }
    if (outcome.copied) {
      // Only after the change is written: forgotten sooner, the old state could be read again.
      this.accounts?.forget(outcome.copied.user.id);
      await this.reportCopiedSession(outcome.copied.user, outcome.copied.ended, meta);
    }
    await this.audit('session.refresh.failure', outcome.userId, meta);
    throw new UnauthorizedException('Invalid refresh token');
  }

  private async exchange(tx: Prisma.TransactionClient, tokenHash: string): Promise<Exchange> {
    const owner = await tx.refreshToken.findUnique({ where: { tokenHash }, select: { userId: true } });
    if (!owner) return { userId: null };
    await this.lockSessions(tx, owner.userId);
    const row = await tx.refreshToken.findUniqueOrThrow({ where: { tokenHash }, include: { user: true } });
    const { userId, user } = row;
    const now = new Date();
    const sessionId = row.sessionId ?? row.id;
    if (row.expiresAt < now) return { userId };

    const next = row.rotatedAt && row.replacedById ? await tx.refreshToken.findUnique({ where: { id: row.replacedById } }) : null;
    // Exchanged before, but the new token was never used: its answer was lost on
    // the way. The person gets another, and the lost one is set aside: if it comes
    // back later after all, somebody else has it.
    const lost = next && !next.revokedAt && next.expiresAt > now ? next : null;
    if (!row.revokedAt || lost) {
      const { id, session } = await this.openSession(userId, user.email, tx, sessionId);
      const used = { revokedAt: now, rotatedAt: now };
      await tx.refreshToken.update({ where: { id: row.id }, data: { ...used, replacedById: id } });
      if (lost) await tx.refreshToken.update({ where: { id: lost.id }, data: used });
      return { userId, session };
    }
    // Two hold this sign-in. Within a moment that is two tabs of one person;
    // later, somebody copied it. Once the sign-in has ended there is nothing left
    // to protect, and an old copy must not end the sessions opened since.
    const late = row.rotatedAt && now.getTime() - row.rotatedAt.getTime() > REPEAT_GRACE_MS;
    if (late && (await tx.refreshToken.count({ where: { userId, sessionId, revokedAt: null } }))) {
      const { count } = await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
      return { userId, copied: { user, ended: count } };
    }
    return { userId };
  }

  /**
   * Renewing and ending the sessions of one person never overlap. Otherwise a
   * renewal under way while every session is ended would leave a new one open.
   */
  private async lockSessions(tx: Prisma.TransactionClient, userId: string) {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
  }

  /**
   * End the open sessions of a person, all or those that match. With `tokensToo`
   * every access token given out before is over as well; a session that stays open
   * gets a new one by itself.
   */
  private async endSessions(userId: string, which: Prisma.RefreshTokenWhereInput = {}, tokensToo = false) {
    const ended = await this.prisma.$transaction(async (tx) => {
      await this.lockSessions(tx, userId);
      if (tokensToo) await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
      return tx.refreshToken.updateMany({ where: { ...which, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    if (tokensToo) this.accounts?.forget(userId);
    return ended;
  }

  /** Every sign-in but the one with this number. The first token of a sign-in has no `sessionId`, so the empty case is named. */
  private othersThan(sessionId: string): Prisma.RefreshTokenWhereInput {
    return { id: { not: sessionId }, OR: [{ sessionId: null }, { sessionId: { not: sessionId } }] };
  }

  /** Somebody else holds a token of this person. Which of the two is asking cannot be told, so both must sign in again. */
  private async reportCopiedSession(user: { id: string; email: string }, count: number, meta: RequestMeta) {
    await this.audit('session.refresh.reused', user.id, meta, { sessionsEnded: count });
    if (count === 0) return;
    this.email.dispatch(
      'login_security_notification',
      user.email,
      {
        Email: user.email,
        EventTitle: 'You were signed out everywhere',
        EventDetail: `An old sign-in of ${user.email} was used again, which can mean that someone copied it. Every device was signed out. Sign in again, and change your password if you did not expect this.`,
        When: this.nowLabel(),
        Method: 'Saved session',
        Ip: meta.ip,
        Device: meta.userAgent,
      },
      { userId: user.id },
    );
  }

  /** Ends the sign-in with this number, else the one of this token, else all of them. */
  async logout(userId: string, refreshToken?: string, meta: RequestMeta = {}, sessionId?: string) {
    const one = sessionId ? { OR: [{ id: sessionId }, { sessionId }] } : refreshToken ? { tokenHash: this.hash(refreshToken) } : {};
    await this.endSessions(userId, one);
    await this.audit('session.logout', userId, meta);
    return { ok: true };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: PROFILE_SELECT });
    if (!user) throw new UnauthorizedException('User not found');
    return toProfile(user);
  }

  /**
   * Record that a person accepted the Terms and the Privacy Policy. Only the
   * e-mail form asks at sign-up; Google and phone accounts are asked once by the
   * app before it opens. A second call changes nothing.
   */
  async acceptTerms(userId: string, meta: RequestMeta = {}) {
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, termsAcceptedAt: null },
      data: { termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION },
    });
    if (count > 0) await this.audit('user.terms.accepted', userId, meta, { version: TERMS_VERSION });
    return this.me(userId);
  }

  async updateMe(
    userId: string,
    data: {
      country?: string;
      experienceLevel?: string | null;
      optionsFamiliarity?: string | null;
      firstName?: string;
      lastName?: string;
    },
    meta: RequestMeta = {},
  ) {
    const before = await this.prisma.user.findUnique({ where: { id: userId }, select: PROFILE_SELECT });
    if (!before) throw new UnauthorizedException('User not found');
    const firstName = data.firstName?.trim();
    const lastName = data.lastName?.trim();
    if (data.firstName !== undefined && !firstName) throw new BadRequestException('First name cannot be empty.');
    if (data.lastName !== undefined && !lastName) throw new BadRequestException('Last name cannot be empty.');

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        country: data.country || undefined,
        experienceLevel: data.experienceLevel,
        optionsFamiliarity: data.optionsFamiliarity,
        firstName: firstName || undefined,
        lastName: lastName || undefined,
      },
      select: PROFILE_SELECT,
    });
    await this.audit('user.profile.update', userId, meta, { fields: Object.keys(data) });

    const changed: string[] = [];
    if (firstName && firstName !== before.firstName) changed.push('first name');
    if (lastName && lastName !== before.lastName) changed.push('last name');
    if (data.country && data.country !== before.country) changed.push('country');
    if (changed.length) {
      this.email.dispatch(
        'account_info_updated',
        user.email,
        { Email: user.email, When: this.nowLabel(), ChangedFields: changed.join(', ') },
        { userId },
      );
      // Keep the Stripe Customer's name in step with the profile.
      if (changed.includes('first name') || changed.includes('last name')) this.customers.syncInBackground(userId);
    }
    return toProfile(user);
  }

  async listPreferences(userId: string) {
    const rows = await this.prisma.userPreference.findMany({ where: { userId }, orderBy: { key: 'asc' } });
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  /**
   * Upsert one preference document for the CALLER.
   *
   * `userId` is always the token's subject — the controller passes
   * `req.user.sub` and there is no route that names another user — so a
   * preference cannot be written to somebody else's account.
   *
   * The key is checked against a fixed allowlist and the document against a
   * size cap: this route is authenticated and writes JSON verbatim, so without
   * those two it is a general-purpose store for anyone with an account.
   */
  async setPreference(userId: string, key: string, value: unknown, meta: RequestMeta = {}) {
    if (!isAllowedPreferenceKey(key)) {
      // Names the rejected key, not the allowlist: the caller already knows
      // what it asked for, and the list is an implementation detail.
      throw new BadRequestException(`Unknown preference key: ${key}`);
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('A preference value must be a JSON object.');
    }
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_PREFERENCE_BYTES) {
      throw new BadRequestException('That preference document is too large.');
    }
    const pref = await this.prisma.userPreference.upsert({
      where: { userId_key: { userId, key } },
      update: { value: value as any },
      create: { userId, key, value: value as any },
    });
    await this.audit('user.preference.update', userId, meta, { key });
    return { key: pref.key, value: pref.value };
  }

  /**
   * Change the password of an account that already has one, from inside a
   * signed-in session.
   *
   * This is NOT the reset flow. Reset proves identity with an emailed code
   * because the user cannot sign in; this proves it with the current password
   * because they can. Both end the same way — a new bcrypt hash, every refresh
   * token revoked, an audit row and a security email — because both are the
   * moment at which older sessions stop being trustworthy.
   *
   * An account with no `passwordHash` (Google- or phone-only) is rejected
   * rather than silently given one: "change" implies there is something to
   * change, and setting a first password from a session that was established
   * by a different factor is a different feature with different risks.
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    meta: RequestMeta = {},
    /** The sign-in that stays open: the one the password was changed in. */
    sessionId?: string,
  ): Promise<{ ok: true }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');
    if (!user.passwordHash) {
      throw new BadRequestException(
        'This account signs in with Google or a phone code and has no password to change.',
      );
    }
    const matches = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!matches) {
      await this.audit('user.password_change.failure', userId, meta);
      // Same wording the login path uses for a wrong password. Nothing here
      // reveals anything the caller does not already hold.
      throw new UnauthorizedException('Current password is incorrect');
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException('The new password must be different from the current one.');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    await this.endSessions(user.id, sessionId ? this.othersThan(sessionId) : {}, true);
    await this.audit('user.password_change.success', userId, meta);
    this.notifyPasswordChanged(user, meta);
    return { ok: true };
  }

  /**
   * The caller's live sessions, one row per unrevoked, unexpired refresh token.
   *
   * WHAT THIS CAN AND CANNOT TELL YOU. `RefreshToken` stores a hash, an issue
   * time and an expiry — no IP, no user agent, no device label. So a session
   * here is "a sign-in that happened at this time and is still valid", and the
   * UI must not dress it up as a named device. Adding those columns is a
   * schema change, deliberately not made as part of a settings screen.
   *
   * `current` is decided by hashing a refresh token the caller presents, using
   * the same SHA-256 the tokens are stored under. Callers that do not present
   * one get `current: false` everywhere rather than a guess. A browser whose
   * token is in a cookie sends its session number instead.
   */
  async listSessions(userId: string, currentRefreshToken?: string, sessionId?: string) {
    const now = new Date();
    const rows = await this.prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, sessionId: true, tokenHash: true, createdAt: true, expiresAt: true },
    });
    const currentHash = currentRefreshToken ? this.hash(currentRefreshToken) : null;
    return {
      sessions: rows.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        current: sessionId ? (r.sessionId ?? r.id) === sessionId : currentHash != null && r.tokenHash === currentHash,
      })),
    };
  }

  /**
   * Revoke every session except the one the caller is using.
   *
   * The caller proves which one that is by presenting its refresh token; a
   * request without one revokes everything, including itself, which is the
   * safe direction to fail in — "sign out everywhere" is what someone reaches
   * for when they think an account is compromised.
   */
  async revokeOtherSessions(userId: string, currentRefreshToken?: string, meta: RequestMeta = {}, sessionId?: string) {
    const others: Prisma.RefreshTokenWhereInput = sessionId
      ? this.othersThan(sessionId)
      : currentRefreshToken
        ? { NOT: { tokenHash: this.hash(currentRefreshToken) } }
        : {};
    const result = await this.endSessions(userId, others, true);
    await this.audit('session.revoke_others', userId, meta, { revoked: result.count });
    return { revoked: result.count };
  }

  /**
   * The sign-ins a browser has to drop so that it holds no more than `keep`:
   * the ones that are over, then the oldest, which end here.
   */
  async surplusSessions(held: { id: string; token: string }[], keep: number): Promise<string[]> {
    if (held.length <= keep) return [];
    // Judged by the sign-in, not by the token in the cookie: that one may just
    // have been exchanged by another tab.
    const rows = await this.prisma.refreshToken.findMany({ where: { tokenHash: { in: held.map((h) => this.hash(h.token)) } } });
    const mine = rows.map((r) => r.sessionId ?? r.id);
    const open = await this.prisma.refreshToken.findMany({
      where: { OR: [{ id: { in: mine } }, { sessionId: { in: mine } }], revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    for (const old of open.slice(keep)) await this.endSessions(old.userId, { id: old.id });
    const kept = new Set(open.slice(0, keep).map((r) => r.sessionId ?? r.id));
    return held.filter((h) => !kept.has(h.id)).map((h) => h.id);
  }

  private async issue(userId: string, email: string): Promise<Session> {
    return (await this.openSession(userId, email, this.prisma)).session;
  }

  private async openSession(userId: string, email: string, db: Prisma.TransactionClient, sessionId?: string): Promise<{ id: string; session: Session }> {
    // Read here, for every way to sign in: a suspended person gets no token, however they prove who they are.
    const { suspendedAt, sessionVersion } = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { suspendedAt: true, sessionVersion: true } });
    if (suspendedAt) throw new ForbiddenException({ statusCode: 403, code: 'ACCOUNT_SUSPENDED', message: 'This account is suspended. Write to support if you think this is wrong.' });
    const accessToken = this.jwt.sign({ sub: userId, email, sv: sessionVersion }, { expiresIn: (process.env.ACCESS_TOKEN_TTL || '15m') as JwtSignOptions['expiresIn'] });
    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + this.refreshDays * 24 * 60 * 60 * 1000);
    const { id } = await db.refreshToken.create({ data: { userId, tokenHash: this.hash(refreshToken), expiresAt, sessionId } });
    return { id, session: { accessToken, refreshToken, sessionId: sessionId ?? id, user: { id: userId, email } } };
  }

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private async audit(eventType: string, userId: string | null, meta: RequestMeta = {}, metadata?: Record<string, unknown>) {
    await this.prisma.auditEvent.create({
      data: { eventType, userId: userId || undefined, ip: meta.ip, userAgent: meta.userAgent, metadata: metadata as any },
    }).catch(() => undefined);
  }
}

function toProfile(user: {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  country: string;
  experienceLevel: string | null;
  optionsFamiliarity: string | null;
  emailVerifiedAt: Date | null;
  termsAcceptedAt: Date | null;
  createdAt: Date;
}) {
  const { emailVerifiedAt, termsAcceptedAt, ...rest } = user;
  return { ...rest, emailVerified: Boolean(emailVerifiedAt), emailVerifiedAt, termsAccepted: Boolean(termsAcceptedAt) };
}
