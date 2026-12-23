import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { isAllowedOrigin } from '../common/frontend-url';
import { serializeSecureCookie } from '../common/secure-cookie';

/**
 * The 30-day token of a sign-in lives in a cookie no script can read.
 *
 * Each sign-in has a cookie of its own, named after its session number, so two
 * people in two tabs of one browser stay apart. The page keeps only that number
 * and sends it in `X-Session`; the number opens nothing without the cookie.
 *
 * `X-Session: new` asks for a cookie at sign-in. A client without the header
 * keeps its own token and finds it in the answer, as before: scripts, the API
 * page, and tabs that still run the website from before this change.
 */
const COOKIE = /^\s*so_session_([0-9a-f-]{36})=([\w-]{20,200})\s*$/;
const SESSION_NUMBER = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** One browser keeps this many sign-ins. The oldest one ends when another is added. */
export const SESSIONS_PER_BROWSER = 5;

type Headers = { headers: Record<string, string | string[] | undefined> };

/** Null: a client that keeps its own token. `id: null`: a page without a session number yet. */
export function pageSession(req: Headers): { id: string | null } | null {
  const value = req.headers['x-session'];
  if (value === undefined) return null;
  // The cookie is `SameSite=Strict` and another site cannot send this header
  // without our permission. This is the third lock: such a request ends here.
  const site = req.headers['sec-fetch-site'];
  const origin = req.headers.origin as string | undefined;
  // Browsers leave `Sec-Fetch-Site` out on plain http. A page of the address that
  // was asked is our own page.
  const ownAddress = origin?.replace(/^https?:\/\//, '') === (req.headers['x-forwarded-host'] ?? req.headers.host);
  if (site ? site === 'cross-site' : origin && !ownAddress && !isAllowedOrigin(origin)) throw new ForbiddenException('Not allowed from this address');
  if (value === 'new') return { id: null };
  if (typeof value !== 'string' || !SESSION_NUMBER.test(value)) throw new BadRequestException('Unknown session');
  return { id: value };
}

/** Every sign-in this browser holds. */
export function sessionCookies(req: Headers): { id: string; token: string }[] {
  return String(req.headers.cookie ?? '')
    .split(';')
    .map((pair) => COOKIE.exec(pair))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, id, token]) => ({ id: id!, token: token! }));
}

/** The Set-Cookie line that keeps a token, or with `null` removes it. */
export function sessionCookie(req: Headers, id: string, token: string | null, days: number): string {
  return serializeSecureCookie({
    name: `so_session_${id}`,
    value: token ?? 'x',
    maxAgeSeconds: token ? days * 24 * 60 * 60 : 0,
    // The browser sees these routes as `/api/auth` behind the website's address,
    // which both proxies announce, and as `/auth` when it asks the API directly.
    path: req.headers['x-forwarded-host'] ? '/api/auth' : '/auth',
    sameSite: 'Strict',
  });
}
