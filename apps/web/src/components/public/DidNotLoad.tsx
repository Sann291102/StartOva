'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Button, buttonClasses } from '@startova/ui';

/**
 * What a person sees when a page fails while it is drawn, inside the app and
 * outside it. `digest` is the number Next.js also writes to the server's log for
 * the same fault; it is the only detail a browser is given.
 */
export function DidNotLoad({ error, reset, home, help }: { error: Error & { digest?: string }; reset: () => void; home: string; help?: string }) {
  useEffect(() => {
    console.error('[page] did not load', { digest: error.digest, error });
  }, [error]);
  return (
    <div role="alert" className="mx-auto my-[70px] flex max-w-[620px] flex-col gap-3.5 px-5 text-[14px] text-text">
      <svg width={34} height={34} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-amber"><path d="M12 3l10 18H2zM12 10v5M12 18v.01" /></svg>
      <h1 className="text-[26px] font-bold leading-[34px]">This page did not load</h1>
      <p className="text-[16px] leading-[25px]">The rest of StartOva is working. Your paper orders and positions are safe on the server.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={reset}>Try again</Button>
        <Link href={home} className={buttonClasses({ variant: 'outline' })}>Go to Home</Link>
        {help && <Link href={help} className={buttonClasses({ variant: 'outline' })}>Get help</Link>}
      </div>
      {error.digest && <p className="text-[12px] text-muted">If you write to us, include this code: {error.digest}</p>}
    </div>
  );
}
