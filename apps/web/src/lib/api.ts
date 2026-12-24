import { resolvePublicBase } from './public-base';
import {
  clearSession,
  getAccessToken,
  getSessionId,
  hasStoredSession,
  oldRefreshToken,
  pendingLogOuts,
  setLogOutPending,
  writeRenewal,
  writeSession,
} from './session-storage';

export const API_URL = resolvePublicBase(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000', '/api');

/**
 * The token this TAB is signed in with.
 *
 * Reads through `session-storage.ts` rather than localStorage directly. That
 * indirection is the fix for "every tab shows whoever logged in last" — see
 * that file for the full reasoning. Nothing else in the app should touch the
 * storage keys; this module remains the single owner of the credential.
 */
export function getToken() {
  return getAccessToken();
}

/**
 * Requests to `/auth` say which sign-in this tab means and carry its cookie.
 * `new` asks for one: this tab has no session number yet.
 */
function sessionOptions(path: string): { credentials?: RequestCredentials; headers: Record<string, string> } {
  if (!path.startsWith('/auth/')) return { headers: {} };
  return { credentials: 'include', headers: { 'X-Session': getSessionId() ?? 'new' } };
}

/**
 * A NON-SECRET marker that a session exists, mirrored into a cookie.
 *
 * Next middleware runs on the server and cannot read this tab's session, and the
 * cookie with the 30-day token is sent to `/api/auth` only, so without
 * some server-visible signal the route gate would have to be a client-side
 * redirect, which means rendering the workspace and yanking it away a tick
 * later. This cookie exists purely so the gate can decide before paint.
 *
 * It is deliberately valueless. Forging `tw_auth=1` gets you a workspace shell
 * that 401s on the first API call, because every real authorization decision
 * is still made by the API against the bearer token. Do not put anything in
 * here that would be worth stealing, and do not start trusting it for
 * anything but routing.
 */
export const AUTH_HINT_COOKIE = 'tw_auth';

function setAuthHint(present: boolean) {
  if (typeof document === 'undefined') return;
  document.cookie = present
    ? // Mirrors REFRESH_TOKEN_DAYS (30d) — the window in which a session can
      // still be revived by a refresh, not the 15-minute access token.
      `${AUTH_HINT_COOKIE}=1; path=/; max-age=${60 * 60 * 24 * 30}; SameSite=Lax`
    : `${AUTH_HINT_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

export function setSession(accessToken: string, sessionId?: string) {
  writeSession(accessToken, sessionId);
  setAuthHint(true);
}

export function setToken(token: string) {
  writeSession(token);
  setAuthHint(true);
}

export function clearToken() {
  clearSession();
  setAuthHint(false);
}

/**
 * Re-assert the routing cookie for a tab that still holds a session.
 *
 * The cookie is device-wide and can be cleared by another tab signing out, or
 * dropped by the browser, while this tab's sessionStorage credential survives.
 * When that happens the middleware bounces an authenticated tab to `/` on its
 * next navigation. Calling this on load repairs the mismatch from the side
 * that actually knows the truth: possession of a token.
 */
export function syncAuthHint() {
  if (getToken()) setAuthHint(true);
}

/**
 * The other half of `syncAuthHint` — drop a routing cookie no session backs.
 *
 * ── THE BUG THIS FIXES ─────────────────────────────────────────────────────
 *
 * The cookie's max-age is 30 days; the access token it stands for lives 15
 * minutes and its refresh token can be revoked or cleared at any point. So the
 * marker routinely outlives the credential — a dev server restart, a cleared
 * localStorage, or simply not returning for a month all leave `tw_auth=1`
 * behind with nothing behind IT.
 *
 * The repair used to run in one direction only. `syncAuthHint` restores a
 * cookie for a tab that still holds a token, and `session-redirect.ts` treats a
 * token without a cookie as stale. Nobody handled cookie WITHOUT token, and
 * that is the case the middleware trusts: it waves the request through to the
 * workspace, `sessionStore.init` finds no token and reports `unauthenticated`,
 * and the shell renders signed-out — the "Guest / Sign in →" sidebar — on a
 * route that is supposed to be gated. Worse, it is sticky: nothing in that path
 * cleared the cookie, so every subsequent visit repeated it for 30 days.
 *
 * The symptom is origin-scoped and therefore reads like an environment
 * difference: whichever origin picked up the cookie (typically localhost during
 * development) walks into the dashboard while a fresh origin correctly shows
 * the landing page. It is the same build in both — only the cookie jar differs.
 *
 * Only ever called when NO credential exists device-wide (see `hasStoredSession`,
 * which peeks rather than claiming). Clearing on this tab's token alone would
 * revoke routing for a session another tab legitimately holds.
 */
export function clearStaleAuthHint() {
  if (!hasStoredSession()) setAuthHint(false);
}

/**
 * The single in-flight refresh, shared by every concurrent caller.
 *
 * ── THE RACE THIS PREVENTS ─────────────────────────────────────────────────
 *
 * `sessionStore.init()` fires `/auth/me` and `/entitlements/me` together in a
 * `Promise.all`. On a page load with an expired 15-minute access token, BOTH
 * come back 401 at essentially the same instant, and each used to call this
 * function independently — two POSTs to `/auth/refresh` carrying the SAME
 * refresh token.
 *
 * Refresh tokens are single-use and rotated: `auth.service.ts` revokes the row
 * the moment it is presented (`refreshToken.update({ revokedAt: new Date() })`)
 * before issuing the replacement. So the first request succeeds and the second
 * presents an already-revoked token, gets 401 "Invalid refresh token", returns
 * false — and `init()`'s catch calls `clearToken()`.
 *
 * The user is signed out at random, on a page load, having done nothing. It is
 * a race, so it is intermittent and looks like flakiness rather than a bug.
 *
 * Sharing one promise means the second caller awaits the first's result and
 * both proceed with the same new token. The slot is released in `finally` so a
 * later expiry can refresh again.
 */
let refreshInFlight: Promise<Renewal> | null = null;

/**
 * How asking for a new access token ended.
 *
 * `refused` means the server looked at the session and said no: it is over.
 * `unavailable` means nobody could be asked (no connection, a restart, a rate
 * limit). The two must never be mixed up: treating the second as the first signs
 * people out because a server restarted.
 */
export type Renewal = 'renewed' | 'refused' | 'unavailable';

/** Long enough for a slow line; a request that hangs would keep every tab of this device waiting. */
const RENEWAL_TIMEOUT_MS = 15_000;

/** One renewal at a time on this device, so two tabs never present the same single-use token. */
async function performRefresh(): Promise<Renewal> {
  if (typeof navigator === 'undefined' || !navigator.locks) return askForNewTokens();
  return await navigator.locks.request('startova-refresh', askForNewTokens);
}

function requestTokens(sessionId: string | null, refreshToken?: string) {
  return fetch(`${API_URL}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Session': sessionId ?? 'new' },
    body: JSON.stringify({ refreshToken }),
    signal: AbortSignal.timeout(RENEWAL_TIMEOUT_MS),
  });
}

