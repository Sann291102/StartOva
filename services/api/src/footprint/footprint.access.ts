import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { IntelligenceAccessService } from '../workstation/intelligence-access.service';
import { marketDisplayEnabled } from '../workstation/market-intel.service';

/**
 * Who may open the footprint: everyone who has StartOva Intelligence, whenever they
 * bought it. It is part of that subscription, so it has no list, plan or price of its
 * own, and the decision is the one every other Intelligence screen uses.
 *
 * `display`: this server may not show market data. `off`: it records no footprint, so
 * there is no view to open; said by the access route only, see the controller.
 */
export type FootprintAccess = { available: true } | { available: false; reason: 'subscription' | 'display' | 'off' };

export function decideFootprint(facts: { subscribed: boolean; display: boolean }): FootprintAccess {
  if (!facts.subscribed) return { available: false, reason: 'subscription' };
  if (!facts.display) return { available: false, reason: 'display' };
  return { available: true };
}

@Injectable()
export class FootprintAccessService {
  constructor(private readonly intelligence: IntelligenceAccessService) {}

  async decide(userId: string): Promise<FootprintAccess> {
    return decideFootprint({ subscribed: (await this.intelligence.decide(userId)).allowed, display: marketDisplayEnabled() });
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
