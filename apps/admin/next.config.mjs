/** @type {import('next').NextConfig} */

/**
 * apps/admin's data path is deliberately different from apps/web's.
 *
 * apps/web proxies `/api/*` to services/api as a transparent same-origin
 * rewrite — the browser's own bearer token goes straight through. Admin
 * cannot do that: authorization here is the shared `ADMIN_API_TOKEN`
 * (`AdminTokenGuard`, `services/api/src/auth/admin-token.guard.ts`), and that
 * secret must never reach client-side JavaScript. So admin calls services/api
 * only from Next.js Route Handlers (`src/app/api/**\/route.ts`), which read the
 * admin session from an httpOnly cookie server-side and attach
 * `x-admin-token` themselves. There is no rewrite here for that reason — every
 * admin data route is a real server-side handler, not a forward.
 */
/**
 * The website's headers without its payment and chart origins: the console loads
 * nothing from anywhere else. `unsafe-inline` for scripts is Next's own start code.
 */
const isProd = process.env.NODE_ENV === 'production';
const securityHeaders = [
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      `connect-src 'self'${isProd ? '' : ' ws: wss:'}`,
      "frame-src 'self'",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  // The StartOva logo component ships as TypeScript source from @startova/ui/brand.
  transpilePackages: ['@startova/ui'],
  allowedDevOrigins: ['*.trycloudflare.com'],
};

export default nextConfig;

