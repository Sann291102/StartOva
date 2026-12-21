'use client';

import { useRouter } from 'next/navigation';
import { Skeleton } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';
import { IntelligencePlansView } from '@/components/intelligence/plans/IntelligencePlansView';

/**
 * `/intelligence/plans`: the StartOva Intelligence and Autonomous Paper Trading
 * passes (owner pricing 2026-12-22). Open to every signed-in customer, with or
 * without a plan, so a subscriber can add days or the add-on. `proxy.ts`
 * already sends a signed-out visitor to sign in (the `/intelligence` prefix).
 */
export default function IntelligencePlansPage() {
  const router = useRouter();
  const status = useSessionStore((s) => s.status);
  const resolved = status !== 'idle' && status !== 'loading';

  return (
    <div className="bg-bg">
      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6">
        {resolved ? (
          <IntelligencePlansView onActivated={() => router.replace('/intelligence')} />
        ) : (
          <div className="space-y-4">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-40 w-full rounded-2xl" />
          </div>
        )}
      </main>
    </div>
  );
}
