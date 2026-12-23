import { missingMailProvider } from '../mail/mail-config';

/**
 * What a production API refuses to start without.
 *
 * Each of these has a default that suits a developer's machine and misleads on a
 * server: prices are looked for on localhost, links in emails point to
 * localhost, and mail is written to the log. The service would run and look
 * healthy while customers see no prices and cannot reset a password. Stopping at
 * the start makes that a deploy error, with every missing name in one message.
 *
 * Secrets have their own check (`secret-validation.ts`), in every environment.
 */
export function requireProductionSettings(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  const missing: string[] = [];
  if (!env.DHAN_LIVE_URL?.trim()) missing.push('DHAN_LIVE_URL: the address of the price bridge. Without it every price is missing.');
  if (!env.FRONTEND_URL?.trim()) missing.push('FRONTEND_URL: the address of the website. Without it links in emails point to localhost.');
  const mail = missingMailProvider(env);
  if (mail) missing.push(mail);
  if (missing.length) {
    throw new Error(`[settings] This is a production start and it lacks:\n${missing.map((line) => `  - ${line}`).join('\n')}`);
  }
}
