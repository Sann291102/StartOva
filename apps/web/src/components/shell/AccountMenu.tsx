'use client';

import Link from 'next/link';
import { cn } from '@startova/ui';
import { initials } from '@/lib/format';
import type { PlanLine } from '@/lib/query/usePlanLine';
import { useSessionStore } from '@/lib/store/sessionStore';
import { Popover } from '../workspace/Popover';
import { BookIcon, ProfileIcon, SettingsIcon, ShieldIcon, SignOutIcon } from './icons';

const PLACES = [
  { href: '/profile', label: 'Profile and plan', icon: ProfileIcon },
  { href: '/settings', label: 'Settings', icon: SettingsIcon },
  { href: '/discipline', label: "Today's limits", icon: ShieldIcon },
  { href: '/settings/how-to-use', label: 'How to use', icon: BookIcon },
];
const round = 'grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const row = 'flex min-h-[32px] w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-[13px] hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent';

/** The name a person is greeted by, or their address when they gave none. */
export function personName(user: { firstName?: string | null; lastName?: string | null; email: string }): string {
  return [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email;
}
export function personInitials(user: { firstName?: string | null; lastName?: string | null; email: string }): string {
  const both = [user.firstName, user.lastName].map((n) => n?.trim()[0] ?? '').join('');
  return both ? both.toUpperCase() : initials(user.email);
}

/** Log out from every page. The whole page is loaded afresh, so nothing of the person stays in memory. */
export async function logOut() {
  await useSessionStore.getState().logout();
  window.location.assign('/signed-out');
}

/** The round button at the top right: who is signed in, their plan, and the way out. */
export function AccountMenu({ plan }: { plan: PlanLine }) {
  const user = useSessionStore((s) => s.user);
  const loading = useSessionStore((s) => s.status === 'loading' || s.status === 'idle' || s.offline);
  if (loading && !user) return <span className={cn(round, 'motion-safe:animate-pulse bg-border2')} />;
  if (!user) return <Link href="/login" className="whitespace-nowrap text-[14px] font-semibold text-accent hover:underline">Log in</Link>;
  return (
    <Popover
      align="right"
      panelClassName="w-[236px] rounded-card border-border2 p-2 shadow-elev2"
      trigger={({ open, toggle }) => (
        <button type="button" onClick={toggle} aria-expanded={open} className={cn(round, 'bg-fill text-fill-on')}>
          <span className="sr-only">Your account, {personName(user)}</span><span aria-hidden="true">{personInitials(user)}</span>
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="mb-1.5 border-b border-border px-2.5 pb-2.5 pt-1.5 text-[12px]">
            <b className="block truncate text-[14px] text-text">{personName(user)}</b>
            <span className="block truncate text-muted">{user.email}</span>
            <Link href={plan.href} onClick={close} className="text-accent hover:underline">{plan.text}</Link>
          </div>
          {PLACES.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} onClick={close} className={cn(row, 'text-text')}><Icon className="h-4 w-4" aria-hidden="true" />{label}</Link>
          ))}
          <div className="mt-1.5 border-t border-border pt-1.5">
            <button type="button" onClick={() => void logOut()} className={cn(row, 'text-down-text')}><SignOutIcon className="h-4 w-4" aria-hidden="true" />Log out</button>
          </div>
        </>
      )}
    </Popover>
  );
}
