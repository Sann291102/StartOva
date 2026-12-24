'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@startova/ui';
import { MenuIcon } from './icons';
import { NAV_ITEMS, activeNavHref } from './nav-config';

const FIRST = ['/dashboard', '/markets', '/trade', '/learning'];
const PLACES = [
  ...FIRST.map((href) => NAV_ITEMS.find((i) => i.href === href)!).map(({ href, label, icon }) => ({ href, label, icon })),
  { href: '/more', label: 'More', icon: MenuIcon },
];

/** The menu of a phone: five places at the bottom. Everything else is on the page "More". */
export function PhoneBar() {
  const active = activeNavHref(usePathname());
  const current = active && FIRST.includes(active) ? active : '/more';
  return (
    <nav aria-label="Quick" className="z-20 grid shrink-0 grid-cols-5 border-t border-border2 bg-card pb-[env(safe-area-inset-bottom)] min-[761px]:hidden">
      {PLACES.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? 'page' : undefined}
          className={cn('flex h-14 flex-col items-center justify-center gap-[3px] text-[12px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', href === current ? 'font-bold text-accent' : 'text-muted')}
        >
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
