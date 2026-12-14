'use client';

import { useEffect } from 'react';

/**
 * Client-navigation counterpart to the pre-paint session check in `layout.tsx`
 * `<head>`. React 19 forbids rendering raw `<script>` tags inside page/component
 * bodies (it logs an error and never executes them on client-side navigations
 * such as Back -> `/` or `<Link href="/">`), so soft navigations run the
 * exact same token + `tw_auth` cookie check here after mount.
 */
export function SessionRedirect() {
  useEffect(() => {
    try {
      let token = sessionStorage.getItem('tradew_token');
      if (!token && !sessionStorage.getItem('tradew_tab_claimed')) {
        token = localStorage.getItem('tradew_token');
      }
      const hasCookie = document.cookie.indexOf('tw_auth=') !== -1;
      if (token && !hasCookie) {
        sessionStorage.removeItem('tradew_token');
        sessionStorage.removeItem('tradew_refresh_token');
        localStorage.removeItem('tradew_token');
        localStorage.removeItem('tradew_refresh_token');
        return;
      }
      if (token && hasCookie && window.location.search.indexOf('next=') === -1) {
        window.location.replace('/dashboard');
      }
    } catch {
      // Ignore storage access errors in locked-down browsers.
    }
  }, []);

  return null;
}
