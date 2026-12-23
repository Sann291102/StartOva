import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { authErrorMessage } from './auth-error';

/** The sign-in alert speaks to a customer; setup hints are added only on a developer's machine. */
const SETUP_WORDS = /[A-Z]+_[A-Z_]+|npm run|localhost|\/api\b|\bproxy\b/;

const unreachable = new TypeError('Failed to fetch');
const noRoute = new ApiError('Not Found', 404);
const nothingBehindProxy = new ApiError('500', 500, null, null, true);

describe('authErrorMessage', () => {
  it('tells a customer what to do when StartOva cannot be reached, with no setup words', () => {
    for (const err of [unreachable, noRoute, nothingBehindProxy]) {
      const shown = authErrorMessage(err, 'login');
      expect(shown).toMatch(/try again/i);
      expect(shown).not.toMatch(SETUP_WORDS);
    }
  });

  it('adds the setup hint for a developer', () => {
    for (const err of [unreachable, noRoute, nothingBehindProxy]) {
      expect(authErrorMessage(err, 'login', true)).toContain('npm run preflight');
    }
  });

  it('keeps the messages about the credentials and the request itself', () => {
    expect(authErrorMessage(new ApiError('Unauthorized', 401), 'login')).toBe('Email or password is incorrect.');
    expect(authErrorMessage(new ApiError('Code expired', 401), 'phone')).toBe('Code expired');
    expect(authErrorMessage(new ApiError('x', 429, 30), 'login')).toBe('Too many attempts. Try again in 30 seconds.');
    expect(authErrorMessage(new ApiError('boom', 500, null, 'req-1'), 'login')).toContain('Reference req-1.');
  });
});
