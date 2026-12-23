'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CandleLoader, buttonClasses } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';
import { fetchAccountOverview, type AccountOverview } from '@/lib/account';
import { ProfileIdentityCard } from '@/components/profile/ProfileIdentityCard';
import { AccessSection } from '@/components/profile/AccessSection';
import { PaymentsSection } from '@/components/profile/PaymentsSection';
import { BillingDetails } from '@/components/profile/BillingDetails';

/**
 * Profile: the customer's identity, account status and what they have bought
 * (Task 2, 2026-12-22).
 *
 *   #identity       picture, name, email, status, account id, member since
 *   #subscriptions  current plans and add-ons, with dates, remaining time and
 *                   renewal; #history below it
 *   #payments       payment history
 *   #billing        billing addresses and saved cards
 *
 * Everything comes from one server read, `GET /account/overview`, which
 * decides access by the same rule every gated route uses. Settings keeps
 * security, notifications, preferences, appearance, privacy and application
 * configuration; nothing here is repeated there.
 */
export default function ProfilePage() {
  const router = useRouter();
  const status = useSessionStore((s) => s.status);
  const offline = useSessionStore((s) => s.offline);
  const logout = useSessionStore((s) => s.logout);
  const [overview, setOverview] = useState<AccountOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const scrolled = useRef(false);

  const load = useCallback(async () => {
    try {
      setOverview(await fetchAccountOverview());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your account.');
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated') void load();
  }, [status, load]);

  // A link such as /profile#payments lands on its section once the data is in.
  useEffect(() => {
    if (!overview || scrolled.current) return;
    scrolled.current = true;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [overview]);

  if (status === 'idle' || status === 'loading') {
    return (
      <main className="flex min-h-[60vh] items-center justify-center p-6">
        <CandleLoader size="md" label="Restoring your session" />
      </main>
    );
  }

  if (status === 'unauthenticated') {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <h1 className="text-2xl font-bold text-text">Profile</h1>
        <Card className="mt-6">
          {offline ? (
            <p className="text-sm text-amber">Couldn&apos;t reach the StartOva server. Try again in a moment.</p>
          ) : (
            <>
              <p className="text-sm text-muted">Sign in to see your profile, plans and payments.</p>
              <Link href="/login" className={buttonClasses({ size: 'sm', className: 'mt-3' })}>
                Sign in
              </Link>
            </>
          )}
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-8 p-4 sm:p-6" data-testid="profile-page">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text">Profile</h1>
          <p className="mt-0.5 text-sm text-muted">Who you are on StartOva, what your account holds, and what you have paid.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/settings" className={buttonClasses({ size: 'sm', variant: 'outline' })}>
            Settings
          </Link>
          <button
            type="button"
            disabled={loggingOut}
            onClick={async () => {
              setLoggingOut(true);
              await logout();
              router.push('/signed-out');
            }}
            className={buttonClasses({ size: 'sm', variant: 'ghost' })}
          >
            {loggingOut ? 'Signing out…' : 'Log out'}
          </button>
        </div>
      </header>

      <nav aria-label="Profile sections" className="flex flex-wrap gap-2 text-xs">
        {[
          ['#identity', 'Identity'],
          ['#subscriptions', 'Plans and add-ons'],
          ['#history', 'Subscription history'],
          ['#payments', 'Payments'],
          ['#billing', 'Billing details'],
        ].map(([href, label]) => (
          <a key={href} href={href} className="rounded-full border border-border px-3 py-1 text-muted hover:border-accent hover:text-text">
            {label}
          </a>
        ))}
      </nav>

      {error && (
        <p role="alert" className="rounded-lg border border-down/40 px-3 py-2 text-sm text-down">
          {error}{' '}
          <button type="button" className="underline" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!overview && !error && (
        <div className="flex items-center gap-2 text-sm text-muted" role="status">
          <CandleLoader size="sm" decorative /> Loading your account…
        </div>
      )}

      {overview && (
        <>
          <ProfileIdentityCard identity={overview.identity} onChanged={load} />
          <AccessSection overview={overview} onChanged={load} />
          <PaymentsSection overview={overview} />
        </>
      )}
      {/* After the account, so it is not pushed down when the account arrives. */}
      {(overview || error) && <BillingDetails />}
    </main>
  );
}
