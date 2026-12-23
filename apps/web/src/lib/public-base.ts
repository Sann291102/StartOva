/**
 * Where the browser should send API and feed requests.
 *
 * `NEXT_PUBLIC_*` values are fixed when the bundle is built. A local setup uses
 * `http://localhost:4000`, which is right only for a page opened on that same
 * machine. The same page opened through a tunnel or a LAN address would ask the
 * VISITOR's device for port 4000, and sign-in fails with "Couldn't reach the
 * StartOva server".
 *
 * So a loopback target is used only by a loopback page, and for the API only by
 * one of the same name. Any other page goes
 * through the web origin's own proxy (`/api`, `/feed` in next.config.mjs), as
 * production does. A non-loopback or relative setting is always respected.
 */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);

function isLoopback(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.localhost');
}

export function resolvePublicBase(
  configured: string,
  proxyPath: '/api' | '/feed',
  pageHostname: string | undefined = typeof window === 'undefined' ? undefined : window.location.hostname,
): string {
  if (!pageHostname) return configured;
  try {
    const { hostname } = new URL(configured);
    if (!isLoopback(hostname)) return configured;
    // `localhost` and `127.0.0.1` are two sites to a browser: the sign-in cookie
    // of one is not sent from a page of the other.
    const direct = isLoopback(pageHostname) && (proxyPath === '/feed' || hostname === pageHostname);
    return direct ? configured : proxyPath;
  } catch {
    // A relative value such as `/api` is already same-origin.
    return configured;
  }
}
