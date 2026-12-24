import type { ComponentType, SVGProps } from 'react';
import {
  HomeIcon,
  TradeIcon,
  MarketsIcon,
  PortfolioIcon,
  LearningIcon,
  IntelligenceIcon,
  SettingsIcon,
  ProfileIcon,
  ResearchIcon,
  NewsIcon,
  BacktestingIcon,
  AlertsIcon,
  CalendarIcon,
  CommunityIcon,
} from './icons';

export interface NavItem {
  /** Route href. */
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** Premium surface — shows a lock/upgrade affordance until entitled (SUBSCRIPTIONS.md §4). */
  premium?: boolean;
  /** Built but not finished. Stays navigable — the route works and shows real
   *  data — while the badge sets the expectation that it is not complete. */
  comingSoon?: boolean;
  /** The parts of the place that have an address of their own. Shown beside the closed menu. */
  parts?: ReadonlyArray<{ href: string; label: string }>;
  /** Grouping for the sidebar (primary rail vs. secondary/footer). */
  group: 'primary' | 'secondary';
}

/**
 * Sidebar navigation is DRIVEN BY THIS CONFIG (Milestone 2, Step 2) — pages are
 * never hardcoded in the Sidebar component. Adding a workspace = adding a row
 * here. Order and grouping are the navigation contract; the icon rail renders
 * exactly this list, and so do the top bar's page title, the search palette
 * and the assistant's destination registry.
 *
 * Items map to real routes: some already exist (trade, sentinel, profile),
 * some are new in M2 (dashboard, markets, portfolio, learning, settings).
 * Sentinel is `premium` — always visible, gated at use (the brief's "users
 * always see Sentinel").
 *
 * This config governs the PUBLIC workspace only. The admin portal at /admin is
 * deliberately absent from it and from every other public surface: it has its
 * own shell, its own nav, and is reachable only by typing the URL while holding
 * a session that passes the server-side admin check.
 */
export const NAV_ITEMS: NavItem[] = [
  // ── PRIMARY: the canonical StartOva product areas, in the canonical order ──
  //
  // "Home" is a LABEL, not a new page. The route is still `/dashboard` and the
  // component behind it is the same Market Workspace it always was — see
  // `app/(workspace)/home/page.tsx`, which is a redirect to it, not a second
  // implementation. Renaming the route would have broken the post-sign-in
  // redirect, the error page's escape hatch, the assistant's route list and a
  // test that asserts the exact string; renaming the label broke nothing.
  { href: '/dashboard', label: 'Home', icon: HomeIcon, group: 'primary' },
  {
    href: '/markets', label: 'Markets', icon: MarketsIcon, group: 'primary',
    parts: [
      { href: '/markets', label: 'List' },
      { href: '/markets/map', label: 'Map' },
      { href: '/markets/performance', label: 'Performance' },
      { href: '/markets/scans', label: 'Scans' },
      { href: '/markets/flow', label: 'Institutional flow' },
      { href: '/markets/watchlists', label: 'Watchlists' },
    ],
  },
  { href: '/portfolio', label: 'Portfolio', icon: PortfolioIcon, group: 'primary' },
  {
    href: '/trade', label: 'Trade', icon: TradeIcon, group: 'primary',
    parts: [
      { href: '/trade', label: 'Chart' },
      { href: '/discipline', label: "Today's limits" },
    ],
  },
  // StartOva Intelligence, the primary customer-facing intelligence product
  // (owner direction 2026-12-21). Sits with the core areas, ahead of AI
  // Sentinel. `premium` like Sentinel: always visible, gated at use. The page
  // asks `GET /workstation/access` which view to draw, and every
  // `/workstation/*` route enforces the same rule server-side
  // (IntelligenceAccessGuard), so this row grants nothing by itself.
  { href: '/intelligence', label: 'Intelligence', icon: IntelligenceIcon, premium: true, group: 'primary', parts: [{ href: '/intelligence', label: 'Stage' }, { href: '/intelligence/plans', label: 'Plans' }] },
  // "AI Sentinel" left the sidebar in PR D (owner decision 2026-12-21): the
  // customer Sentinel workspace is retired and its reading lives in
  // Intelligence. `/sentinel` still resolves (subscribers are sent on to
  // /intelligence; others see the plans, which unlock Intelligence).
  {
    href: '/learning', label: 'Learning', icon: LearningIcon, group: 'primary',
    parts: [
      { href: '/learning', label: 'Continue' },
      { href: '/learning/library', label: 'Library' },
      { href: '/learning/strategies', label: 'Strategies' },
      { href: '/learning/progress', label: 'Progress' },
    ],
  },
  // Badged SOON and honest about it: the engine in services/api/src/backtest
  // has no screen, so `/backtesting` is a page that says so and points at what
  // does exist.
  { href: '/backtesting', label: 'Backtesting', icon: BacktestingIcon, comingSoon: true, group: 'primary' },
  // Research is the existing /research workspace, unchanged. There is no
  // separate "Analytics" page in apps/web to rename — `services/analytics` and
  // `lib/analytics.ts` are a telemetry service and a click logger, neither of
  // them a user-facing surface, and both keep their names.
  { href: '/research', label: 'Research', icon: ResearchIcon, group: 'primary' },
  { href: '/news', label: 'News', icon: NewsIcon, group: 'primary' },
  // Alerts is the real notification feed (`GET /notifications`) under the name
  // traders use for it. `/alerts` redirects here so both names work.
  { href: '/notifications', label: 'Alerts', icon: AlertsIcon, group: 'primary' },
  // Real NSE corporate-event data (`GET /nse/events`) plus the live segment
  // status. Not a personal calendar — there is no store for user reminders,
  // and the page says so instead of offering an "add event" that drops input.
  { href: '/calendar', label: 'Calendar', icon: CalendarIcon, group: 'primary' },
  // New product area. No community backend exists, so the page is an honest
  // empty state describing what it will be — no seeded posts, no fake members.
  { href: '/community', label: 'Community', icon: CommunityIcon, comingSoon: true, group: 'primary' },

  // ── SECONDARY ────────────────────────────────────────────────────────────
  //
  // Crypto and Forex used to sit here. The comment that put them here said it
  // outright — "they are venues, which is why they sit next to each other
  // under Markets' concern" — and that reasoning has now been followed the
  // rest of the way: a venue belongs INSIDE Markets, next to Indices and
  // Commodities, not as two more entries in the product-area rail.
  //
  // They are still real, working surfaces (Binance / Twelve Data, see
  // services/api/src/crypto) and nothing was hidden. Both are tabs on
  // /markets, reached with the ₹/$ currency switch, and /crypto and /forex
  // redirect there so every existing link and bookmark still resolves.
  //
  {
    href: '/settings', label: 'Settings', icon: SettingsIcon, group: 'secondary',
    parts: [
      { href: '/settings/account', label: 'Security' },
      { href: '/settings/appearance', label: 'Appearance' },
      { href: '/settings/preferences', label: 'Preferences' },
      { href: '/settings/trading', label: 'Trading' },
      { href: '/settings/notifications', label: 'Notifications' },
      { href: '/settings/privacy', label: 'Privacy' },
      { href: '/settings/integrations', label: 'Integrations' },
      { href: '/settings/how-to-use', label: 'How to use' },
      { href: '/settings/help', label: 'Help' },
      { href: '/settings/legal', label: 'Legal' },
      { href: '/settings/about', label: 'About' },
    ],
  },
  { href: '/profile', label: 'Profile', icon: ProfileIcon, group: 'secondary' },
];

