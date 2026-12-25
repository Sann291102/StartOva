import 'reflect-metadata';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ForbiddenException, RequestMethod, type CallHandler, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { lastValueFrom, of, throwError } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AdminAccessGuard } from '../admin-access.guard';
import type { AdminGuard } from '../admin.guard';
import type { PrismaService } from '../../prisma/prisma.service';
import { AdminActionInterceptor } from './admin-action.interceptor';
import type { OperatorService } from './operator.service';
import { OPERATOR_RIGHTS, OPERATOR_ROLES, READ_KEY, REASON_KEY, RIGHT_KEY, mayDo, type OperatorRight, type ReasonRule } from './operator-rights';

/** Every route behind the console's guard, read from the code itself: a new one is in this test without anybody adding it. */
const SRC = join(__dirname, '../..');
interface AdminRoute { name: string; write: boolean; handler: (...a: never[]) => unknown; controller: new (...a: never[]) => unknown; right?: OperatorRight }

async function adminRoutes(): Promise<AdminRoute[]> {
  const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith('.controller.ts')).filter((f) => readFileSync(join(SRC, f), 'utf8').includes('AdminAccessGuard'));
  const routes: AdminRoute[] = [];
  for (const file of files) {
    for (const controller of Object.values((await import(join(SRC, file))) as Record<string, unknown>)) {
      const base = typeof controller === 'function' ? Reflect.getMetadata(PATH_METADATA, controller) : undefined;
      if (typeof base !== 'string') continue;
      const guarded = (target: object) => ((Reflect.getMetadata(GUARDS_METADATA, target) ?? []) as unknown[]).includes(AdminAccessGuard);
      const prototype = (controller as { prototype: Record<string, unknown> }).prototype;
      for (const key of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[key];
        if (key === 'constructor' || typeof handler !== 'function' || Reflect.getMetadata(PATH_METADATA, handler) === undefined || !(guarded(controller as object) || guarded(handler))) continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod;
        routes.push({
          name: `${RequestMethod[method]} /${[base, Reflect.getMetadata(PATH_METADATA, handler)].join('/').replace(/\/+$/, '').replace(/\/+/g, '/')}`,
          write: method !== RequestMethod.GET,
          handler: handler as AdminRoute['handler'],
          controller: controller as AdminRoute['controller'],
          right: Reflect.getMetadata(RIGHT_KEY, handler) ?? Reflect.getMetadata(RIGHT_KEY, controller as object),
        });
      }
    }
  }
  return routes;
}

let routes: AdminRoute[];
beforeAll(async () => {
  vi.stubEnv('ADMIN_API_TOKEN', 'operator-token-long-enough-to-be-accepted-xxxx');
  routes = await adminRoutes();
}, 120_000);
afterAll(() => { vi.unstubAllEnvs(); });

const contextOf = (route: AdminRoute, req: object) => ({ getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }), getHandler: () => route.handler, getClass: () => route.controller }) as unknown as ExecutionContext;

describe('what each operator role may do', () => {
  it('finds the routes of the console, and each names its right', () => {
    expect(routes.length).toBeGreaterThan(110);
    expect(routes.filter((r) => !r.right).map((r) => r.name)).toEqual([]);
  });

  it('the guard lets every role through where the list says so, and nowhere else', async () => {
    for (const role of [...OPERATOR_ROLES, 'cleaner', '']) {
      const guard = new AdminAccessGuard({} as AdminGuard, { verifyAssertion: async () => ({ ok: true, operator: { id: 'op', email: 'op@example.com', name: null, role } }), touch: () => undefined } as unknown as OperatorService);
      for (const route of routes) {
        const req = { headers: { 'x-admin-token': process.env.ADMIN_API_TOKEN, 'x-operator-assertion': 'signed' } };
        const allowed = await guard.canActivate(contextOf(route, req)).catch((err: unknown) => { expect(err, route.name).toBeInstanceOf(ForbiddenException); return false; });
        expect(allowed, `${role || '(none)'}: ${route.name}`).toBe((OPERATOR_ROLES as readonly string[]).includes(role) && (OPERATOR_RIGHTS[route.right!] as readonly string[]).includes(role));
      }
    }
  });

  it('a route without a right is the owner’s alone', () => {
    expect(OPERATOR_ROLES.filter((role) => mayDo(role, undefined))).toEqual(['owner']);
  });

  it('keeps what matters most with the owner', () => {
    const only = (role: string) => routes.filter((r) => mayDo(role, r.right)).map((r) => r.name);
    const owners = ['POST /admin/users/set-admin', 'POST /admin/users/suspend', 'POST /admin/operators/:id/role', 'POST /admin/intelligence-access/grant', 'POST /admin/execution/profiles/:id/enabled', 'POST /admin/execution/accounts/:userId/agent-trading', 'POST /admin/execution/learning/improvements/:id/promote'];
    for (const role of ['support', 'billing', 'agents']) for (const name of owners) expect(only(role), role).not.toContain(name);
    for (const name of owners) expect(only('owner')).toContain(name);
    expect(only('agents')).toEqual(expect.arrayContaining(['POST /admin/execution/halt', 'POST /admin/execution/flatten']));
    expect(only('agents')).not.toContain('GET /admin/customers/:id');
    expect(only('support')).not.toContain('POST /admin/billing/orders/:id/refund');
    // Who asked for what, with addresses, and what customers trade.
    for (const role of ['billing', 'agents']) expect(only(role), role).not.toContain('GET /admin/api-calls');
    for (const role of ['support', 'billing', 'agents']) expect(only(role), role).not.toContain('GET /admin/trades');
  });
});

