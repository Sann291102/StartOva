'use client';

import Link from 'next/link';
import { Skeleton } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';
import { IntelligenceScreen } from '@/components/intelligence/IntelligenceScreen';

/**
 * `/intelligence` — the StartOva Intelligence workstation.
 *
 * A new screen beside `/sentinel`, which stays exactly as it is (blueprint
 * decision D2). Until the screen's own passes exist (blueprint P2, waiting on
 * the seller-entity decision), access follows the existing `sentinel`
 * capability, and the API enforces the same rule on every `/workstation/*`
 * route. This page only decides which view to draw; it is never the guard.
 *
 * Signed-out visitors are bounced by `proxy.ts` like every workspace route.
 */
export default function IntelligencePage() {
  const status = useSessionStore((s) => s.status);
  const allowed = useSessionStore((s) => s.hasCapability('sentinel'));

  // Until the session resolves, hasCapability is false for everyone; render
  // neither view so a subscriber never sees the locked state for a frame.
  if (status === 'idle' || status === 'loading') {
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

  if (!allowed) {
    return (
      <div className="min-h-full bg-[#060A14] text-slate-200" data-testid="intel-locked">
        <main className="mx-auto max-w-xl px-5 py-16 text-center">
          <h1 className="text-xl font-semibold text-slate-100">StartOva Intelligence</h1>
          <p className="mt-3 text-sm text-slate-400">
            The Intelligence workstation is in preview for AI Sentinel subscribers. It shows what StartOva&apos;s agents are doing and
            what they found, on paper only.
          </p>
          <Link
            href="/sentinel"
            className="mt-6 inline-flex rounded-lg border border-[#9A86FF]/50 bg-[#9A86FF]/15 px-4 py-2 text-sm text-[#C9BEFF] hover:bg-[#9A86FF]/25"
          >
            See AI Sentinel plans
          </Link>
        </main>
      </div>
    );
  }

  return <IntelligenceScreen />;
}
