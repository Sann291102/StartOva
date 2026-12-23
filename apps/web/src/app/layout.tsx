// Design tokens first (defines the CSS vars), then app globals that consume them.
import '@startova/ui/styles.css';
import './globals.css';
import { QueryProvider } from '@/components/providers/QueryProvider';
import { siteUrl } from '@/lib/site';
import { STORAGE_MIGRATION_SCRIPT } from '@/lib/storage-migration';

/**
 * `metadataBase` resolves the relative canonicals the legal pages declare. It
 * is CONDITIONAL because StartOva has no established public domain — see
 * lib/site.ts. Unset, Next emits relative canonicals, which is correct;
 * inventing a host here would tell crawlers the canonical copy of every page
 * lives somewhere StartOva does not control.
 */
export const metadata = {
  // The social banner is declared only alongside metadataBase: an og:image must
  // be an absolute URL, and without a configured origin Next would resolve it
  // against http://localhost:3000 — a guessed host, exactly what site.ts forbids.
  ...(siteUrl()
    ? {
        metadataBase: siteUrl()!,
        openGraph: {
          siteName: 'StartOva',
          images: [{ url: '/brand/startova-social-banner-1200x630.png', width: 1200, height: 630, alt: 'StartOva' }],
        },
      }
    : {}),
  title: 'StartOva — Autonomous market research and paper execution',
  description:
    'Market analysis, strategy research, risk controls and autonomous paper trading for Indian markets. Simulated execution only — never investment advice.',
  applicationName: 'StartOva',
};

// Runs before paint, before React hydrates — reads the persisted theme choice
// (Milestone 3 Theme Engine) straight from localStorage and applies it to
// <html> so there's no dark→light (or vice versa) flash on load. Static
// string, no interpolated data, so inlining it is safe (the standard
// next-themes-style no-FOUC pattern). Falls back to 'dark' (this app's
// default) if nothing is stored yet or JSON parsing fails for any reason.
//
// It also resolves the 'system' choice here rather than waiting for React,
// using the same rule as `resolveTheme()` in lib/store/workspaceStore.ts
// (prefers-color-scheme: light -> light, everything else -> dark). If the two
// ever disagree the result is precisely the flash this script exists to
// prevent, so change them together.
//
// The stored candle colours are applied in the same pass. They live in the
// server-backed preference document, but a copy is mirrored to localStorage
// (see SettingsEffects) for exactly this reason: the chart mounts long before
// GET /auth/preferences resolves, and repainting every candle a second later
// is worse than the one-frame-late colours it replaces.
const THEME_INIT_SCRIPT = `(function(){try{var r=localStorage.getItem('startova-workspace-v1');var t='dark';if(r){var p=JSON.parse(r);if(p&&p.state&&p.state.theme)t=p.state.theme;}if(t==='system'){t=(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches)?'light':'dark';}document.documentElement.setAttribute('data-theme',t);var c=localStorage.getItem('startova-candle-colors-v1');if(c){var d=JSON.parse(c);if(d&&/^#[0-9a-fA-F]{3,6}$/.test(d.up||'')){document.documentElement.style.setProperty('--candle-up',d.up);document.documentElement.setAttribute('data-candle-up',d.up);}if(d&&/^#[0-9a-fA-F]{3,6}$/.test(d.down||'')){document.documentElement.style.setProperty('--candle-down',d.down);document.documentElement.setAttribute('data-candle-down',d.down);}}}catch(e){}})();`;

const SESSION_REDIRECT_SCRIPT = `(function(){try{var p=location.pathname;if(p!=='/'&&p!=='')return;var t=sessionStorage.getItem('startova_token');if(t&&document.cookie.indexOf('tw_auth=')===-1){document.cookie='tw_auth=1; path=/; max-age=2592000; SameSite=Lax';}if(!t&&!sessionStorage.getItem('startova_tab_claimed')){t=localStorage.getItem('startova_token');}var c=document.cookie.indexOf('tw_auth=')!==-1;if(t&&!c){['startova_token','startova_session','startova_refresh_token'].forEach(function(k){sessionStorage.removeItem(k);localStorage.removeItem(k);});return;}if(t&&c&&location.search.indexOf('next=')===-1){location.replace('/dashboard');}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Dark-first default (Genesis brief) via the static attribute below; the
  // inline script above overrides it pre-paint if a different theme was
  // persisted. suppressHydrationWarning on <html> is required for this exact
  // pattern — React would otherwise warn that the attribute it rendered
  // ('dark') doesn't match what the script may have already set in the DOM.
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        {/* First: moves storage keys saved under their old names to the current ones before anything reads them. */}
        <script dangerouslySetInnerHTML={{ __html: STORAGE_MIGRATION_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: SESSION_REDIRECT_SCRIPT }} />
      </head>
      {/* No AppFrame here. The workspace shell lives in `(workspace)/layout.tsx`
          so that which routes get chrome is decided by the route tree rather
          than by a pathname compared at render time — see that file for the
          bug this prevents.

          QueryProvider IS here, and has to be: it owns the cache that has to
          outlive every client-side navigation. Mounted any deeper it would be
          remounted by the navigations it exists to survive. It wraps
          EVERYTHING, workspace and bare routes alike, so there is exactly one
          cache per tab. */}
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
