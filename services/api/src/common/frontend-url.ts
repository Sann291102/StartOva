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
