import { NextRequest, NextResponse } from 'next/server';
import { loginOperator } from '@/lib/operatorAuth';
import { ADMIN_SESSION_COOKIE_NAME, lockedOperator, sealSession } from '@/lib/operatorSession';
import { setSessionCookie } from '@/lib/sessionCookie';

/** Open a locked console again: the same sign-in as always, for the person who locked it. */
export async function POST(request: NextRequest) {
  const operator = await lockedOperator(request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value);
  if (!operator) return NextResponse.json({ message: 'This console is not locked. Sign in.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password) return NextResponse.json({ message: 'Type your password.' }, { status: 400 });
  const outcome = await loginOperator(operator.email, password);
  if (!outcome.ok) return NextResponse.json({ message: outcome.status === 401 ? 'That password is not right.' : outcome.message }, { status: outcome.status });
  return setSessionCookie(NextResponse.json({ ok: true }), await sealSession(outcome.assertion, outcome.operator));
}