/** The menu entry a page belongs to. The longest match wins, so only one entry is lit. */
export function activeNavHref(pathname: string): string | undefined {
  if (pathname === '/discipline') return '/trade';
  return NAV_ITEMS.map((i) => i.href)
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
}

/**
 * User-facing renames that must not break an existing URL.
 *
 * Each entry is served by a tiny route file that redirects — see
 * `app/(workspace)/home` and `app/(workspace)/alerts`. Listed here so the set
 * is visible in one place rather than discovered by grepping the route tree.
 *
 *   /home      -> /dashboard                       "Dashboard" is labelled "Home"
 *   /alerts    -> /notifications                   "Notifications" is labelled "Alerts"
 *   /crypto    -> /markets?cat=crypto              Crypto is a Markets venue, not a page
 *   /forex     -> /markets?cat=forex               Forex is a Markets venue, not a page
 *   /universe  -> /markets                         Catalogue removed, not replaced
 *   /orders    -> /portfolio                       Always a Portfolio section
 *   /positions -> /portfolio                       Always a Portfolio section
 *   /reports   -> /settings/privacy#data-export    Its CSVs moved there
 *
 * Several carry a query string or an anchor, which is why they redirect rather
 * than simply being renamed: the destination is a tab within Markets (`?cat=`
 * selects it — see CATEGORY_BY_PARAM in MarketsWorkspace) or a card within a
 * settings page.
 *
 * The last four were added on 2026-12-10, when those four pages were removed
 * at the owner's request. Listing them here is not bookkeeping: every key in
 * this map is asserted addressable by `destinations.test.ts`, so "open orders"
 * still takes you somewhere true (Portfolio) instead of falling through the
 * assistant's command cascade to a sentence about a missing analysis engine —
 * the failure the note at the top of destinations.ts records.
 */
export const NAV_ALIASES: Record<string, string> = {
  '/home': '/dashboard',
  '/alerts': '/notifications',
  '/crypto': '/markets?cat=crypto',
  '/forex': '/markets?cat=forex',
  '/universe': '/markets',
  '/orders': '/portfolio',
  '/positions': '/portfolio',
  '/reports': '/settings/privacy#data-export',
};

/** Routes that must NOT get the workspace chrome (auth / marketing). */
export const BARE_ROUTES = ['/', '/login', '/signup', '/signed-out'];

export function isBareRoute(pathname: string): boolean {
  return BARE_ROUTES.includes(pathname);
}

/**
 * Routes that render their own dedicated shell instead of the shared
 * Sidebar/TopBar/Ticker/FloatingAI chrome. Reverted for `/sentinel` on
 * 2026-07-21 — a first pass removed all chrome there (see archive/README.md
 * for `SentinelShell.tsx`), but that left no way to navigate back out to the
 * rest of the app, a dead end rather than "standalone." The Sidebar/TopBar
 * now wrap `/sentinel` like every other route; the redesigned page content
 * (Day Classification / Market Context / Live Safety Feed) is unaffected.
 * Left this mechanism in place, empty, in case a real standalone-shell need
 * comes up again.
 */
// Admin has been migrated to apps/admin (port 3001) — a fully separate Next.js
// app with its own server, session cookie, and no dependency on the web shell.
// STANDALONE_ROUTES is kept for any future routes that need to opt out of the
// trader chrome without being a full separate app.
export const STANDALONE_ROUTES: string[] = [];

export function isStandaloneRoute(pathname: string): boolean {
  return STANDALONE_ROUTES.some((r) => pathname === r || pathname.startsWith(r + '/'));
}
