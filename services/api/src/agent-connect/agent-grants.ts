import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The rules of letting a person's own AI program in, without a database or a
 * request. OAuth 2.1 as the Model Context Protocol asks for it, kept small: one
 * known program name, no secret, proof keys always, and answers only to this
 * person's own computer.
 */

/**
 * The one program that may ask. It is public and proves nothing; the proof key and
 * the person's own press on "Allow" do. Programs cannot register themselves.
 */
export const AGENT_CLIENT = { id: 'startova-agent', name: 'An AI program on your computer' } as const;
/** What a connection may do. One right, because the list of tools is fixed and short. */
export const AGENT_SCOPE = 'startova:research';

export const CODE_MS = 2 * 60_000;
export const ACCESS_MS = 60 * 60_000;
export const REFRESH_MS = 30 * 24 * 60 * 60_000;
/** However often it renews, after this the person is asked again. */
export const CONNECTION_MS = 90 * 24 * 60 * 60_000;
/** Two windows of one program can renew at the same moment. Later than this, a used key was copied. */
export const REUSE_GRACE_MS = 60_000;

/** On unless switched off, except in production: there it has to be switched on. Off, every route answers 404. */
export function agentConnectOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const set = (env.AGENT_CONNECT ?? '').trim().toLowerCase();
  return set ? set === 'on' : env.NODE_ENV !== 'production';
}

/** The address programs know this server by. */
export function issuer(env: NodeJS.ProcessEnv = process.env): string {
  return (env.API_PUBLIC_URL || `http://localhost:${env.API_PORT || env.PORT || 4000}`).replace(/\/+$/, '');
}
export const resourceOf = (base: string) => `${base}/mcp`;

export const newSecret = (): string => randomBytes(32).toString('base64url');
/** Only this is stored. The secrets are random and long, so a plain hash is enough. */
export const fingerprint = (secret: string): string => createHash('sha256').update(secret).digest('hex');

/** The answer goes back to a program on the same computer, on any port and nowhere else. */
export function isOwnComputer(redirect: string): boolean {
  let url: URL;
  try {
    url = new URL(redirect);
  } catch {
    return false;
  }
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !url.username && !url.password && !url.hash && !url.search && url.pathname === '/callback';
}

export interface AskToConnect {
  redirectUri: string;
  challenge: string;
  state: string | null;
}
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Reads what a program asks for. `problem` is for the page only: nothing is sent to an
 * address that did not pass.
 */
export function readAsk(q: Record<string, unknown>, base: string): { ok: true; ask: AskToConnect } | { ok: false; problem: string } {
  const no = (problem: string) => ({ ok: false as const, problem });
  if (text(q.client_id) !== AGENT_CLIENT.id) return no('This program is not known to StartOva.');
  if (!isOwnComputer(text(q.redirect_uri))) return no('The answer would not go to your own computer.');
  if (text(q.response_type) !== 'code') return no('The program asked in a way StartOva does not offer.');
  if (text(q.code_challenge_method) !== 'S256' || !/^[\w-]{43}$/.test(text(q.code_challenge))) return no('The program did not send the proof that protects your sign-in.');
  if (q.resource !== undefined && !sameResource(q.resource, base)) return no('The program asked for another server.');
  if (q.scope !== undefined && text(q.scope).split(' ').some((s) => s && s !== AGENT_SCOPE)) return no('The program asked for more than StartOva gives.');
  const state = text(q.state);
  if (state.length > 1_000) return no('The program sent something StartOva cannot read.');
  return { ok: true, ask: { redirectUri: text(q.redirect_uri), challenge: text(q.code_challenge), state: state || null } };
}

/** A missing one counts as ours, a wrong one never does. */
export const sameResource = (resource: unknown, base: string): boolean => [resourceOf(base), `${resourceOf(base)}/`].includes(text(resource));

/** Where the browser goes with the answer. `iss` lets the program see that it came from here. */
export function answerTo(ask: AskToConnect, base: string, answer: { code: string } | { error: 'access_denied' }): string {
  const url = new URL(ask.redirectUri);
  for (const [k, v] of Object.entries(answer)) url.searchParams.set(k, v);
  if (ask.state) url.searchParams.set('state', ask.state);
  url.searchParams.set('iss', base);
  return url.toString();
}

/** The program that began is the one that ends: it knows the word behind the challenge. */
export function provesChallenge(verifier: unknown, challenge: string): boolean {
  const word = text(verifier);
  if (!/^[\w.~-]{43,128}$/.test(word)) return false;
  const made = Buffer.from(createHash('sha256').update(word).digest('base64url')), asked = Buffer.from(challenge);
  return made.length === asked.length && timingSafeEqual(made, asked);
}

/** `/.well-known/oauth-authorization-server` */
export const serverCard = (base: string, page: string) => ({
  issuer: base,
  authorization_endpoint: page,
  token_endpoint: `${base}/agents/token`,
  revocation_endpoint: `${base}/agents/revoke`,
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  scopes_supported: [AGENT_SCOPE],
  authorization_response_iss_parameter_supported: true,
});
/** `/.well-known/oauth-protected-resource` */
export const resourceCard = (base: string) => ({ resource: resourceOf(base), authorization_servers: [base], scopes_supported: [AGENT_SCOPE], bearer_methods_supported: ['header'], resource_name: 'StartOva' });
export const challengeHeader = (base: string, error?: 'invalid_token') => `Bearer ${error ? `error="${error}", ` : ''}resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="${AGENT_SCOPE}"`;