async function askForNewTokens(): Promise<Renewal> {
  const sessionId = getSessionId();
  const refreshToken = oldRefreshToken() ?? undefined;
  if (!sessionId && !refreshToken) return 'refused';
  const res = await requestTokens(sessionId, refreshToken);
  if (!res.ok) return res.status === 429 || res.status >= 500 ? 'unavailable' : 'refused';
  const data = await res.json();
  // This tab logged out or signed in while the answer was on its way: what is
  // stored now counts. The server ended the old session with the log-out.
  if (getSessionId() !== sessionId || (oldRefreshToken() ?? undefined) !== refreshToken) return askForNewTokens();
  writeRenewal(data.accessToken, data.sessionId);
  return 'renewed';
}

let sessionEnded: () => void = () => undefined;
/** Called once the server has refused to renew the session of this tab, whichever request found out. */
export function onSessionEnded(tell: () => void) {
  sessionEnded = tell;
}

export function renewSession(): Promise<Renewal> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh()
      .catch((): Renewal => 'unavailable')
      .then((outcome) => {
        if (outcome === 'refused') sessionEnded();
        return outcome;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

/** Begin the sign-in with this number: its cookie is there, its access token is not. */
export async function startSession(sessionId: string): Promise<boolean> {
  const res = await requestTokens(sessionId).catch(() => null);
  if (!res?.ok) return false;
  setSession((await res.json()).accessToken, sessionId);
  return true;
}

/**
 * The same shared refresh, for a caller that does not go through `api()`:
 * Tara's answer stream, whose fetch is long-lived and reads its own
 * 401. Shares the one in-flight refresh, so it never races `api()` for the
 * single-use refresh token.
 */
export async function refreshSessionToken(): Promise<boolean> {
  return (await renewSession()) === 'renewed';
}

/**
 * An API call that reached the server and came back non-OK. Carries the HTTP
 * status so callers can tell "not signed in" (401) from "the service behind
 * this route is down" (5xx) — a distinction the UI must surface accurately
 * rather than collapsing every failure into one message. A thrown TypeError
 * (rather than this) means the API itself was unreachable.
 *
 * `retryAfterSeconds` is the server's own instruction for when to come back,
 * read off the `Retry-After` response header. `@nestjs/throttler` sets it on
 * every 429 with the exact number of seconds left in the bucket's window, so a
 * client that honours it stops guessing: retrying earlier can only produce
 * another 429 and burn the budget the retry is waiting for. Null when the
 * header is absent or unparseable — callers fall back to their own backoff.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  /**
   * The server's id for THIS failure, from the `requestId` field the API's
   * AllExceptionsFilter puts on every error body (and its `X-Request-Id`
   * header). It appears verbatim in the API's own log line, so quoting it is
   * the difference between "it said internal server error" and finding the
   * stack trace. Null for a response that predates the filter, or one that
   * never reached the API at all.
   */
  readonly requestId: string | null;
  /**
   * True when the response came from the PROXY, not from services/api.
   *
   * `/api/*` is a Next.js rewrite to services/api (see apps/web/next.config.mjs).
   * When nothing is listening on the far end, Next logs `Failed to proxy ...
   * ECONNREFUSED` and answers the browser with a bare HTML 500 — no JSON, no
   * requestId. That is indistinguishable from an API crash if you only look at
   * the status code, and it is what made "login returns 500" so hard to place:
   * the same 500 also appeared on `/auth/methods` and `/ai/persona/suggestions`,
   * two handlers that return compile-time constants and cannot fail.
   *
   * The tell is the body. Every error services/api produces goes through
   * AllExceptionsFilter, which ALWAYS emits JSON carrying `statusCode` and a
   * `requestId`. So a 5xx whose body is not that shape was never seen by the
   * API at all — the request died in the proxy. Callers use this to name the
   * real fault (the API is not running) instead of blaming the endpoint.
   */
  readonly upstreamUnreachable: boolean;
  /**
   * A stable machine-readable reason some API errors carry beside the
   * message (e.g. `EMAIL_NOT_VERIFIED`, `billing_address_required`,
   * `card_error`), so a screen can react without parsing prose. Null when the
   * body has none.
   */
  code: string | null = null;
  /** Per-field validation messages, when the API sent them (address forms). */
  fields: Record<string, string> | null = null;
  /**
   * True when the API says a human has to act before this can clear.
   *
   * Sentinel's data faults carry it: a rate-limit breaker counting down and an
   * expired broker credential produce the same empty screen, and only this
   * separates "it will come back" from "it will not come back until someone
   * renews a token". Null when the body did not say.
   */
  needsOperator: boolean | null = null;
  constructor(
    message: string,
    status: number,
    retryAfterSeconds: number | null = null,
    requestId: string | null = null,
    upstreamUnreachable = false,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.requestId = requestId;
    this.upstreamUnreachable = upstreamUnreachable;
  }
}

/**
 * `Retry-After` in seconds, per RFC 9110 §10.2.3: either delta-seconds or an
 * HTTP-date. Returns null for anything else, and clamps out negatives so a
 * clock skew on a date-form header cannot produce an instant retry.
 */
export function parseRetryAfter(header: string | null, now: number = Date.now()): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

/**
 * Did this 5xx come from the proxy rather than from services/api?
 *
 * services/api answers every error through AllExceptionsFilter, which always
 * emits a JSON body carrying `statusCode` (and a `requestId`). Next's rewrite
 * proxy, when the upstream refuses the connection, answers with an HTML error
 * page instead — so the parsed body is empty and carries neither field.
 *
 * Restricted to 5xx on purpose: a 4xx never has this ambiguity, and treating a
 * bodyless 404 as "the API is down" would be its own wrong diagnosis.
 */
export function isUpstreamUnreachable(status: number, data: unknown): boolean {
  if (status < 500) return false;
  const body = (data ?? {}) as { statusCode?: unknown; requestId?: unknown; message?: unknown };
  return body.statusCode === undefined && body.requestId === undefined && body.message === undefined;
}

/**
 * The best human-readable sentence available for a non-OK response.
 *
 * The old fallback was the bare string "API request failed", which told a user
 * nothing and told a developer even less — it was equally the message for a
 * wrong password, a 404 from a mistyped API base URL, and an HTML error page
 * from a proxy in front of a dead server. Three different problems with three
 * different fixes, all wearing the same four words.
 *
 * So: use the server's own message when there is one, understanding that Nest
 * speaks in two shapes (`message` is a string for a thrown HttpException and
 * an ARRAY of failed constraints from `ValidationPipe`), and when the body
 * carries nothing usable, say what actually happened — the status, its reason
 * phrase, and the route — rather than inventing a generic failure.
 */
export function describeApiFailure(
  status: number,
  statusText: string,
  path: string,
  data: unknown,
): string {
  const body = (data ?? {}) as { message?: unknown; error?: unknown };
  const { message } = body;

  if (typeof message === 'string' && message.trim()) return message.trim();
  // ValidationPipe: every failed constraint, in the order it was declared.
  if (Array.isArray(message)) {
    const parts = message.filter((m): m is string => typeof m === 'string' && !!m.trim());
    if (parts.length) return parts.join('. ');
  }
  if (typeof body.error === 'string' && body.error.trim()) return body.error.trim();

  // Nothing usable in the body — a non-JSON response (a proxy's HTML error
  // page, an empty 502) or a shape this client does not know. Describe the
  // response itself; it is the only true thing we have.
  const reason = statusText?.trim() ? `${status} ${statusText.trim()}` : String(status);
  return `${path} failed with ${reason}`;
}

function apiError(res: Response, path: string, data: unknown): ApiError {
  const body = (data ?? {}) as { requestId?: string; code?: unknown; fields?: unknown; needsOperator?: unknown };
  const err = new ApiError(
    describeApiFailure(res.status, res.statusText, path, data),
    res.status,
    parseRetryAfter(res.headers?.get?.('Retry-After') ?? null),
    body.requestId || res.headers?.get?.('X-Request-Id') || null,
    isUpstreamUnreachable(res.status, data),
  );
  if (typeof body.code === 'string') err.code = body.code;
  if (typeof body.needsOperator === 'boolean') err.needsOperator = body.needsOperator;
  if (body.fields && typeof body.fields === 'object') err.fields = body.fields as Record<string, string>;
  return err;
}

/**
 * A request whose raw answer is needed (a file, a body beside the status). Like
 * `api()` it renews the session once; a 401 means that nothing was done, so
 * asking again is safe, also for an order.
 */
export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const ask = () => {
    const token = getToken();
    return fetch(`${API_URL}${path}`, { ...options, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) } });
  };
  const res = await ask();
  return res.status === 401 && (await renewSession()) === 'renewed' ? ask() : res;
}

