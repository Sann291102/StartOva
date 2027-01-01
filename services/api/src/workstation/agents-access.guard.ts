import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { AGENTS_TEXT } from './intelligence-access';
import { IntelligenceAccessService } from './intelligence-access.service';

/**
 * Stands after IntelligenceAccessGuard on every route that tells what the
 * agents did: they open from Gold up. The rest of Intelligence does not ask it.
 */
@Injectable()
export class AgentsAccessGuard implements CanActivate {
  constructor(private readonly access: IntelligenceAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const userId: string | undefined = context.switchToHttp().getRequest().user?.sub;
    if (!userId) throw new UnauthorizedException('Intelligence access requires an authenticated user');
    if (!(await this.access.decide(userId)).agents) {
      throw new ForbiddenException({ message: 'The agents are not open for this account', reason: 'gold_required', detail: AGENTS_TEXT });
    }
    return true;
  }
}
