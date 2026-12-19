/**
 * When a Dhan access token says it expires — read from the token itself.
 *
 * Dhan access tokens are JWTs whose payload carries an `exp` claim (seconds
 * since epoch). The token is decoded, never verified: the signature is Dhan's
 * business, and this value is ADVISORY. It drives alerts ("the token runs out
 * at 07:19 tomorrow") and the bridge's refusal to keep presenting a token that
 * has already lapsed. It must never be used to decide a token is GOOD — only
 * Dhan accepting it proves that.
 *
 * Browser-safe on purpose (no `Buffer`, no `node:crypto`): this package is also
 * bundled into the web apps through its index.
 */
export function decodeDhanTokenExpiry(token: string | null | undefined): Date | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = JSON.parse(globalThis.atob(padded)) as { exp?: unknown };
    const exp = typeof json.exp === 'number' ? json.exp : Number(json.exp);
    if (!Number.isFinite(exp) || exp <= 0) return null;
    return new Date(exp * 1000);
  } catch {
    return null;
  }
}

/** Whole minutes until `expiresAt` (negative once past), or null when unknown. */
export function minutesUntil(expiresAt: Date | string | null | undefined, now: number = Date.now()): number | null {
  if (!expiresAt) return null;
  const t = typeof expiresAt === 'string' ? Date.parse(expiresAt) : expiresAt.getTime();
  if (!Number.isFinite(t)) return null;
  return Math.floor((t - now) / 60_000);
}
