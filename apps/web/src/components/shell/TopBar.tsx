'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { StartOvaLogo, Tag, TaraStar, buttonClasses, cn } from '@startova/ui';
import { ASSISTANT_NAME, ASSISTANT_TRIGGER_LABEL } from '@/lib/assistant/identity';
import { usePlanLine } from '@/lib/query/usePlanLine';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { AccountMenu } from './AccountMenu';
import { ThemeMenu } from './ThemeMenu';
import { AlertsIcon, SearchIcon } from './icons';
import { NAV_ITEMS, activeNavHref } from './nav-config';

/** Places whose pages carry their own main heading. The others get theirs from here until they are redesigned. */
const OWN_HEADING = new Set(['/dashboard', '/markets', '/research', '/news', '/calendar', '/trade', '/intelligence', '/learning', '/portfolio', '/notifications', '/community', '/settings', '/profile']);

/** Shown where there is room; a phone has the same things in its bar and under "More". */
const wide = 'max-[760px]:hidden';
const square = 'grid h-11 w-11 place-items-center rounded-control text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent min-[761px]:hidden';

/**
 * The head of every page inside the app. "Paper" is a statement and not a switch:
 * StartOva has no way to send an order to a broker.
 */
export function TopBar() {
  const pathname = usePathname();
  const openTara = useWorkspaceStore((s) => s.setAiDockOpen);
  const openSearch = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const openAlerts = useWorkspaceStore((s) => s.setNotificationCenterOpen);
  const unread = useWorkspaceStore((s) => s.unreadCount());
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const plan = usePlanLine();
  const place = activeNavHref(pathname);
  const title = NAV_ITEMS.find((i) => i.href === place)?.label ?? 'StartOva';
  const alerts = `Alerts${unread > 0 ? `, ${unread} unread` : ''}`;

  return (
    <header className="z-30 flex shrink-0 items-center gap-2.5 border-b border-border bg-card px-4 py-2 max-[760px]:h-14 max-[760px]:gap-1 max-[760px]:py-0 max-[760px]:pr-2">
      {!OWN_HEADING.has(place ?? '') && <h1 className="sr-only">{title}</h1>}
      <Link href="/dashboard" aria-label="StartOva, home" className="shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <StartOvaLogo height={27} title="" />
      </Link>
      <Tag tone="amber" title="Every order is simulated at real market prices. Nothing is sent to a broker." className="max-[760px]:ml-1">Paper</Tag>

      <button type="button" id="topbar-search" onClick={() => openSearch(true)} aria-label="Search stocks, indices, F&O" className={buttonClasses({ variant: 'outline', className: cn('ml-3.5 min-w-0 max-w-[440px] flex-[1_1_200px] !justify-start !bg-bg !text-muted', wide) })}>
        <SearchIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="flex-1 truncate text-left">Search stocks, indices, F&amp;O</span>
        <Tag className="max-[1000px]:hidden">Ctrl K</Tag>
      </button>
      <span className="flex-1" />

      {signedIn && (
        <Link href={plan.href} className={cn('whitespace-nowrap text-[12px] text-accent hover:underline', wide, 'max-[1000px]:hidden')}>{plan.text}</Link>
      )}
      <button type="button" onClick={() => openTara(true)} className={buttonClasses({ variant: 'outline', className: wide })}>
        <TaraStar size={20} />
        <span className="max-[1000px]:sr-only">Ask {ASSISTANT_NAME}</span>
      </button>
      <button type="button" onClick={() => openAlerts(true)} aria-label={alerts} className={buttonClasses({ variant: 'outline', className: cn('!px-2.5', wide) })}>
        <AlertsIcon className="h-4 w-4" aria-hidden="true" />
        {unread > 0 && <span className="text-[12px]">{unread}</span>}
      </button>
      <span className={wide}><ThemeMenu /></span>
      <span className={wide}><AccountMenu plan={plan} /></span>

      <button type="button" onClick={() => openSearch(true)} aria-label="Search" className={square}><SearchIcon className="h-5 w-5" aria-hidden="true" /></button>
      <button type="button" onClick={() => openAlerts(true)} aria-label={alerts} className={cn(square, 'relative')}>
        <AlertsIcon className="h-5 w-5" aria-hidden="true" />
        {unread > 0 && <span className="absolute right-0.5 top-0.5 min-w-[16px] rounded-full bg-fill px-1 text-center text-[11px] leading-4 text-fill-on">{unread}</span>}
      </button>
      <button type="button" onClick={() => openTara(true)} aria-label={ASSISTANT_TRIGGER_LABEL} className={square}><TaraStar size={30} /></button>
    </header>
  );
}
