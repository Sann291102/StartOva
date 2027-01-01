import { Logger, BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res, ServiceUnavailableException, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Equals, IsBoolean, IsEmail, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { AUTH_LIMIT, OTP_LIMIT } from '../common/throttling';
import { SECURITY } from '../swagger/swagger.setup';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import {
  GOOGLE_STATE_COOKIE,
  GOOGLE_STATE_TTL_SECONDS,
  GoogleOauthService,
} from './google-oauth.service';
import { clearSecureCookie, readCookie, serializeSecureCookie } from '../common/secure-cookie';
import { GOOGLE_LINK_COOKIE, SignInLinksService } from './sign-in-links.service';
import { SESSIONS_PER_BROWSER, pageSession, sessionCookie, sessionCookies } from './session-cookie';
import { isTotpChallenge } from './auth.service';
import { TotpService } from './totp.service';
import { AccountDeletionService } from './account-deletion.service';

class AuthDto {
  @ApiProperty({ format: 'email', example: 'trader@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 6, format: 'password' })
  @IsString()
  @MinLength(6)
  password!: string;

  /**
   * The name the user gave their assistant on the landing page, before this
   * account existed (`AI-PERSONA.md` §2). Optional and best-effort: it is
   * re-validated server-side, and a rejected name never fails the signup.
   * Ignored entirely on `login`.
   */
  @ApiProperty({ required: false, maxLength: 24, example: 'Nova' })
  @IsOptional()
  @IsString()
  aiPersonaName?: string;
}

/**
 * Registration. Separate from the login DTO because it asks for more: names,
 * a confirmed password and an explicit terms acceptance. The password policy is
 * at least 8 characters with a letter and a digit; login keeps accepting the
 * 6-character passwords older accounts were created with.
 */
class AcceptTermsDto {
  @ApiProperty({ description: 'Must be true: the person accepts the Terms of Service and the Privacy Policy.' })
  @Equals(true, { message: 'You must accept the Terms of Service and Privacy Policy.' })
  acceptTerms!: boolean;
}

class SignupDto {
  @ApiProperty({ format: 'email', example: 'trader@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'Asha' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  firstName!: string;

  @ApiProperty({ example: 'Rao' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  lastName!: string;

  @ApiProperty({ minLength: 8, format: 'password' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'password must contain at least one letter and one number' })
  password!: string;

  @ApiProperty({ format: 'password', description: 'Must equal `password`.' })
  @IsString()
  confirmPassword!: string;

  @ApiProperty({ description: 'Must be true: the user accepted the Terms of Service and Privacy Policy.' })
  @IsBoolean()
  @Equals(true, { message: 'You must accept the Terms of Service and Privacy Policy.' })
  acceptTerms!: boolean;

  @ApiProperty({ required: false, maxLength: 24, example: 'Nova' })
  @IsOptional()
  @IsString()
  aiPersonaName?: string;
}

class VerifyEmailDto {
  @ApiProperty({ description: 'The token from the verification link.' })
  @IsString()
  @MaxLength(200)
  token!: string;
}

class ResendVerificationDto {
  @ApiProperty({ format: 'email' })
  @IsEmail()
  email!: string;
}

class TotpCodeDto {
  @ApiProperty({ description: 'A 6-digit authenticator code, or a recovery code.' })
  @IsString()
  @MinLength(6)
  @MaxLength(32)
  code!: string;
}

class TotpChallengeDto extends TotpCodeDto {
  @ApiProperty({ description: 'The challenge from a first-factor sign-in that asked for a second step.' })
  @IsString()
  @MaxLength(2000)
  challenge!: string;
}

class DeleteAccountDto {
  @ApiProperty({ description: 'The email of this account, typed to confirm.' })
  @IsEmail()
  confirmEmail!: string;

  @ApiPropertyOptional({ format: 'password' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;

  @ApiPropertyOptional({ description: 'Required when two-factor authentication is on.' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  totp?: string;
}

class RefreshDto {
  @ApiProperty({ required: false, description: 'The refreshToken from a previous login, signup or refresh. Single use. A page whose token is in a cookie sends `X-Session` instead.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  refreshToken?: string;
}

class ForgotPasswordDto {
  @ApiProperty({ format: 'email' })
  @IsEmail()
  email!: string;
}

class ResetPasswordDto {
  @ApiProperty({ format: 'email' })
  @IsEmail()
  email!: string;

  @ApiProperty({ description: 'The one-time code emailed by POST /auth/password/forgot.' })
  @IsString()
  code!: string;

  @ApiProperty({ minLength: 8, format: 'password' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'password must contain at least one letter and one number' })
  newPassword!: string;
}

class UpdateProfileDto {
  @ApiProperty({ required: false, example: 'IN' })
  @IsOptional()
  @IsString()
  country?: string;

  @ApiProperty({ required: false, example: 'beginner' })
  @IsOptional()
  @IsString()
  experienceLevel?: string;

  @ApiProperty({ required: false, example: 'none' })
  @IsOptional()
  @IsString()
  optionsFamiliarity?: string;

  @ApiProperty({ required: false, example: 'Asha' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  firstName?: string;

  @ApiProperty({ required: false, example: 'Rao' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  lastName?: string;
}

class ChangePasswordDto {
  @ApiProperty({ format: 'password', description: 'The password the caller signs in with today.' })
  @IsString()
  currentPassword!: string;

  @ApiProperty({ minLength: 8, format: 'password' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'password must contain at least one letter and one number' })
  newPassword!: string;
}

class RevokeOtherSessionsDto {
  @ApiProperty({
    required: false,
    description:
      'The refreshToken of the session to KEEP. Omit to revoke every session, including this one.',
  })
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

class PreferenceDto {
  @ApiProperty({ type: 'object', additionalProperties: true, description: 'Arbitrary JSON stored against the preference key in the path.' })
  @IsObject()
  value!: Record<string, unknown>;
}

/** E.164: a leading +, a non-zero country digit, then 7–14 more. Enforced here
 *  rather than in OtpService so a malformed number is a 400 at the edge and
 *  never reaches the SMS provider (which bills per attempt). */
const E164 = /^\+[1-9]\d{7,14}$/;

class PhoneRequestDto {
  @ApiProperty({ description: 'E.164 format.', example: '+919876543210' })
  @IsString()
  @Matches(E164, { message: 'phone must be in E.164 format, e.g. +919876543210' })
  phone!: string;
}

class PhoneVerifyDto {
  @ApiProperty({ description: 'E.164 format.', example: '+919876543210' })
  @IsString()
  @Matches(E164, { message: 'phone must be in E.164 format, e.g. +919876543210' })
  phone!: string;

  @ApiProperty({ description: 'The 6-digit code sent by SMS.', example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

class LinkDto {
  @ApiProperty({ required: false, format: 'password', description: 'Needed when the account has a password.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;
}

class LinkPhoneCodeDto extends LinkDto {
  @ApiProperty({ description: 'E.164 format.', example: '+919876543210' })
  @IsString()
  @Matches(E164, { message: 'phone must be in E.164 format, e.g. +919876543210' })
  phone!: string;
}

class LinkPhoneDto extends LinkPhoneCodeDto {
  @ApiProperty({ description: 'The 6-digit code sent by SMS.', example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

function meta(req: any) {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  private readonly log = new Logger(AuthController.name);

  constructor(
    private readonly auth: AuthService,
    private readonly google: GoogleOauthService,
    private readonly links: SignInLinksService,
    private readonly totp: TotpService,
    private readonly deletion: AccountDeletionService,
  ) {}

  /** Hands a sign-in over: to a page as a cookie, to any other client in the answer. */
  private async hand<T extends { refreshToken: string; sessionId: string }>(req: any, res: any, signedIn: T, asCookie = pageSession(req) !== null) {
    if (!asCookie) return signedIn;
    const { refreshToken, ...rest } = signedIn;
    const others = sessionCookies(req).filter((c) => c.id !== rest.sessionId);
    for (const id of await this.auth.surplusSessions(others, SESSIONS_PER_BROWSER - 1)) {
      res.append('Set-Cookie', sessionCookie(req, id, null, 0));
    }
    res.append('Set-Cookie', sessionCookie(req, rest.sessionId, refreshToken, this.auth.refreshDays));
    return rest;
  }

  /** The session number a page speaks for. A page that has none must renew first. */
  private numberOf(req: any): string | undefined {
    const page = pageSession(req);
    if (page && !page.id) throw new BadRequestException('Unknown session');
    return page?.id ?? undefined;
  }

  /**
   * Which sign-in methods this deployment can actually offer.
   *
   * The landing page calls this on mount so the Social tab can say "not
   * available on this server" instead of rendering a button that 503s. Public
   * and deliberately uninformative beyond booleans — it reveals configuration,
   * not credentials.
   */
  @Get('methods')
  methods() {
    return {
      password: true,
      google: this.google.configured,
      phone: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM),
    };
  }

  /** Begin Google sign-in. Redirects the browser to Google's consent screen. */
  @Get('google')
  startGoogle(@Res() res: any) {
    const { url, rawState } = this.google.start();
    // A link that was begun and left must not catch this sign-in.
    res.append('Set-Cookie', clearSecureCookie(GOOGLE_LINK_COOKIE, '/'));
    // The raw state rides in an HttpOnly cookie; only its hash goes to Google.
    // Path is `/` because the browser reaches this route as `/api/auth/google`
    // behind the proxy, and a cookie limited to `/auth` never comes back to
    // `/api/auth/google/callback`. It is opaque, single use and lives ten minutes.
    res.append(
      'Set-Cookie',
      serializeSecureCookie({
        name: GOOGLE_STATE_COOKIE,
        value: rawState,
        maxAgeSeconds: GOOGLE_STATE_TTL_SECONDS,
        path: '/',
      }),
    );
    return res.redirect(url);
  }

  /**
   * Google's callback. Arrives as a top-level browser navigation, so it cannot
   * carry a bearer token and cannot return JSON the SPA would read. The token
   * goes into its cookie; the address carries only the session number, with
   * which the page asks for its first access token.
   */
  @Get('google/callback')
  async googleCallback(
    @Req() req: any,
    @Res() res: any,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ) {
    const frontend = this.google.frontendUrl;
    // Always clear the binding cookie, on every exit path — a state that
    // survives its flow is a credential with no expiry.
    res.setHeader('Set-Cookie', [clearSecureCookie(GOOGLE_STATE_COOKIE, '/'), clearSecureCookie(GOOGLE_LINK_COOKIE, '/')]);
    const ticket = readCookie(req.headers?.cookie, GOOGLE_LINK_COOKIE);

    // The page says the same for every reason; the reason itself is for the log.
    const fail = (reason: string) => {
      this.log.warn(`Google sign-in did not finish: ${reason}`);
      return res.redirect(ticket ? `${frontend}/settings/integrations?link=failed` : `${frontend}/auth/callback#failed=1`);
    };

    // The user pressed Cancel on the consent screen, or Google refused.
    if (error) return fail('Google sign-in was cancelled.');
    if (!code) return fail('Google sign-in failed.');

    const cookieState = readCookie(req.headers?.cookie, GOOGLE_STATE_COOKIE);
    if (!this.google.stateMatches(cookieState, state)) {
      return fail('Google sign-in could not be verified. Please try again.');
    }

    try {
      const profile = await this.google.exchange(code);
      // Somebody signed in asked to add Google. This never signs anybody in: a ticket
      // that does not hold is refused, not passed over.
      const linkFor = await this.links.readGoogleTicket(ticket, state!);
      if (linkFor) {
        await this.links.addGoogle(linkFor, profile, meta(req));
        return res.redirect(`${frontend}/settings/integrations?link=google`);
      }
      const tokens = await this.auth.loginWithGoogle(profile, meta(req));
      if (isTotpChallenge(tokens)) {
        return res.redirect(`${frontend}/login#totp=${encodeURIComponent(tokens.challenge)}`);
      }
      const { sessionId } = await this.hand(req, res, tokens, true);
      return res.redirect(`${frontend}/auth/callback#session=${sessionId}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google sign-in failed.';
      return fail(message);
    }
  }

  /** Phone sign-in step 1 — SMS a one-time code. */
  // Sends an SMS on every call — metered hardest of anything here.
  @Throttle(OTP_LIMIT)
  @Post('phone/request')
  requestPhoneCode(@Req() req: any, @Body() dto: PhoneRequestDto) {
    return this.auth.requestPhoneCode(dto.phone, meta(req));
  }

  /** Phone sign-in step 2 — verify the code. Signs in, or registers if new. */
  // Verifies a short numeric code: guessable by brute force if unmetered.
  @Throttle(AUTH_LIMIT)
  @Post('phone/verify')
  async verifyPhoneCode(@Req() req: any, @Res({ passthrough: true }) res: any, @Body() dto: PhoneVerifyDto) {
    const signedIn = await this.auth.verifyPhoneCode(dto.phone, dto.code, meta(req));
    if (isTotpChallenge(signedIn)) return signedIn;
    return this.hand(req, res, signedIn);
  }

  /** Create an account. Returns the same `{ accessToken, refreshToken, user }` as login. */
  // Unmetered signup is free unlimited row creation by any anonymous caller.
  @Throttle(AUTH_LIMIT)
  @Post('signup')
  async signup(@Req() req: any, @Res({ passthrough: true }) res: any, @Body() dto: SignupDto) {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match.');
    }
    const signedUp = await this.auth.signup(
      { email: dto.email, password: dto.password, firstName: dto.firstName, lastName: dto.lastName, acceptTerms: dto.acceptTerms },
      meta(req),
      dto.aiPersonaName,
    );
    return this.hand(req, res, signedUp);
  }

  /**
   * Redeem an email-verification link. Returns `{ status: 'verified' }` the
   * first time and `{ status: 'already_verified' }` on a repeat click; an
   * expired link is 410 and an unknown or replaced one is 400.
   */
  @Throttle(AUTH_LIMIT)
  @Post('verify-email')
  verifyEmail(@Req() req: any, @Body() dto: VerifyEmailDto) {
    return this.auth.verifyEmail(dto.token, meta(req));
  }

  /** Email a new verification link. Same response whether or not the address exists. */
  @Throttle(OTP_LIMIT)
  @Post('resend-verification')
  resendVerification(@Req() req: any, @Body() dto: ResendVerificationDto) {
    return this.auth.resendVerification(dto.email, meta(req));
  }

  /**
   * Exchange credentials for a token pair.
   *
   * `accessToken` is the bearer token every guarded route on this page wants —
   * paste it into **Authorize**, or use the login bar at the top to do both
   * steps at once. It expires in `ACCESS_TOKEN_TTL` (15 minutes by default).
   */
  // The online password-guessing boundary. bcrypt protects the stored hash;
  // only this protects the endpoint.
  @Throttle(AUTH_LIMIT)
  @Post('login')
  async login(@Req() req: any, @Res({ passthrough: true }) res: any, @Body() dto: AuthDto) {
    const signedIn = await this.auth.login(dto.email, dto.password, meta(req));
    if (isTotpChallenge(signedIn)) return signedIn;
    return this.hand(req, res, signedIn);
  }

  /** Second step after password, Google or phone, when authenticator 2FA is on. */
  @Throttle(AUTH_LIMIT)
  @Post('totp/challenge')
  async totpChallenge(@Req() req: any, @Res({ passthrough: true }) res: any, @Body() dto: TotpChallengeDto) {
    return this.hand(req, res, await this.auth.completeTotp(dto.challenge, dto.code, meta(req)));
  }

  /**
   * Trade a refresh token for a fresh pair once the access token expires.
   *
   * Single use: the presented token is revoked as it is redeemed, so store the
   * new `refreshToken` that comes back.
   *
   * A page sends its session number in `X-Session` and the token comes from the
   * cookie. A page that still holds a token of its own sends it once with
   * `X-Session: new` and gets the cookie in exchange.
   */
  @Post('refresh')
  async refresh(@Req() req: any, @Res({ passthrough: true }) res: any, @Body() dto: RefreshDto) {
    const id = pageSession(req)?.id;
    const token = id ? sessionCookies(req).find((c) => c.id === id)?.token : dto.refreshToken;
    if (!token) throw new UnauthorizedException('Invalid refresh token');
    // A tab on the old version, whose person moved to a cookie in another tab. It
    // takes "unavailable" as "still signed in"; a reload lets it join that session.
    if (!id && token.startsWith('session:')) throw new ServiceUnavailableException('Reload this page');
    return this.hand(req, res, await this.auth.refresh(token, meta(req)));
  }

  /** Password reset step 1 — email a one-time code. Public and enumeration-safe. */
  // Sends mail on every call: unmetered, it is a free spam cannon aimed at
  // arbitrary addresses and at this deployment's sender reputation.
  @Throttle(OTP_LIMIT)
  @Post('password/forgot')
  forgotPassword(@Req() req: any, @Body() dto: ForgotPasswordDto) {
    return this.auth.requestPasswordReset(dto.email, meta(req));
  }

  /** Password reset step 2 — verify the code and set the new password. Public. */
  // A short reset code is only single-use if it cannot be enumerated first.
  @Throttle(AUTH_LIMIT)
  @Post('password/reset')
  resetPassword(@Req() req: any, @Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto.email, dto.code, dto.newPassword, meta(req));
  }

  /** End this sign-in (`X-Session`), the one of the token in the body, or with neither every one the caller holds. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Post('logout')
  logout(@Req() req: any, @Res({ passthrough: true }) res: any, @Body() dto: RefreshDto) {
    const id = this.numberOf(req);
    if (id) res.append('Set-Cookie', sessionCookie(req, id, null, 0));
    return this.auth.logout(req.user.sub, dto?.refreshToken, meta(req), id);
  }

  /** The signed-in user's profile. Handy for checking a token is live. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Get('me')
  me(@Req() req: any) { return this.auth.me(req.user.sub); }

  /** Update the caller's onboarding profile fields. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Patch('me')
  updateMe(@Req() req: any, @Body() dto: UpdateProfileDto) { return this.auth.updateMe(req.user.sub, dto, meta(req)); }

  /** Accept the Terms and the Privacy Policy, for accounts made with Google or a phone number. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @HttpCode(200)
  @Post('terms/accept')
  acceptTerms(@Req() req: any, @Body() _dto: AcceptTermsDto) { return this.auth.acceptTerms(req.user.sub, meta(req)); }

  /** Every stored preference for the caller. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Get('preferences')
  preferences(@Req() req: any) { return this.auth.listPreferences(req.user.sub); }

  /** Upsert one preference by key. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Post('preferences/:key')
  setPreference(@Req() req: any, @Param('key') key: string, @Body() dto: PreferenceDto) {
    return this.auth.setPreference(req.user.sub, key, dto.value, meta(req));
  }

  /**
   * Change the caller's password from inside a live session.
   *
   * Throttled on the same bucket as login and reset: it takes a password as
   * input and answers whether it was right, so it is a guessing oracle for
   * anyone who has stolen an access token but not the password.
   */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @Post('password/change')
  changePassword(@Req() req: any, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(req.user.sub, dto.currentPassword, dto.newPassword, meta(req), pageSession(req)?.id ?? undefined);
  }

  /**
   * The caller's live sessions, always scoped to the token's subject. No row is
   * flagged `current`: that takes the refresh token, which has no place in an
   * address. Kept for clients that have not moved to `sessions/list` yet.
   */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Get('sessions')
  sessions(@Req() req: any) {
    return this.auth.listSessions(req.user.sub);
  }

  /** The same list, with the caller's own session flagged `current`. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @HttpCode(200)
  @Post('sessions/list')
  sessionsWithCurrent(@Req() req: any, @Body() dto: RevokeOtherSessionsDto) {
    return this.auth.listSessions(req.user.sub, dto?.refreshToken, this.numberOf(req));
  }

  /** Sign out everywhere else, keeping the caller's own session. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Post('sessions/revoke-others')
  revokeOtherSessions(@Req() req: any, @Body() dto: RevokeOtherSessionsDto) {
    return this.auth.revokeOtherSessions(req.user.sub, dto?.refreshToken, meta(req), this.numberOf(req));
  }

  // ------------------------------------------------------ Google and phone

  /** Which ways to sign in this account has. The number is shown in part. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Get('links')
  signInLinks(@Req() req: any) {
    return this.links.list(req.user.sub);
  }

  /** Begin adding Google. Answers the address of Google's page; the way back is `google/callback`. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @HttpCode(200)
  @Post('links/google')
  async linkGoogle(@Req() req: any, @Res({ passthrough: true }) res: any, @Body() dto: LinkDto) {
    const user = await this.links.proveToAdd(req.user.sub, dto.password);
    const { url, rawState } = this.google.start();
    const cookie = (name: string, value: string) => res.append('Set-Cookie', serializeSecureCookie({ name, value, maxAgeSeconds: GOOGLE_STATE_TTL_SECONDS, path: '/' }));
    cookie(GOOGLE_STATE_COOKIE, rawState);
    cookie(GOOGLE_LINK_COOKIE, this.links.googleTicket(user, new URL(url).searchParams.get('state')!));
    return { url };
  }

  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @Delete('links/google')
  async unlinkGoogle(@Req() req: any, @Body() dto: LinkDto) {
    await this.links.prove(req.user.sub, dto.password);
    await this.links.remove(req.user.sub, 'google', meta(req));
    return this.links.list(req.user.sub);
  }

  /** Send a code to the number that is to be added. */
  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(OTP_LIMIT)
  @HttpCode(200)
  @Post('links/phone/request')
  async linkPhoneCode(@Req() req: any, @Body() dto: LinkPhoneCodeDto) {
    await this.links.proveToAdd(req.user.sub, dto.password);
    return this.auth.requestPhoneCode(dto.phone, meta(req));
  }

  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @HttpCode(200)
  @Post('links/phone')
  async linkPhone(@Req() req: any, @Body() dto: LinkPhoneDto) {
    await this.links.proveToAdd(req.user.sub, dto.password);
    await this.links.addPhone(req.user.sub, dto.phone, dto.code, meta(req));
    return this.links.list(req.user.sub);
  }

  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @Delete('links/phone')
  async unlinkPhone(@Req() req: any, @Body() dto: LinkDto) {
    await this.links.prove(req.user.sub, dto.password);
    await this.links.remove(req.user.sub, 'phone', meta(req));
    return this.links.list(req.user.sub);
  }

  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Get('totp')
  totpStatus(@Req() req: any) {
    return this.totp.status(req.user.sub);
  }

  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @Post('totp/begin')
  async totpBegin(@Req() req: any) {
    const me = await this.auth.me(req.user.sub);
    return this.totp.begin(req.user.sub, me.email);
  }

  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @Post('totp/confirm')
  totpConfirm(@Req() req: any, @Body() dto: TotpCodeDto) {
    return this.totp.confirm(req.user.sub, dto.code);
  }

  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @Post('totp/disable')
  totpDisable(@Req() req: any, @Body() dto: TotpCodeDto) {
    return this.totp.disable(req.user.sub, dto.code);
  }

  @ApiBearerAuth(SECURITY.bearer)
  @UseGuards(AuthGuard)
  @Throttle(AUTH_LIMIT)
  @Post('account/delete')
  deleteAccount(@Req() req: any, @Body() dto: DeleteAccountDto) {
    return this.deletion.deleteAccount(req.user.sub, dto);
  }
}
