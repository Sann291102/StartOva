import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_SESSION_COOKIE_NAME, isValidSessionValue, lockedOperator } from '@/lib/operatorSession';

/**
 * Gate every page except /login and the auth API itself.
 *
 * Next 16's proxy (formerly middleware). It only decrypts-and-validates the
 * sealed cookie with Web Crypto, and deliberately does not call `services/api`. That
 * is sufficient here: a forged, tampered or expired cookie fails to decrypt and
 * the operator is redirected to /login, while the actual data calls are
 * re-authorized per-request anyway by the Route Handlers, which attach the real
 * operator token AND assertion server-side. A cookie that decrypts here is not
 * treated as sufficient authorization on its own — it only decides page access.
 */
export async function proxy(request: NextRequest) {
  const session = request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value;
  if (await isValidSessionValue(session)) return NextResponse.next();

  // A page that polls needs an answer it can read, not the sign-in page.
  if (request.nextUrl.pathname.startsWith('/api/')) return NextResponse.json({ message: 'Not authenticated' }, { status: 401 });
  const loginUrl = new URL((await lockedOperator(session)) ? '/locked' : '/login', request.url);
  loginUrl.searchParams.set('from', request.nextUrl.pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    /*
     * Everything except:
     *  - /login (the page that lets you get a session)
     *  - /api/auth (login/logout itself — must be reachable unauthenticated)
     *  - Next internals and static assets
     */
    '/((?!login$|locked$|api/auth/|_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png).*)',
  ],
};
