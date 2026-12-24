'use client';

import Link from 'next/link';
import { Button } from '@startova/ui';
import { AccountMenuName, MoreTile } from '@/components/shell/MoreParts';
import { logOut } from '@/components/shell/AccountMenu';
import { NAV_ITEMS } from '@/components/shell/nav-config';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';

const TILES = ['/portfolio', '/intelligence', '/research', '/news', '/calendar', '/notifications', '/backtesting', '/community'];
const LINES = [
  { href: '/markets/watchlists', label: 'Watchlists' },
  { href: '/discipline', label: "Today's limits" },
  { href: '/settings', label: 'Settings' },
  { href: '/settings/how-to-use', label: 'How to use' },
  { href: '/settings/help', label: 'Help' },
  { href: '/settings/legal', label: 'Legal' },
];
const THEMES = ['dark', 'light', 'high-contrast'] as const;

/** The places that do not fit in the bar of a phone (board "Phone-More"). */
export default function MorePage() {
  const theme = useWorkspaceStore((s) => s.theme);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const next = THEMES[(THEMES.findIndex((t) => t === theme) + 1) % THEMES.length]!;
  return (
    <div className="mx-auto flex max-w-[560px] flex-col px-4 py-3.5">
      <AccountMenuName />
      <ul className="grid grid-cols-3 gap-2 py-4">
        {TILES.map((href) => <MoreTile key={href} item={NAV_ITEMS.find((i) => i.href === href)!} />)}
      </ul>
      <ul>
        {LINES.map(({ href, label }) => (
          <li key={href}><Link href={href} className="flex min-h-[46px] items-center border-b border-border text-[14px] text-text focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">{label}</Link></li>
        ))}
      </ul>
      <div className="flex gap-2 py-3.5">
        <Button variant="outline" className="min-h-[44px]" onClick={() => setTheme(next)}>Change theme</Button>
        <Button variant="outline" className="min-h-[44px]" onClick={() => void logOut()}>Log out</Button>
      </div>
    </div>
  );
}
