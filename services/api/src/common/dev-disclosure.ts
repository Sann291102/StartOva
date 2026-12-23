/**
 * May a response carry a one-time code or a verification link?
 *
 * Only outside production, where it lets a developer finish a sign-in without a
 * mail or SMS account. In production the answer is always no: a code in a
 * response proves nothing about who controls the address, and hands the account
 * to whoever asked.
 *
 * This is the second of two conditions. The first is the sender's `preview`
 * (nothing was dispatched), see `OtpService.request`.
 */
export function mayDiscloseDevSecrets(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== 'production';
}