/** End this sign-in on the server. If that cannot be done now, `finishLogOuts` does it later. */
export async function logOutOnServer(): Promise<void> {
  try {
    await apiForThisSession('/auth/logout');
  } catch (err) {
    const over = err instanceof ApiError && err.status === 401;
    const sessionId = getSessionId();
    if (sessionId && !over) setLogOutPending(sessionId, true);
  }
}

/** Finish log-outs that did not reach the server, for instance without a connection. */
export async function finishLogOuts(): Promise<void> {
  for (const sessionId of pendingLogOuts()) {
    try {
      const res = await requestTokens(sessionId);
      if (res.status !== 401) {
        if (!res.ok) continue;
        const { accessToken } = await res.json();
        const done = await fetch(`${API_URL}/auth/logout`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Session': sessionId, Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(RENEWAL_TIMEOUT_MS),
        });
        if (!done.ok) continue;
      }
      setLogOutPending(sessionId, false);
    } catch {
      return; // Still no connection: the next page load tries again.
    }
  }
}

/** A POST about this sign-in itself. A tab that still has an old token gets its session number first. */
export async function apiForThisSession(path: string) {
  if (!getSessionId()) await renewSession();
  return api(path, { method: 'POST' });
}

export async function api(path: string, options: RequestInit = {}) {
  const token = getToken();
  const session = sessionOptions(path);
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    ...session,
    headers: {
      'Content-Type': 'application/json',
      ...session.headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });

  const renewal = res.status === 401 ? await renewSession() : null;
  if (renewal === 'unavailable') {
    // The access token is old and nobody could be asked for a new one. That is
    // a fault to retry, not a sign-out, so it must not look like a 401.
    throw new ApiError('StartOva cannot be reached right now. You are still signed in; try again in a moment.', 503);
  }
  if (renewal === 'renewed') {
    const retryToken = getToken();
    const now = sessionOptions(path);
    const retry = await fetch(`${API_URL}${path}`, {
      ...options,
      ...now,
      headers: {
        'Content-Type': 'application/json',
        ...now.headers,
        ...(retryToken ? { Authorization: `Bearer ${retryToken}` } : {}),
        ...(options.headers || {}),
      },
    });
    const retryData = await retry.json().catch(() => ({}));
    if (!retry.ok) throw apiError(retry, path, retryData);
    return retryData;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw apiError(res, path, data);
  return data;
}
