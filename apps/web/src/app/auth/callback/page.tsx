'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { buttonClasses } from '@startova/ui';
import { API_URL, startSession } from '@/lib/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { PublicBox, PublicFrame } from '@/components/public/PublicFrame';

/**
 * Where Google sends people back to. The address carries the number of the new
 * sign-in; its token is already in a cookie, and with it the page asks for the
 * first access token. Without a number the sign-in did not finish.
 */
export default function AuthCallbackPage() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const session = params.get('session');
    window.history.replaceState(null, '', '/auth/callback');
    if (!session) return setFailed(true);
    void (async () => {
      if (!(await startSession(session))) return setFailed(true);
      await useSessionStore.getState().init();
      await useSettingsStore.getState().hydrate();
      router.replace(useSettingsStore.getState().prefs.general.landingRoute || '/dashboard');
    })();
  }, [router]);

  return (
    <PublicFrame>
      {failed ? (
        <PublicBox title="Google sign-in didn't finish" role="alert">
          <p>Nothing was changed on your account. Try again, or use your email.</p>
          <div className="flex gap-2">
            <a href={`${API_URL}/auth/google`} className={buttonClasses()}>Try again</a>
            <Link href="/login" className={buttonClasses({ variant: 'outline' })}>Use email</Link>
          </div>
        </PublicBox>
      ) : (
        <PublicBox title="Completing sign-in" role="status">
          <p>This takes a moment.</p>
          <div className="h-1 overflow-hidden rounded-sm bg-border2"><div className="h-1 w-3/5 rounded-sm bg-accent motion-safe:animate-pulse" /></div>
        </PublicBox>
      )}
    </PublicFrame>
  );
}
