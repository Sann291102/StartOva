import { NextRequest, NextResponse } from 'next/server';
import { endOperatorSession } from '@/lib/operatorAuth';
import { ADMIN_SESSION_COOKIE_NAME, readSessionValue, sealSession } from '@/lib/operatorSession';
import { setSessionCookie } from '@/lib/sessionCookie';

/** Lock the console: who was here stays known, what opens the server is thrown away, here and on the server. */
export async function POST(request: NextRequest) {
  const session = await readSessionValue(request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value);
  if (!session) return NextResponse.json({ message: 'Not signed in' }, { status: 401 });
  await endOperatorSession(session.assertion);
  return setSessionCookie(NextResponse.json({ ok: true }), await sealSession('', session.operator, true));
}
