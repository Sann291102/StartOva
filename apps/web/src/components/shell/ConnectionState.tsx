'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Button, buttonClasses } from '@startova/ui';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { lastPriceTime } from '@/lib/markets/lastPriceTime';
import { useSessionStore } from '@/lib/store/sessionStore';

/** True while the browser itself says that it has no connection. */
function useOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const look = () => setOffline(!navigator.onLine);
    look();
    window.addEventListener('online', look);
    window.addEventListener('offline', look);
    return () => {
      window.removeEventListener('online', look);
      window.removeEventListener('offline', look);
    };
  }, []);
  return offline;
}

/**
 * One line in place of an error in every panel: no connection, or a server that
 * does not answer. It says from when the prices on the page are, because they
 * stay visible.
 */
export function ConnectionBar() {
  const offline = useOffline();
  const unanswered = useSessionStore((s) => s.offline);
  const { quotes } = useDhanLiveFeed();
  if (!offline && !unanswered) return null;
  const at = lastPriceTime(quotes);
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-amber-bg px-4 py-2 text-[13px] text-amber">
      <span>
        {offline ? 'You are offline.' : 'StartOva is not answering.'} {at ? `The prices here are from ${at}.` : 'No prices have arrived yet.'} You are still signed in.
      </span>
      {!offline && <Button variant="outline" size="sm" onClick={() => void useSessionStore.getState().init()}>Try again</Button>}
    </div>
  );
}

/**
 * The page, or the one thing there is to say when nobody is signed in. Without
 * this every panel of the page showed an error of its own.
 */
export function SignedInOnly({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const out = useSessionStore((s) => s.status === 'unauthenticated' && !s.offline);
  const why = useSessionStore((s) => s.left);
  const [here, setHere] = useState(pathname);
  useEffect(() => setHere(pathname + window.location.search), [pathname]);
  if (!out) return children;
  // Logging out leads to a page of its own a moment later.
  if (why === 'logged-out') return null;
  const ended = why === 'ended';
  return (
    <div className="grid min-h-[60dvh] place-items-center p-4">
      <section role={ended ? 'alert' : undefined} className="flex w-full max-w-[340px] flex-col gap-3 rounded-card border border-border bg-card p-[18px] text-[14px] text-text">
        <h2 className="font-semibold">{ended ? 'Your session ended' : 'You are signed out'}</h2>
        <p>{ended ? 'Log in again to go on. Nothing was lost: your paper trades and lists are saved.' : 'Log in to see this page.'}</p>
        {/* A plain link: it loads the page afresh, so a page that was still on its way cannot come after it. */}
        <a href={`/login?next=${encodeURIComponent(here)}`} className={buttonClasses()}>{ended ? 'Log in again' : 'Log in'}</a>
      </section>
    </div>
  );
}
