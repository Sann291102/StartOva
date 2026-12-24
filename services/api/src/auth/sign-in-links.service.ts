import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { OtpPurpose, Prisma, type User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHmac, timingSafeEqual } from 'crypto';
import { EmailService } from '../mail/email.service';
import { PrismaService } from '../prisma/prisma.service';
import type { GoogleProfile } from './google-oauth.service';
import { OtpService } from './otp.service';

/** Ties the way back from Google to the person who asked for the link. */
export const GOOGLE_LINK_COOKIE = 'so_glink';
const PLACEHOLDER = '@phone.startova.local';
/** How long Google may take to send the person back. */
const TICKET_MS = 10 * 60_000;

interface Meta {
  ip?: string;
  userAgent?: string;
}
type Way = 'google' | 'phone';
type Ways = Pick<User, 'email' | 'passwordHash' | 'googleId' | 'phone'>;

/** The ways a person can sign in. A password needs an address that somebody can type. */
export function waysOf(u: Ways): { password: boolean; google: boolean; phone: boolean } {
  return { password: !!u.passwordHash && !u.email.endsWith(PLACEHOLDER), google: !!u.googleId, phone: !!u.phone };
}

/**
 * Adding and removing Google and a phone number on an account that exists.
 *
 * A new way in is a lasting one, so a password is asked for where there is one: a
 * copied access token alone must not be enough. Every change is written to the
 * audit log and told to the person by email. The last way in cannot be removed.
 */
