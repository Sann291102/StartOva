import { CanActivate, GoneException, Injectable } from '@nestjs/common';

/**
 * PR D (owner decision 2026-12-21): the customer AI Sentinel workspace is
 * retired. Its watched symbols were carried into StartOva Intelligence as pins
 * (`scripts/sentinel-carry-over.ts`); everything else (watches' levels and
 * state, journal, strategies, per-user observations) stays in its rows,
 * untouched, and customers no longer see it.
 *
 * `SENTINEL_CUSTOMER_SURFACE=on` is the rollback: the customer routes answer
 * again and sentinel-py's watch sweep runs again. Anything else (unset
 * included) means retired. The same switch is read by
 * `services/sentinel-py/app/watch/poller.py`.
 *
 * Retirement covers only the customer routes. The `sentinel` entitlement,
 * which decides StartOva Intelligence access, the Sentinel agents on the
 * Intelligence roster and Sentinel's admin-only paper execution are not
 * affected.
 */
export function sentinelCustomerRetired(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.SENTINEL_CUSTOMER_SURFACE ?? '').trim().toLowerCase() !== 'on';
}

export const SENTINEL_RETIRED_MESSAGE = 'AI Sentinel has moved into StartOva Intelligence.';

/**
 * Sits after `AuthGuard` (a signed-out caller still gets 401, so the route's
 * existence says nothing new) and before `CapabilityGuard` (no quota is spent
 * and no upgrade prompt is shown for a retired feature).
 */
@Injectable()
export class SentinelRetiredGuard implements CanActivate {
  canActivate(): boolean {
    if (sentinelCustomerRetired()) {
      throw new GoneException({ statusCode: 410, error: 'Gone', message: SENTINEL_RETIRED_MESSAGE, movedTo: '/intelligence' });
    }
    return true;
  }
}
