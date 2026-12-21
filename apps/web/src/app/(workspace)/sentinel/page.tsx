'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Skeleton } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';

/**
 * `/sentinel` is an old address only (customer workspace retired in PR D,
 * 2026-12-21; plans moved to `/intelligence/plans` with the owner pricing of
 * 2026-12-22). Saved links and bookmarks still land somewhere sensible:
 *
 * - a customer with StartOva Intelligence (the `sentinel` capability) goes to
 *   `/intelligence`, where their watched symbols were carried over as pins;
 * - a customer without it goes to the plans.
 *
 * Their old journal, strategies and watch levels stay in the database,
 * untouched. Until the session resolves, `hasCapability` is false for
 * everyone, so nothing is decided before then.
 */
export default function SentinelPage() {
  const router = useRouter();
  const status = useSessionStore((s) => s.status);
  const hasIntelligence = useSessionStore((s) => s.hasCapability('sentinel'));
  const resolved = status !== 'idle' && status !== 'loading';

  useEffect(() => {
    if (resolved) router.replace(hasIntelligence ? '/intelligence' : '/intelligence/plans');
  }, [resolved, hasIntelligence, router]);

  return (
    <div className="bg-bg">
      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-5 sm:px-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full rounded-2xl" />
      </main>
    </div>
  );
}
