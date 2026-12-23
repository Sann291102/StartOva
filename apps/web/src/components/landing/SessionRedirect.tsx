'use client';

import { useEffect } from 'react';
import { AUTH_HINT_COOKIE, finishLogOuts, syncAuthHint } from '@/lib/api';
import { nextPath } from '@/lib/next-path';
import { decideSessionRedirect } from '@/lib/session-redirect';
import { clearSession } from '@/lib/session-storage';

/**
 * Client-navigation counterpart to the pre-paint session check in `layout.tsx`
 * `<head>`. React 19 forbids rendering raw `<script>` tags inside page/component
 * bodies (it logs an error and never executes them on client-side navigations
 * such as Back -> `/` or `<Link href="/">`), so soft navigations run the
 * exact same token + `tw_auth` cookie check here after mount.
 */
export function SessionRedirect() {
  useEffect(() => {
    void finishLogOuts();
    try {
      const ownToken = Boolean(sessionStorage.getItem('startova_token'));
      const hasToken = ownToken || (!sessionStorage.getItem('startova_tab_claimed') && Boolean(localStorage.getItem('startova_token')));
      const hasCookie = () => document.cookie.includes(`${AUTH_HINT_COOKIE}=`);
      const { search } = window.location;
      const decision = decideSessionRedirect({ hasToken, ownToken, hasCookie: hasCookie(), cameFromMiddleware: search.includes('next=') });
      if (decision === 'restore-cookie') syncAuthHint();
      // A browser that keeps no cookies cannot pass the gate; sending it on would loop.
      if (decision === 'redirect' || (decision === 'restore-cookie' && hasCookie())) window.location.replace(nextPath(search) ?? '/dashboard');
      if (decision === 'clear-stale-token') clearSession();
    } catch {
      // Ignore storage access errors in locked-down browsers.
    }
  }, []);

  return null;
}
