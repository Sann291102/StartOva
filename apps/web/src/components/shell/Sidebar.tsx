'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Tag, cn } from '@startova/ui';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { NAV_ITEMS, activeNavHref, type NavItem } from './nav-config';
import { RailArrowIcon } from './icons';

/**
 * The router fetches every page of this menu ahead of time. These two are the
 * largest (about 90 KB together), so they are fetched when they are opened, and
 * every other page is that much lighter.
 */
const FETCHED_ON_CLICK = new Set(['/research', '/intelligence']);

const entry =
  'flex h-10 w-full items-center gap-2.5 rounded-control px-2.5 text-[14px] hover:bg-hover ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent';

/** One place of the menu. In the closed rail its parts open beside it, for a pointer and for the keyboard. */
function RailItem({ item, active, open }: { item: NavItem; active: boolean; open: boolean }) {
  const Icon = item.icon;
  return (
    <li className="group relative">
      <Link
        href={item.href}
        prefetch={FETCHED_ON_CLICK.has(item.href) ? false : undefined}
        aria-label={item.label}
        aria-current={active ? 'page' : undefined}
        className={cn(entry, active ? 'bg-accent-bg font-semibold text-accent' : 'text-text')}
      >
        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
        {open && <span className="whitespace-nowrap">{item.label}</span>}
        {open && item.premium && <Tag tone="accent" className="ml-auto">Pro</Tag>}
        {open && item.comingSoon && <Tag className="ml-auto">Soon</Tag>}
      </Link>
      {!open && (
        // `before` bridges the gap, so the pointer can travel to the card without closing it.
        <div className="absolute left-11 top-0 z-20 ml-1 hidden min-w-[190px] flex-col rounded-lg border border-border2 bg-card p-2 shadow-elev2 before:absolute before:-left-2.5 before:top-0 before:h-10 before:w-2.5 before:content-[''] group-focus-within:flex group-hover:flex [@media(max-height:760px)]:!hidden">
          <span className="flex items-center gap-2 px-2 pb-1.5 pt-1 text-[14px] font-bold text-text">
            {item.label}
            {item.premium && <Tag tone="accent">Pro</Tag>}
            {item.comingSoon && <Tag>Soon</Tag>}
          </span>
          {item.parts?.map((part) => (
            <Link key={part.href} href={part.href} prefetch={false} className="rounded-tag px-2 py-1.5 text-[13px] text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
              {part.label}
            </Link>
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * The menu at the left of every page inside the app (board "Home-Menu-Open"): a
 * rail of icons that opens to icons with names. The choice is remembered. On a
 * phone its place is taken by the bar at the bottom, see PhoneBar.
 */
export function Sidebar() {
  const active = activeNavHref(usePathname());
  const open = !useWorkspaceStore((s) => s.sidebarCollapsed);
  const toggle = useWorkspaceStore((s) => s.toggleSidebar);
  const group = (name: NavItem['group']) => (
    <ul className="flex flex-col gap-0.5">
      {NAV_ITEMS.filter((i) => i.group === name).map((item) => <RailItem key={item.href} item={item} active={item.href === active} open={open} />)}
    </ul>
  );
  return (
    <nav
      aria-label="Main"
      data-open={open}
      className={cn('z-[12] flex shrink-0 flex-col gap-0.5 border-r border-border bg-bg p-2 max-[760px]:hidden [@media(max-height:760px)]:overflow-y-auto', open ? 'w-[204px]' : 'w-14')}
    >
      <button type="button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={toggle} className={cn(entry, 'shrink-0 text-accent')}>
        <RailArrowIcon className={cn('h-[18px] w-[18px] shrink-0', open && 'rotate-180')} aria-hidden="true" />
        {open && <span>Close menu</span>}
      </button>
      {group('primary')}
      <span className="mx-1 my-1.5 h-px shrink-0 bg-border" />
      {group('secondary')}
    </nav>
  );
}
