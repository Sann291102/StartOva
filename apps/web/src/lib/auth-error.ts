import { ApiError } from './api';
import type { AuthMode } from './auth-mode';

/**
 * What to put in the alert box.
 *
 * The rule is that the message names the problem the user or the operator can
 * act on. A thrown `TypeError` from `fetch` means the request never reached a
 * server, which is a local setup problem and reads nothing like a rejected
 * password. An `ApiError` means the server answered, and its status says which
 * kind of "no" it was — so a wrong password says so instead of surfacing the
 * server's deliberately vague wording, and a 5xx says the server broke rather
 * than implying the credentials were wrong.
 *
 * A 5xx also carries a `requestId` when the API's AllExceptionsFilter set one
 * (see `services/api/src/common/all-exceptions.filter.ts`) — appending it is
 * the difference between "it said internal server error" and finding the
 * matching stack trace in the API log.
 */
export type ErrorContext = AuthMode | 'phone';

export function authErrorMessage(err: unknown, context: ErrorContext, developer = process.env.NODE_ENV === 'development'): string {
  // Someone running StartOva locally gets the cause as well; a customer cannot act on it.
  const hint = developer ? ' Developer hint: check that the API is running; `npm run preflight` names the fault.' : '';
  const message = (err as { message?: string } | undefined)?.message ?? '';

  if (!(err instanceof ApiError)) {
    if (/fetch|network|load failed/i.test(message)) {
      return `StartOva could not be reached. Check your internet connection and try again.${hint}`;
    }
    return message || 'Something went wrong. Please try again.';
  }

  switch (err.status) {
    case 400:
      // ValidationPipe's constraint list, which is specific and worth showing.
      if (/already registered/i.test(message)) return 'An account with that email already exists. Sign in instead.';
      return message || 'Those details were rejected. Check the email and password and try again.';
    case 401:
      if (context === 'login') return 'Email or password is incorrect.';
      if (context === 'phone') return message || 'That code is not valid. Request a new one.';
      return message || 'That request was rejected. Please try again.';
    case 403:
      return message || 'This account is not permitted to sign in.';
    case 404:
      return `StartOva could not complete that request. Please try again later.${hint}`;
    case 409:
      return message || 'An account with that email already exists. Sign in instead.';
    case 429: {
      const wait = err.retryAfterSeconds;
      return wait
        ? `Too many attempts. Try again in ${wait} second${wait === 1 ? '' : 's'}.`
        : 'Too many attempts. Please wait a moment and try again.';
    }
    default: {
      // Nothing answered. The status is 5xx but no part of it came from
      // services/api: the request died in the /api proxy because nothing is
      // listening behind it.
      if (err.upstreamUnreachable) {
        return `StartOva is not answering right now. Please try again in a few minutes.${hint}`;
      }
      if (err.status >= 500) {
        const reference = err.requestId ? ` Reference ${err.requestId}.` : '';
        return `The StartOva server failed to handle that (${err.status}). It is not your credentials — try again shortly.${reference}`;
      }
      return message || 'Something went wrong. Please try again.';
    }
  }
}
