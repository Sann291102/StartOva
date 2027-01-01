import 'reflect-metadata';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Who stands at the door of every route, read from the code itself. A new route without a guard fails here until it is
 * written into one of these lists, so nothing becomes public by being forgotten.
 */

/** Open to anybody on purpose: before sign-in, health, and data without a person in it. */
const PUBLIC = [
  'GET /payments/catalog',
  'GET /ai/persona/suggestions', 'GET /auth/google', 'GET /auth/google/callback', 'GET /auth/methods',
  'GET /broker/dhan/callback', 'GET /crypto/candles/:symbol', 'GET /crypto/fx', 'GET /crypto/quotes',
  'GET /entitlements/plans', 'GET /forex/candles', 'GET /forex/quotes', 'GET /health',
  'GET /live', 'GET /news', 'GET /nse/breadth', 'GET /nse/datasets',
  'GET /nse/events', 'GET /nse/fii-dii', 'GET /nse/fii-dii/history', 'GET /nse/market-status', 'GET /nse/participant-oi',
  'GET /pricing', 'GET /ready', 'GET /universe/facets', 'GET /universe/ref/:ref',
  'GET /universe/search', 'GET /universe/stats', 'GET /us-stocks/candles', 'GET /us-stocks/quotes',
  'POST /ai/persona/validate', 'POST /auth/login', 'POST /auth/password/forgot', 'POST /auth/password/reset',
  'POST /auth/phone/request', 'POST /auth/phone/verify', 'POST /auth/refresh', 'POST /auth/resend-verification',
  'POST /auth/signup', 'POST /auth/totp/challenge', 'POST /auth/verify-email',
];
/** No guard, but the first thing the handler does is check a service token or a signature (tested in their own suites). */
const SERVICE_TOKEN = [
  // Stripe signs what it sends.
  'POST /stripe/webhook',
  'POST /internal/sentinel-py/notify', 'POST /internal/telemetry/ingest',
];
/** The console's key alone: signing an operator in, and server-side tools that have no person. */
const KEY_ONLY = [
  'GET /admin/operator/status', 'GET /broker/dhan/admin/credentials', 'GET /entitlements/admin/users/:userId/capabilities', 'POST /admin/operator/login',
  'POST /admin/operator/verify', 'POST /broker/dhan/admin/feed-default/:userId', 'POST /entitlements/admin/overrides', 'POST /entitlements/admin/subscriptions',
  'POST /entitlements/admin/subscriptions/:id/cancel',
];
/** A person's own AI program: a switch stands in front. The two cards are public; for its keys and `/mcp` the handler itself looks at a code or a key (agent-connect suites). */
const OWN_AGENT = ['ALL /mcp', 'POST /agents/revoke', 'POST /agents/token'];
const CARDS = ['GET /.well-known/oauth-authorization-server', 'GET /.well-known/oauth-protected-resource,oauth-protected-resource/mcp'];
const PERSON = ['AuthGuard', 'AdminAccessGuard', 'ControlGuard'];

const SRC = join(__dirname, '..');
const routes: Array<{ name: string; guards: string[] }> = [];

beforeAll(async () => {
  vi.stubEnv('ADMIN_API_TOKEN', 'operator-token-long-enough-to-be-accepted-xxxx');
  for (const file of (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && readFileSync(join(SRC, f), 'utf8').includes('@Controller('))) {
    for (const controller of Object.values((await import(join(SRC, file))) as Record<string, unknown>)) {
      const base = typeof controller === 'function' ? Reflect.getMetadata(PATH_METADATA, controller) : undefined;
      if (typeof base !== 'string') continue;
      const prototype = (controller as { prototype: Record<string, unknown> }).prototype;
      for (const key of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[key];
        if (key === 'constructor' || typeof handler !== 'function' || Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
        const of = (target: object) => ((Reflect.getMetadata(GUARDS_METADATA, target) ?? []) as Array<{ name: string }>).map((g) => g.name);
        const path = [base, Reflect.getMetadata(PATH_METADATA, handler) as string].join('/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
        routes.push({ name: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod]} /${path}`, guards: [...of(controller as object), ...of(handler)] });
      }
    }
  }
}, 120_000);
afterAll(() => { vi.unstubAllEnvs(); });

const named = (test: (guards: string[]) => boolean) => routes.filter((r) => test(r.guards)).map((r) => r.name).sort();

describe('the door of every route', () => {
  it('finds the routes', () => { expect(routes.length).toBeGreaterThan(400); });
  it('has no route open to everybody that is not on the list', () => { expect(named((g) => g.length === 0)).toEqual([...PUBLIC, ...SERVICE_TOKEN].sort()); });
  it('asks who the person or operator is on all others', () => { expect(named((g) => g.length > 0 && !g.some((x) => PERSON.includes(x)))).toEqual([...KEY_ONLY, ...OWN_AGENT, ...CARDS].sort()); });
  it('never leaves an address with "admin" to a customer session', () => {
    // The three learning routes ask for the admin right inside the handler.
    expect(named((g) => g.length > 0 && !g.some((x) => x.startsWith('Admin'))).filter((n) => /admin/.test(n))).toEqual(['GET /learning/admin/stats', 'POST /learning/admin/refresh', 'POST /learning/admin/regenerate']);
  });
});
