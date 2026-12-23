import { describe, expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller';

/** The refresh token lives 30 days. It travels in a body, never in an address. */
describe('listing sessions', () => {
  const listSessions = vi.fn(async () => ({ sessions: [] }));
  const controller: AuthController = Object.assign(Object.create(AuthController.prototype), { auth: { listSessions } });
  const req = { headers: {}, user: { sub: 'u1' }, query: { refreshToken: 'from-the-address' } };

  it('ignores a token in the address', async () => {
    await (controller.sessions as (...args: unknown[]) => unknown)(req, 'from-the-address');
    expect(listSessions).toHaveBeenLastCalledWith('u1');
  });

  it('marks the current session from a token in the body', async () => {
    await controller.sessionsWithCurrent(req, { refreshToken: 'from-the-body' });
    expect(listSessions).toHaveBeenLastCalledWith('u1', 'from-the-body', undefined);
  });
});
