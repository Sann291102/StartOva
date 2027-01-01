import { describe, expect, it } from 'vitest';
import { generateTotpSecret, recoveryCodes, totpCode, totpMatches, totpUri } from './totp';

describe('TOTP', () => {
  it('accepts the current code and one step of drift, and refuses anything else', () => {
    const secret = generateTotpSecret();
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const code = totpCode(secret, now);
    expect(totpMatches(secret, code, now)).toBe(true);
    expect(totpMatches(secret, code, now + 30_000)).toBe(true);
    expect(totpMatches(secret, '000000', now)).toBe(false);
    expect(totpMatches(secret, 'abcdef', now)).toBe(false);
  });

  it('puts the secret in an otpauth URI a phone can scan', () => {
    const secret = generateTotpSecret();
    expect(totpUri(secret, 'trader@example.com')).toContain(`secret=${secret}`);
    expect(totpUri(secret, 'trader@example.com')).toContain('issuer=StartOva');
  });

  it('makes distinct recovery codes', () => {
    const codes = recoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    expect(codes.every((c) => /^[0-9a-f]{10}$/.test(c))).toBe(true);
  });
});
