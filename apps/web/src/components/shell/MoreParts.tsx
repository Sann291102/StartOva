'use client';

import Link from 'next/link';
import { usePlanLine } from '@/lib/query/usePlanLine';
import { useSessionStore } from '@/lib/store/sessionStore';
import { personInitials, personName } from './AccountMenu';
import type { NavItem } from './nav-config';

/** Who is signed in, at the top of "More". Opens the profile. */
export function AccountMenuName() {
  const user = useSessionStore((s) => s.user);
  const plan = usePlanLine();
  if (!user) return <span className="h-[59px] border-b border-border" />;
  return (
    <Link href="/profile" className="flex items-center gap-3 border-b border-border pb-3.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-fill text-[14px] font-semibold text-fill-on">{personInitials(user)}</span>
      <span className="min-w-0">
        <b className="block truncate text-[14px] text-text">{personName(user)}</b>
        <span className="text-[12px] text-muted">{plan.text}</span>
      </span>
    </Link>
  );
}

/** Not fetched ahead: eight pages at once are a lot for a phone. */
export function MoreTile({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <li>
      <Link href={item.href} prefetch={false} className="flex h-[84px] flex-col items-center justify-center gap-2 rounded-card border border-border bg-card text-[13px] text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <Icon className="h-5 w-5" aria-hidden="true" />
        {item.label}
      </Link>
    </li>
  );
}
