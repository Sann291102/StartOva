import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_PLACES, placeOf } from '@/console/nav';
import { auditDetail, auditWhat, auditWho, eventName, long, money, when } from '@/console/words';
import { isAllowedAdminRoute } from './adminProxyRoutes';
import { isValidSessionValue, lockedOperator, readSessionValue, sealSession } from './operatorSession';

const operator = { id: 'op', email: 'op@example.com', name: null };

describe('a locked console', () => {
  beforeEach(() => vi.stubEnv('ADMIN_SESSION_SECRET', 'a-test-only-secret-with-more-than-32-characters'));
  afterEach(() => vi.unstubAllEnvs());

  it('knows who locked it, holds nothing that opens the server, and is no session', async () => {
    const locked = await sealSession('signed-assertion', operator, true);
    expect(await lockedOperator(locked)).toEqual(operator);
    expect((await readSessionValue(locked))!.assertion).toBe('');
    expect(await isValidSessionValue(locked)).toBe(false);
  });
  it('an open session is not locked', async () => {
    const open = await sealSession('signed-assertion', operator);
    expect(await isValidSessionValue(open)).toBe(true);
    expect(await lockedOperator(open)).toBeNull();
    expect(await lockedOperator('made-up')).toBeNull();
  });
});

describe('the way to the server', () => {
  it('takes no name that hides another path', () => {
    expect(isAllowedAdminRoute('GET', ['customers', '7c9e6679-7425-40de-944b-e07fc1f90ae7'])).toBe(true);
    for (const id of ['%2e%2e', '..', 'a/b', 'a\\b', 'a?b', 'a#b', '']) expect(isAllowedAdminRoute('GET', ['customers', id]), id).toBe(false);
  });
});

describe('the menu', () => {
  it('has every page once, and finds the place of a page under it', () => {
    expect(new Set(ALL_PLACES.map((p) => p.href)).size).toBe(ALL_PLACES.length);
    expect(placeOf('/')?.label).toBe('Overview');
    expect(placeOf('/people/123')?.label).toBe('People');
    expect(placeOf('/agent-trades')?.label).toBe('Orders');
    expect(placeOf('/peoples')).toBeUndefined();
  });
});

describe('the words of the audit log', () => {
  const row = { eventType: 'admin.action', metadata: { action: 'POST /admin/billing/orders/:id/refund', operatorEmail: 'op@example.com', reason: 'paid twice', result: 'refused', refusal: 'Already refunded.' } };
  it('says who did what and why', () => {
    expect([auditWhat(row), auditWho(row), auditDetail(row)]).toEqual(['Refunded a payment', 'op@example.com', 'Paid twice. Refused: Already refunded.']);
  });
  it('an action that never ended says so, and an unknown one is not hidden', () => {
    expect(auditDetail({ eventType: 'admin.action', metadata: { action: 'POST /admin/new', result: 'started' } })).toBe('No end recorded');
    expect(auditWhat({ eventType: 'admin.action', metadata: { action: 'POST /admin/new' } })).toBe('Action POST /admin/new');
    expect(eventName('something.never_seen')).toBe('Something never seen');
    expect(auditWho({ eventType: 'runtime.startup', metadata: null })).toBe('System');
  });
  it('writes times of India and amounts', () => {
    const now = new Date('2026-12-25T06:00:00Z');
    expect(when('2026-12-25T03:42:00Z', now)).toBe('Today, 09:12');
    expect(when('2026-12-24T19:00:00Z', now)).toBe('Today, 00:30');
    expect(when('2026-12-24T12:00:00Z', now)).toBe('Yesterday, 17:30');
    expect(when(null)).toBe('–');
    expect([long(59_000), long(61_000), long(3_700_000), long(null)]).toEqual(['59 s', '1 min', '1 h 1 min', '–']);
    expect(money(221_200, 'inr')).toBe('₹2,212');
  });
});
