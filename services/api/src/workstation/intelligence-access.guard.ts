import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ACCESS_TEXT } from './intelligence-access';
import { IntelligenceAccessService } from './intelligence-access.service';

/**
 * Gates every `/workstation/*` data route (M5 phase 3). Runs after AuthGuard
 * and asks IntelligenceAccessService, which decides from the verified JWT's
 * user id only. With the add-on gate off this is exactly the old rule (the
 * `sentinel` capability), plus any admin grant or revoke.
 */
@Injectable()
export class IntelligenceAccessGuard implements CanActivate {
  constructor(private readonly access: IntelligenceAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const userId: string | undefined = req.user?.sub;
    if (!userId) throw new UnauthorizedException('Intelligence access requires an authenticated user');
    const decision = await this.access.decide(userId);
    if (!decision.allowed) {
      throw new ForbiddenException({ message: 'No access to StartOva Intelligence', reason: decision.reason, detail: ACCESS_TEXT[decision.reason] });
    }
    return true;
  }
}