describe('every admin write is recorded, with a reason', () => {
  /** These say in the code that they need none, or not always. Adding one is a decision, so it is listed here too. */
  const WITHOUT = ['POST /admin/billing/webhooks/:eventId/retry', 'POST /admin/cognition/run', 'POST /admin/email-templates/:key/test-send', 'POST /admin/execution/halt', 'POST /admin/execution/learning/run', 'POST /admin/execution/learning/validate', 'POST /admin/execution/profiles/:id/run', 'POST /admin/learning-quality/:templateId/seen', 'POST /admin/me/end-session', 'POST /admin/notebook/reconcile', 'POST /admin/notebook/refresh', 'POST /admin/notifications/cleanup', 'POST /admin/session/run'];
  const READS = ['POST /admin/email-templates/:key/preview'];
  const actor = { id: 'operator:op', email: 'op@example.com', role: 'owner' };
  const db = () => {
    const calls: string[] = [];
    const create = vi.fn(async (_: { data: { metadata: Record<string, unknown> } }) => { calls.push('written'); return { id: 'row' }; });
    const update = vi.fn(async (_: { data: { metadata: Record<string, unknown> } }) => ({}));
    return { calls, create, update, it: new AdminActionInterceptor({ auditEvent: { create, update } } as unknown as PrismaService) };
  };
  const request = (body: object) => ({ method: 'POST', route: { path: '/admin/x' }, params: { id: '7' }, body, headers: {}, adminActor: actor });

  it('lists the ones that need no reason, and no other', () => {
    const writes = routes.filter((r) => r.write);
    expect(writes.filter((r) => Reflect.getMetadata(REASON_KEY, r.handler)).map((r) => r.name).sort()).toEqual(WITHOUT);
    expect(writes.filter((r) => Reflect.getMetadata(READ_KEY, r.handler)).map((r) => r.name)).toEqual(READS);
  });

  it('no reason, no action: on every other write', () => {
    const rest = routes.filter((r) => r.write && !WITHOUT.includes(r.name) && !READS.includes(r.name));
    expect(rest.length).toBeGreaterThan(15);
    for (const route of rest) {
      const { it: interceptor, create } = db();
      const handle = vi.fn(() => of({}));
      for (const body of [{}, { reason: '    ' }, { reason: 'why' }, { reason: 7 }]) expect(() => interceptor.intercept(contextOf(route, request(body)), { handle } as CallHandler), route.name).toThrow(BadRequestException);
      expect(handle).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    }
  });

  it('stopping needs no words, starting again does', () => {
    const halt = Reflect.getMetadata(REASON_KEY, routes.find((r) => r.name === 'POST /admin/execution/halt')!.handler) as ReasonRule;
    expect([halt({ halted: true }), halt({ halted: false }), halt({})]).toEqual([false, true, true]);
  });

  const refund = () => routes.find((r) => r.name === 'POST /admin/billing/orders/:id/refund')!;

  it('writes who, what and why before anything happens, and how it ended after', async () => {
    const { it: interceptor, create, update, calls } = db();
    const handle = () => { calls.push('done'); return of({ refundId: 're_1', amount: 500, clientSecret: 'x' }); };
    await lastValueFrom(interceptor.intercept(contextOf(refund(), request({ amountMinor: 500, reason: ' Paid twice ', password: 'never' })), { handle }));
    expect(calls).toEqual(['written', 'done']);
    expect(create.mock.calls[0]![0].data.metadata).toMatchObject({ action: 'POST /admin/x', operatorId: 'operator:op', operatorEmail: 'op@example.com', role: 'owner', reason: 'Paid twice', asked: { id: '7', amountMinor: 500 }, result: 'started' });
    expect(update.mock.calls[0]![0].data.metadata).toMatchObject({ result: 'done', answer: { refundId: 're_1', amount: 500 } });
    expect(JSON.stringify([create.mock.calls, update.mock.calls])).not.toMatch(/never|clientSecret/);
  });

  it('names who the route names, whatever the body says, and the browser behind the console', async () => {
    const { it: interceptor, create } = db();
    await lastValueFrom(interceptor.intercept(contextOf(refund(), { ...request({ id: 'somebody-else', reason: 'Paid twice' }), ip: '10.0.0.1', adminClient: { ip: '192.0.2.7', agent: 'Chrome' } }), { handle: () => of({}) }));
    expect(create.mock.calls[0]![0].data).toMatchObject({ ip: '192.0.2.7', userAgent: 'Chrome', metadata: { asked: { id: '7' } } });
  });

  it('says that it was refused, and passes the refusal on', async () => {
    const { it: interceptor, update } = db();
    await expect(lastValueFrom(interceptor.intercept(contextOf(refund(), request({ reason: 'Paid twice' })), { handle: () => throwError(() => new BadRequestException('Already refunded.')) }))).rejects.toThrow('Already refunded.');
    expect(update.mock.calls[0]![0].data.metadata).toMatchObject({ result: 'refused', refusal: 'Already refunded.' });
  });

  it('does nothing at all when it cannot be written down', async () => {
    const { it: interceptor, create } = db();
    create.mockRejectedValueOnce(new Error('database away'));
    const handle = vi.fn(() => of({}));
    await expect(lastValueFrom(interceptor.intercept(contextOf(refund(), request({ reason: 'Paid twice' })), { handle }))).rejects.toThrow('database away');
    expect(handle).not.toHaveBeenCalled();
  });
});
