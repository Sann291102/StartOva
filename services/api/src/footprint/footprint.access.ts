import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { IntelligenceAccessService } from '../workstation/intelligence-access.service';
import { marketDisplayEnabled } from '../workstation/market-intel.service';

/**
 * Who may open the footprint, besides the subscription.
 *
 * Its data has no display licence yet, so it is open to named internal accounts
 * only: `FOOTPRINT_INTERNAL_USERS`, a comma-separated list of email addresses.
 * Empty (the default) is closed for everyone. The address must be verified, or
 * anybody could sign up with it. This only ever narrows: an internal account
 * without StartOva Intelligence is refused like any other.
 */
export function internalUsers(env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  return new Set((env.FOOTPRINT_INTERNAL_USERS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
}

export type FootprintAccess = { available: true } | { available: false; reason: 'subscription' | 'not_open' };

export function decideFootprint(facts: { subscribed: boolean; email: string; verified: boolean; display: boolean }, internal: ReadonlySet<string>): FootprintAccess {
  if (!facts.subscribed) return { available: false, reason: 'subscription' };
  if (!facts.display || !facts.verified || !internal.has(facts.email.toLowerCase())) return { available: false, reason: 'not_open' };
  return { available: true };
}

@Injectable()
export class FootprintAccessService {
  constructor(private readonly prisma: PrismaService, private readonly intelligence: IntelligenceAccessService) {}

  async decide(userId: string): Promise<FootprintAccess> {
    const [{ allowed }, user] = await Promise.all([this.intelligence.decide(userId), this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } })]);
    return decideFootprint({ subscribed: allowed, email: user?.email ?? '', verified: !!user?.emailVerifiedAt, display: marketDisplayEnabled() }, internalUsers());
  }
}

/** Runs after AuthGuard and IntelligenceAccessGuard, on every footprint data route. */
@Injectable()
export class FootprintGuard implements CanActivate {
  constructor(private readonly access: FootprintAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const userId: string | undefined = context.switchToHttp().getRequest().user?.sub;
    const decision = userId ? await this.access.decide(userId) : { available: false as const, reason: 'subscription' as const };
    if (!decision.available) throw new ForbiddenException({ message: 'The footprint is not open for this account', reason: decision.reason });
    return true;
  }
}
