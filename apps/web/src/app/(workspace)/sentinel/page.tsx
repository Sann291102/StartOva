'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Skeleton } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';
import { SentinelPricingView } from '@/components/sentinel/SentinelPricingView';

/**
 * `/sentinel` after the customer AI Sentinel workspace was retired (PR D,
 * owner decision 2026-12-21).
 *
 * - A customer with the `sentinel` capability goes to `/intelligence`, where
 *   Sentinel's market reading now lives (their watched symbols are carried
 *   over as pins by `services/api/scripts/sentinel-carry-over.ts`). Their
 *   journal, strategies and watch levels stay in the database, untouched, and
 *   are no longer shown.
 * - A customer without it still sees the plans, because the same capability
 *   unlocks Intelligence and Intelligence's locked view links here. What the
 *   plan is called and where it is sold is the owner's open decision; until
 *   then this page stays the purchase path. Buying it lands on Intelligence.
 *
 * Auth is unchanged: `proxy.ts` bounces a signed-out visitor to
 * `/?next=%2Fsentinel#auth`. Until the session resolves, `hasCapability` is
 * false for everyone, so 'idle'/'loading' renders neither view (a subscriber
 * must not see the pricing page for a frame).
 */
export default function SentinelPage() {
  const router = useRouter();
  const status = useSessionStore((s) => s.status);
  const hasSentinel = useSessionStore((s) => s.hasCapability('sentinel'));
  const resolved = status !== 'idle' && status !== 'loading';

  useEffect(() => {
    if (resolved && hasSentinel) router.replace('/intelligence');
  }, [resolved, hasSentinel, router]);

  if (!resolved || hasSentinel) return <SentinelResolving />;

  return <SentinelPricingShell onActivated={() => router.replace('/intelligence')} />;
}

function SentinelPricingShell({ onActivated }: { onActivated: () => void }) {
  return (
    <div className="bg-bg">
      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6">
        <SentinelPricingView onActivated={onActivated} />
      </main>
    </div>
  );
}

/** Neither view, while the session is still being established. */
function SentinelResolving() {
  return (
    <div className="bg-bg">
      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-5 sm:px-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </main>
    </div>
  );
}