@Injectable()
export class SignInLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly email: EmailService,
  ) {}

  async list(userId: string) {
    const user = await this.owner(userId);
    const { password, google } = waysOf(user);
    return { password, google, phone: user.phone ? `${user.phone.slice(0, 3)}••••••${user.phone.slice(-3)}` : null };
  }

  /** Refuses unless the person proves the password, if the account has one. */
  async prove(userId: string, password?: string): Promise<User> {
    const user = await this.owner(userId);
    if (user.passwordHash && !(password && (await bcrypt.compare(password, user.passwordHash)))) {
      if (password) await this.prisma.auditEvent.create({ data: { userId, eventType: 'user.links.password_failed' } }).catch(() => undefined);
      throw new ForbiddenException(password ? 'That password is not right.' : 'Type your password to change how you sign in.');
    }
    return user;
  }

  /**
   * A new way in only for an address that is proven. Otherwise a stranger could
   * register somebody's address, add a phone of their own, and keep it when the
   * owner arrives. An account made with a phone number has proven that number.
   */
  async proveToAdd(userId: string, password?: string): Promise<User> {
    const user = await this.prove(userId, password);
    this.mustBeProven(user);
    return user;
  }
  private mustBeProven(user: User): void {
    if (!user.emailVerifiedAt && !(user.email.endsWith(PLACEHOLDER) && user.phoneVerifiedAt)) throw new ForbiddenException('Verify your email address first.');
  }

  // ---------------------------------------------------------------- google

  /** Goes into an HttpOnly cookie. Not a token: it opens nothing but this one way back. */
  googleTicket(user: Pick<User, 'id' | 'sessionVersion'>, stateHash: string, now = Date.now()): string {
    const until = String(now + TICKET_MS);
    return `${user.id}.${until}.${this.sign(user, until, stateHash)}`;
  }
  /**
   * Whose link this is, or null when nobody asked for one. Refuses a ticket that was not
   * made for this answer of Google, is too old, or whose person had their sessions ended
   * since (a changed password, a suspension). It never turns into a sign-in.
   */
  async readGoogleTicket(ticket: string | null, stateHash: string, now = Date.now()): Promise<string | null> {
    if (!ticket) return null;
    const refused = new UnauthorizedException('The link was not begun in this browser, or it is over.');
    const [userId, until, mac] = ticket.split('.');
    if (!userId || !until || !mac || !(Number(until) > now)) throw refused;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, sessionVersion: true, suspendedAt: true } });
    if (!user || user.suspendedAt) throw refused;
    const [a, b] = [Buffer.from(mac), Buffer.from(this.sign(user, until, stateHash))];
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw refused;
    return user.id;
  }
  private sign(user: Pick<User, 'id' | 'sessionVersion'>, until: string, stateHash: string): string {
    return createHmac('sha256', process.env.JWT_SECRET ?? '').update(`google-link|${user.id}|${user.sessionVersion}|${until}|${stateHash}`).digest('base64url');
  }

  async addGoogle(userId: string, profile: GoogleProfile, meta: Meta = {}): Promise<void> {
    const user = await this.owner(userId);
    this.mustBeProven(user);
    if (user.googleId === profile.googleId) return;
    if (user.googleId) throw new ConflictException('Another Google account is linked. Remove it first.');
    await this.claim(userId, { googleId: profile.googleId }, { googleId: null }, 'This Google account belongs to another StartOva account.');
    await this.report(user, 'google', true, meta);
  }

  // ----------------------------------------------------------------- phone

  async addPhone(userId: string, phone: string, code: string, meta: Meta = {}): Promise<void> {
    // First the code: only who holds the number learns whether it is in use.
    await this.otp.verify(phone, OtpPurpose.phone_verify, code);
    const user = await this.owner(userId);
    this.mustBeProven(user);
    if (user.phone === phone) return;
    if (user.phone) throw new ConflictException('Another number is linked. Remove it first.');
    await this.claim(userId, { phone, phoneVerifiedAt: new Date() }, { phone: null }, 'This number belongs to another StartOva account.');
    await this.report(user, 'phone', true, meta);
  }

  // ---------------------------------------------------------------- remove

  async remove(userId: string, way: Way, meta: Meta = {}): Promise<void> {
    const user = await this.prisma.$transaction(async (tx) => {
      // Two removals at once must not each count on the way the other one takes away.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
      const row = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const ways = waysOf(row);
      if (!ways[way]) return null;
      if (Object.values(ways).filter(Boolean).length === 1) throw new BadRequestException('This is the only way you can sign in. Add another one first.');
      // The address of such an account is made up from its number: without the number
      // nothing about it is proven, and the number could not be used again.
      if (way === 'phone' && row.email.endsWith(PLACEHOLDER)) throw new BadRequestException('This account was made with this number, so the number stays.');
      return tx.user.update({ where: { id: userId }, data: way === 'google' ? { googleId: null } : { phone: null, phoneVerifiedAt: null } });
    });
    if (user) await this.report(user, way, false, meta);
  }

  // ---------------------------------------------------------------- shared

  private async owner(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');
    return user;
  }

  /** The database decides: two accounts asking for one identity at the same moment cannot both get it. */
  private async claim(userId: string, data: Prisma.UserUpdateManyMutationInput, stillFree: Prisma.UserWhereInput, taken: string): Promise<void> {
    try {
      const { count } = await this.prisma.user.updateMany({ where: { id: userId, ...stillFree }, data });
      if (count === 0) throw new ConflictException('This changed a moment ago. Look at it again.');
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(taken);
      throw err;
    }
  }

  private async report(user: Pick<User, 'id' | 'email'>, way: Way, added: boolean, meta: Meta): Promise<void> {
    await this.prisma.auditEvent
      .create({ data: { userId: user.id, eventType: `user.${way}.${added ? 'linked' : 'unlinked'}`, ip: meta.ip, userAgent: meta.userAgent } })
      .catch(() => undefined);
    const name = way === 'google' ? 'Google' : 'A phone number';
    this.email.dispatch(
      'login_security_notification',
      user.email,
      {
        Email: user.email,
        EventTitle: `${name} was ${added ? 'added to' : 'removed from'} your sign-in`,
        EventDetail: `${name} ${added ? 'can now be used' : 'can no longer be used'} to sign in to ${user.email}.${way === 'google' && !added ? ' Continue with Google adds it again if its address is the address of this account.' : ''} If this was not you, change your password.`,
        When: `${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`,
        Method: way === 'google' ? 'Google' : 'Phone code',
        Ip: meta.ip,
        Device: meta.userAgent,
      },
      { userId: user.id },
    );
  }
}
