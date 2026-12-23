import { ASSISTANT_NAME } from '../assistant/identity';
import { NAV_ITEMS } from '@/components/shell/nav-config';
import { DEFAULT_WATCHLIST, HEADLINE_INDICES, NOTABLE_STOCKS, TICKER_EXTRA_INDICES } from '@/lib/reference/instruments';
import { FO_STOCK_UNIVERSE } from '@/lib/reference/foUniverse';
import { ALL_NSE_INDICES } from '@/lib/reference/nseIndices';
import { LEARNING_PATH_NAMES, LEARNING_TOPICS } from '@/lib/reference/learning';
import type { SearchContext, SearchProvider, SearchResult } from './types';

function matches(query: string, ...haystack: string[]): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return haystack.some((h) => h.toLowerCase().includes(q));
}

// ---------------------------------------------------------------------------
// Pages: the menu and the parts of its places. A page added to nav-config is
// found here by itself.
// ---------------------------------------------------------------------------
const PAGES = NAV_ITEMS.flatMap((item) => [
  { title: item.label, href: item.href },
  ...(item.parts ?? []).filter((p) => p.href !== item.href).map((p) => ({ title: `${item.label}, ${p.label}`, href: p.href })),
]);
const navigationProvider: SearchProvider = {
  id: 'navigation',
  label: 'Go to',
  search: (query, ctx) =>
    PAGES.filter((page) => (query ? matches(query, page.title) : !page.title.includes(',')))
      .slice(0, query ? 6 : 14)
      .map(({ title, href }) => ({ id: `nav-${title}`, title, subtitle: 'Page', href, action: () => ctx.navigate(href) })),
};

// ---------------------------------------------------------------------------
// Stocks & indices — deduplicated by symbol/name. `FO_STOCK_UNIVERSE` (every
// NSE F&O-eligible stock) and `ALL_NSE_INDICES` (every NSE index) make the
// full real symbol universe searchable, not just the ~15 hand-picked
// mock-priced entries — see lib/mock/foUniverse.ts and lib/mock/indices.ts.
// ---------------------------------------------------------------------------
const ALL_SYMBOLS = (() => {
  const map = new Map<string, string>();
  for (const q of [...HEADLINE_INDICES, ...TICKER_EXTRA_INDICES]) map.set(q.symbol, q.name);
  for (const w of DEFAULT_WATCHLIST) map.set(w.symbol, w.name);
  for (const m of NOTABLE_STOCKS) map.set(m.symbol, m.name);
  for (const s of FO_STOCK_UNIVERSE) map.set(s.symbol, s.name);
  for (const idx of ALL_NSE_INDICES) if (!map.has(idx.name)) map.set(idx.name, idx.name);
  return Array.from(map.entries()).map(([symbol, name]) => ({ symbol, name }));
})();

const stockProvider: SearchProvider = {
  id: 'stocks',
  label: 'Stocks and indices',
  search: (query, ctx) => {
    if (!query) return [];
    // What begins with the words comes before what only has them inside.
    const q = query.toLowerCase();
    return ALL_SYMBOLS.filter((s) => matches(query, s.symbol, s.name))
      .sort((a, b) => Number(b.symbol.toLowerCase().startsWith(q)) - Number(a.symbol.toLowerCase().startsWith(q)))
      .slice(0, 6)
      .map((s) => ({ ...s, href: `/trade?symbol=${encodeURIComponent(s.symbol)}` }))
      .map((s) => ({
        id: `sym-${s.symbol}`,
        title: s.symbol,
        subtitle: s.name === s.symbol ? 'Open chart' : `${s.name}, open chart`,
        href: s.href,
        action: () => {
          ctx.setSelectedSymbol(s.symbol);
          ctx.navigate(s.href);
        },
      }));
  },
};

// ---------------------------------------------------------------------------
// Learning topics
// ---------------------------------------------------------------------------
const learningProvider: SearchProvider = {
  id: 'learning',
  label: 'Lessons',
  search: (query, ctx) => {
    if (!query) return [];
    const cats = LEARNING_TOPICS.filter((c) => matches(query, c.name));
    const paths = LEARNING_PATH_NAMES.filter((name) => matches(query, name)).map((name) => ({ name }));
    const results: SearchResult[] = [
      ...paths.map((p) => ({
        id: `learn-path-${p.name}`,
        title: p.name,
        subtitle: 'Learning path',
        href: '/learning',
        action: () => ctx.navigate('/learning'),
      })),
      ...cats.map((c) => ({
        id: `learn-cat-${c.name}`,
        title: c.name,
        subtitle: c.tier,
        href: '/learning',
        action: () => ctx.navigate('/learning'),
      })),
    ];
    return results.slice(0, 4);
  },
};

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
const commandsProvider: SearchProvider = {
  id: 'commands',
  label: 'Do',
  search: (query, ctx) => {
    const command = (id: string, title: string, action: () => void, subtitle = 'Command'): SearchResult => ({ id: `cmd-${id}`, title, subtitle, action });
    const all: SearchResult[] = [
      command('theme-dark', 'Change theme: dark', () => ctx.setTheme('dark')),
      command('theme-light', 'Change theme: light', () => ctx.setTheme('light')),
      command('theme-hc', 'Change theme: high contrast', () => ctx.setTheme('high-contrast')),
      command('theme-system', 'Change theme: as the device', () => ctx.setTheme('system')),
      command('sidebar', 'Open or close the menu', ctx.toggleSidebar, '['),
      command('notifications', 'Show alerts and notifications', ctx.openNotifications),
      command('shortcuts', 'Keyboard shortcuts', ctx.openShortcutsHelp, '?'),
      command('reset-layout', 'Reset workspace layout', ctx.resetLayout),
      command('new-tab', 'New workspace tab', ctx.newWorkspaceTab),
      { id: 'cmd-upgrade', title: 'StartOva Intelligence plans', subtitle: 'Plans and prices', href: '/intelligence/plans', action: () => ctx.navigate('/intelligence/plans') },
    ];
    if (!query) return [];
    return [...all.filter((c) => matches(query, c.title)), command('ask', `Ask ${ASSISTANT_NAME} about "${query}"`, () => ctx.askAssistant(query))];
  },
};

export const SEARCH_PROVIDERS: SearchProvider[] = [stockProvider, navigationProvider, learningProvider, commandsProvider];

export function runSearch(query: string, ctx: SearchContext): Array<{ provider: SearchProvider; results: SearchResult[] }> {
  return SEARCH_PROVIDERS.map((provider) => ({ provider, results: provider.search(query.trim(), ctx) })).filter(
    (g) => g.results.length > 0,
  );
}
