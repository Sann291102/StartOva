/** The menu of the console, with the right each page asks for. The server decides; this only leaves out what it would refuse. */
export type Right = 'look' | 'people' | 'help' | 'audit' | 'access' | 'billing' | 'messages' | 'agents' | 'arm' | 'collect' | 'accounts';

export interface Place {
  href: string;
  label: string;
  right: Right;
  /** The drawing of its icon, in a box of 24. */
  icon: string;
  parts?: ReadonlyArray<{ href: string; label: string; right?: Right }>;
  /** More words somebody may search for. */
  also?: string;
}

/** In the groups of the design, a line between two groups. */
export const PLACES: ReadonlyArray<ReadonlyArray<Place>> = [
  [{ href: '/', label: 'Overview', right: 'look', icon: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z', also: 'dashboard needs you emergency stop' }],
  [
    { href: '/people', label: 'People', right: 'people', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-5 16-5 16 0', parts: [{ href: '/people', label: 'All customers' }, { href: '/people/roles', label: 'Roles', right: 'accounts' }], also: 'users customers operators roles' },
    { href: '/intelligence-access', label: 'Access', right: 'access', icon: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3', also: 'intelligence give take grant' },
    { href: '/billing', label: 'Billing', right: 'billing', icon: 'M3 7h18v11H3zM12 10a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', also: 'refund payments stripe webhooks' },
    { href: '/messages', label: 'Messages', right: 'messages', icon: 'M3 6h18v13H3zM3 7l9 7 9-7', parts: [{ href: '/messages', label: 'Announcement' }, { href: '/email-templates', label: 'Email templates' }], also: 'announcement email templates' },
  ],
  [
    { href: '/execution', label: 'Execution', right: 'agents', icon: 'M7 4v3M7 15v5M5 7h4v8H5zM16 3v5M16 17v4M14 8h4v9h-4z', also: 'halt flatten why not learning' },
    { href: '/paper-book', label: 'Paper book', right: 'agents', icon: 'M5 4h14v16H5zM9 4v16', also: 'zone agent results' },
    { href: '/orders', label: 'Orders', right: 'agents', icon: 'M3 8h18v12H3zM8 8V5h8v3M3 13h18', parts: [{ href: '/orders', label: 'All paper orders' }, { href: '/agent-trades', label: 'Agent trades' }], also: 'trace profiles accounts agent trades' },
    { href: '/notebook', label: 'Notebook', right: 'agents', icon: 'M4 5h13v14H5a1 1 0 0 1-1-1zM17 9h3v9a1 1 0 0 1-3 0M7 9h7M7 13h7', parts: [{ href: '/notebook', label: 'Daily brief' }, { href: '/notebook?view=entries', label: 'Entries' }, { href: '/notebook?view=verdicts', label: 'Verdicts' }, { href: '/notebook?view=performance', label: 'Performance' }], also: 'trader ceo brief verdicts' },
  ],
  [
    { href: '/intelligence-ops', label: 'Intelligence operations', right: 'agents', icon: 'M12 3l2.2 6.3L21 12l-6.8 2.7L12 21l-2.2-6.3L3 12l6.8-2.7z', also: 'scan passes' },
    { href: '/intelligence-chart', label: 'Intelligence chart', right: 'agents', icon: 'M4 20V10M10 20V4M16 20v-7M21 20H3', also: 'zones levels' },
    { href: '/ai', label: 'Agents and AI cost', right: 'agents', icon: 'M4 5h16v11H9l-5 4z', also: 'model calls spend runs' },
    { href: '/lab', label: 'Lab', right: 'agents', icon: 'M4 12a8 8 0 1 0 3-6.2M4 4v4h4M12 8v4l3 2', also: 'observe' },
    { href: '/cognition', label: 'Cognition', right: 'agents', icon: 'M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0M4 5l5 5M20 5l-5 5M4 19l5-5M20 19l-5-5', also: 'perceptors layers' },
    { href: '/learning-platform', label: 'Question quality', right: 'agents', icon: 'M3 7l9-4 9 4-9 4zM7 9.5v5c0 1.5 10 1.5 10 0v-5M21 7v6', also: 'quiz learning templates' },
  ],
  [
    { href: '/system', label: 'Health', right: 'look', icon: 'M3 12h4l3-8 4 16 3-8h4', also: 'services requests jobs' },
    { href: '/price-display', label: 'Price display', right: 'look', icon: 'M4 20V10M10 20V4M16 20v-7M21 20H3', also: 'market data people who saw prices' },
    { href: '/footprints', label: 'Footprints', right: 'look', icon: 'M4 4h6v5H4zM4 11h6v3H4zM4 16h6v4H4zM14 4h6v3h-6zM14 9h6v5h-6zM14 16h6v4h-6z', also: 'collection options futures shares list order flow' },
    { href: '/audit', label: 'Audit', right: 'audit', icon: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z', also: 'log events sign-ins' },
    { href: '/knowledge', label: 'Knowledge', right: 'agents', icon: 'M6 6m-2.5 0a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M18 8m-2.5 0a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M10 18m-2.5 0a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M8.5 6.5l7 1M7 8.300l2.300 7.300M16.500 10l-5 6', also: 'graph vault' },
    { href: '/rules', label: 'Rules', right: 'agents', icon: 'M4 8h10M18 8h2M4 16h2M10 16h10M14 8a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0', also: 'learned rules' },
  ],
];
export const ALL_PLACES: readonly Place[] = PLACES.flat();

/** The place a path belongs to, also when it is one of its parts. */
export function placeOf(path: string): Place | undefined {
  const under = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));
  return ALL_PLACES.find((p) => under(p.href) || p.parts?.some((part) => under(part.href.split('?')[0]!)));
}

export const ROLE_NAMES: Record<string, string> = { owner: 'Owner', support: 'Support', billing: 'Billing', agents: 'Agents' };
