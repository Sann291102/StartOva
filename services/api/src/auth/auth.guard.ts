import { CanActivate, ExecutionContext, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AccountStateService, type TokenClaims } from '../common/account-state.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    /** Always there in the app (`CommonModule` is global); left out by tests of the token alone. */
    @Optional() private readonly accounts?: AccountStateService,
  ) {}

  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException('Missing bearer token');
    let claims: TokenClaims & { kind?: string };
    try {
      claims = this.jwt.verify(token);
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
    // A TOTP challenge is not a session. It must not open any guarded route.
    if (claims.kind) throw new UnauthorizedException('Invalid token');
    req.user = claims;
    if (!this.accounts) return true;
    // A suspended account, or a password changed since: the token is genuine and still over.
    return this.accounts.accepts(claims).then((ok) => {
      if (!ok) throw new UnauthorizedException('Invalid token');
      return true;
    });
  }
}
