'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { Skeleton } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useIntelligenceAccess } from '@/lib/intelligence/api';
import { IntelligenceScreen } from '@/components/intelligence/IntelligenceScreen';

/**
 * `/intelligence` — the StartOva Intelligence workstation.
 *
 * A new screen beside `/sentinel`, which stays exactly as it is (blueprint
 * decision D2). Access is decided by the API (`GET /workstation/access`, M5
 * phase 3): the `sentinel` capability while the add-on gate is off; with it
 * on, existing Sentinel subscribers keep access and new ones need the
 * Intelligence add-on, which is not on sale yet. The API enforces the same
 * rule on every `/workstation/*` route. This page only decides which view to
 * draw; it is never the guard.
 *
 * Signed-out visitors are bounced by `proxy.ts` like every workspace route.
 */
export default function IntelligencePage() {
  const status = useSessionStore((s) => s.status);
  const ready = status !== 'idle' && status !== 'loading';
  const access = useIntelligenceAccess(ready);

  // Render neither view until the decision is known, so a subscriber never sees the locked state for a frame.
  if (!ready || access.isLoading) {
    return (
      <div className="min-h-full bg-[#060A14]">
        <main className="mx-auto max-w-[1680px] space-y-4 px-5 py-5">
          <Skeleton className="h-14 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-80 w-full rounded-2xl" />
        </main>
      </div>
    );
  }

  if (access.isError) {
    return (
      <div className="min-h-full bg-[#060A14] text-slate-200" data-testid="intel-access-unavailable">
        <main className="mx-auto max-w-xl px-5 py-16 text-center">
          <h1 className="text-xl font-semibold text-slate-100">StartOva Intelligence</h1>
          <p className="mt-3 text-sm text-slate-400">Your access could not be checked right now. Reload the page to try again.</p>
        </main>
      </div>
    );
  }

  const a = access.data;
  if (!a?.allowed) {
    return (
      <div className="min-h-full bg-[#060A14] text-slate-200" data-testid="intel-locked" data-reason={a?.reason}>
        <main className="mx-auto max-w-xl px-5 py-16 text-center">
          <h1 className="text-xl font-semibold text-slate-100">StartOva Intelligence</h1>
          <p className="mt-3 text-sm text-slate-400">
            The Intelligence workstation shows what StartOva&apos;s agents are doing and what they found, on paper only.
          </p>
          <p className="mt-2 text-sm text-slate-300" data-testid="intel-locked-reason">
            {a?.text}
          </p>
          {a?.reason === 'no_sentinel' && (
            <Link
              href="/intelligence/plans"
              className="mt-6 inline-flex rounded-lg border border-[#9A86FF]/50 bg-[#9A86FF]/15 px-4 py-2 text-sm text-[#C9BEFF] hover:bg-[#9A86FF]/25"
            >
              See StartOva Intelligence plans
            </Link>
          )}
        </main>
      </div>
    );
  }

  // IntelligenceScreen reads `?symbol=` (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <IntelligenceScreen />
    </Suspense>
  );
}
