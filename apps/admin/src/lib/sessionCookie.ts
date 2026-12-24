import type { NextResponse } from 'next/server';
import { ADMIN_SESSION_COOKIE_NAME, ADMIN_SESSION_MAX_AGE_SECONDS } from './operatorSession';

/** The one way the session cookie is written: not readable by a script, and never sent from another site. */
export function setSessionCookie(response: NextResponse, value: string): NextResponse {
  response.cookies.set(ADMIN_SESSION_COOKIE_NAME, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: ADMIN_SESSION_MAX_AGE_SECONDS,
  });
  return response;
}
