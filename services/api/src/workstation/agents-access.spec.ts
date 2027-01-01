import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { InstitutionalController } from '../institutional/institutional.controller';
import { AgentsAccessGuard } from './agents-access.guard';
import { AGENTS_TEXT, decideAgents } from './intelligence-access';
import { IntelligenceAccessService } from './intelligence-access.service';
import { WorkstationController } from './workstation.controller';

/** The agents open from Gold up (owner decision 2027-01-01), and for everybody who had them before. */

describe('who sees the agents', () => {
  it.each([
    ['Basic', { allowed: true, reason: 'addon_plan' }, { agentsPlan: false, sentinelOverride: false }, false],
    ['Gold', { allowed: true, reason: 'addon_plan' }, { agentsPlan: true, sentinelOverride: false }, true],
    ['admin grant', { allowed: true, reason: 'admin_grant' }, { agentsPlan: false, sentinelOverride: false }, true],
    ['older admin grant', { allowed: true, reason: 'sentinel' }, { agentsPlan: false, sentinelOverride: true }, true],
    ['withdrawn by an admin', { allowed: false, reason: 'admin_revoked' }, { agentsPlan: true, sentinelOverride: false }, false],
  ] as const)('%s', (_name, decision, facts, want) => expect(decideAgents(decision, facts)).toBe(want));

  const service = (held: Record<string, string>, override: { granted: boolean } | null = null) =>
    new IntelligenceAccessService(
      { entitlementOverride: { findFirst: async () => (override ? { ...override, expiresAt: null } : null) } } as never,
      { check: async (_u: string, capability: string) => ({ allowed: capability in held, reason: held[capability] ?? 'plan_lacks_capability' }) } as never,
    );
  const plan = (...capabilities: string[]) => Object.fromEntries(capabilities.map((c) => [c, 'plan_grant']));

  it('is part of the one access answer', async () => {
    expect(await service(plan('sentinel', 'intelligence_addon')).decide('u')).toMatchObject({ allowed: true, agents: false });
    expect(await service(plan('sentinel', 'intelligence_addon', 'intelligence_agents')).decide('u')).toMatchObject({ allowed: true, agents: true });
    expect(await service({ sentinel: 'override' }).decide('u')).toMatchObject({ allowed: true, agents: true });
    expect(await service({}, { granted: true }).decide('u')).toMatchObject({ allowed: true, agents: true });
    expect(await service(plan('intelligence_agents'), { granted: false }).decide('u')).toMatchObject({ allowed: false, agents: false });
    expect(await service({}).decide('u')).toMatchObject({ allowed: false, agents: false });
  });
});

describe('AgentsAccessGuard', () => {
  const context = { switchToHttp: () => ({ getRequest: () => ({ user: { sub: 'u' } }) }) } as unknown as ExecutionContext;
  const guard = (agents: boolean) => new AgentsAccessGuard({ decide: async () => ({ allowed: true, agents }) } as never);

  it('lets Gold in and tells Basic which plan it is', async () => {
    expect(await guard(true).canActivate(context)).toBe(true);
    const refused = await guard(false).canActivate(context).catch((e) => e);
    expect(refused).toBeInstanceOf(ForbiddenException);
    expect(refused.getResponse()).toMatchObject({ reason: 'gold_required', detail: AGENTS_TEXT });
  });

  const guarded = (target: object) => ((Reflect.getMetadata(GUARDS_METADATA, target) as unknown[] | undefined) ?? []).includes(AgentsAccessGuard);

  it('stands on every route that tells what the agents did, and on no other', () => {
    const routes = Object.getOwnPropertyNames(WorkstationController.prototype).filter((n) => n !== 'constructor');
    const closed = routes.filter((n) => guarded((WorkstationController.prototype as unknown as Record<string, object>)[n]!));
    expect(closed.sort()).toEqual(['activity', 'agentDetail', 'agents', 'core', 'decisions']);
    expect(guarded(WorkstationController)).toBe(false);
    expect(guarded(InstitutionalController)).toBe(true);
  });
});
