'use client';

import { DidNotLoad } from '@/components/public/DidNotLoad';

/** For the pages outside the app: landing, sign-in, reset, the return from Google. */
export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="h-dvh overflow-y-auto bg-bg">
      <DidNotLoad error={error} reset={reset} home="/" />
    </div>
  );
}
