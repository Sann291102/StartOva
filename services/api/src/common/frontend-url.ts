/**
 * The website address used in links and redirects.
 *
 * `FRONTEND_URL` may hold several addresses separated by commas: `main.ts`
 * reads all of them as allowed browser origins. A link can only carry one, so
 * everything that builds a link takes the first.
 */
export function primaryFrontendUrl(env: NodeJS.ProcessEnv = process.env): string {
  const first = (env.FRONTEND_URL || '')
    .split(',')
    .map((part) => part.trim())
    .find(Boolean);
  return (first || 'http://localhost:3000').replace(/\/+$/, '');
}

/**
 * May a page of this origin use the API? In production only the addresses in
 * `FRONTEND_URL`. In development also any port of this machine (the web dev
 * server picks one) and a tunnel.
 */
export function isAllowedOrigin(origin: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const listed = (env.FRONTEND_URL || 'http://localhost:3000').split(',').map((part) => part.trim()).filter(Boolean);
  if (listed.includes(origin)) return true;
  return env.NODE_ENV !== 'production' && (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || origin.endsWith('.trycloudflare.com'));
}
