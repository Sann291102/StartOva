import { NextRequest, NextResponse } from 'next/server';
import { endOperatorSession } from '@/lib/operatorAuth';
import { ADMIN_SESSION_COOKIE_NAME, readSessionValue } from '@/lib/operatorSession';

/**
 * POST /api/auth/logout: the session is ended on the server and the cookie is
 * cleared, so a copy of the cookie opens nothing either.
 *
 * POST rather than GET so a stray link or prefetch cannot log an operator out.
 * To end every session of a person, disable the OperatorAccount
 * (`npm run operator:create -- <email> --disable`) or set a new password.
 */
export async function POST(request: NextRequest) {
  const session = await readSessionValue(request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value);
  if (session) await endOperatorSession(session.assertion);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(ADMIN_SESSION_COOKIE_NAME, '', { path: '/', maxAge: 0 });
  return response;
}
