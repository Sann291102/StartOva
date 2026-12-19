/* eslint-disable no-console */
import { createHash } from 'crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { createInterface } from 'readline';
import { config as loadEnv } from 'dotenv';

/**
 * Dhan access-token lifecycle, from the command line.
 *
 * Dhan's data token is valid for one trading day, and minting a new one needs
 * an interactive Dhan login (with Dhan's own 2FA) every day. That step cannot
 * and must not be automated away. Everything around it can, and this tool does
 * it:
 *
 *   npm run dhan:login      THE DAILY COMMAND. Opens the Dhan login, takes the
 *                           redirect URL you paste back, exchanges it for a
 *                           token, installs it in the root .env, waits for the
 *                           live-feed bridge to switch to it, and verifies with
 *                           Dhan and the feed that data is flowing.
 *   npm run dhan:status     What the installed token says (expiry), and what
 *                           the bridge is holding. Changes nothing.
 *   npm run dhan:verify     The verification half of `login` on its own.
 *   npm run dhan:set        Install a token copied from web.dhan.co. Reads it
 *                           from a prompt, never from the command line (a
 *                           command-line argument lands in shell history and
 *                           in the process list).
 *   npm run dhan:consent / dhan:token -- "<url>"   The two halves of `login`,
 *                           kept for scripts that already use them.
 *
 * The login happens in the user's own browser, at Dhan, under their own
 * credentials. Nothing here ever handles a Dhan password, and no token is ever
 * printed: tokens are identified by a 12-character sha256 fingerprint.
 *
 * ONE TOKEN SOURCE. The token is written to the repository root `.env` only.
 * The bridge, the API and Sentinel all read that file (the bridge and the API
 * re-read it from disk, so no restart is needed). This tool used to also write
 * three per-service `.env` files, which none of the services read for the
 * token, so copies could drift.
 *
 * NO RESTART. The bridge watches the file and swaps a new token into its live
 * WebSocket within about 30 seconds (see `DhanMarketFeed.updateAccessToken`).
 */

const DHAN_AUTH = 'https://auth.dhan.co';
const DHAN_API = 'https://api.dhan.co/v2';

/** Env files read for the app credentials (app id / secret / client id). */
const CREDENTIAL_ENV_FILES = ['.env', 'services/market-data/.env', 'services/api/.env', 'services/sentinel/.env'];

function repoRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 10; i++) {
    if (existsSync(resolve(dir, 'services')) && existsSync(resolve(dir, 'packages'))) return dir;
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(__dirname, '../../..');
}

const ROOT = repoRoot();
const ROOT_ENV = resolve(ROOT, '.env');

function readEnv(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return loadEnv({ path, processEnv: {} as NodeJS.ProcessEnv }).parsed ?? {};
}

/** Load the app credentials without letting a later file clobber an earlier. */
function loadCredentials(): { appId: string; appSecret: string; clientId: string; bridgeUrl: string } {
  const merged: Record<string, string> = {};
  for (const rel of CREDENTIAL_ENV_FILES) {
    for (const [k, v] of Object.entries(readEnv(resolve(ROOT, rel)))) if (!(k in merged)) merged[k] = v;
  }
  // `DHAN_APP_ID`/`DHAN_APP_SECRET` are the documented names; the API service
  // also accepts `DHAN_API_KEY`/`DHAN_API_SECRET` for the same pair.
  const appId = merged.DHAN_APP_ID || merged.DHAN_API_KEY || '';
  const appSecret = merged.DHAN_APP_SECRET || merged.DHAN_API_SECRET || '';
  const clientId = merged.DHAN_CLIENT_ID || '';
  // Always the LOCAL bridge: DHAN_LIVE_URL may point at a public tunnel, which
  // does not serve /health.
  const port = merged.DHAN_LIVE_PORT || process.env.DHAN_LIVE_PORT || '4600';
  const bridgeUrl = process.env.DHAN_BRIDGE_LOCAL_URL || `http://127.0.0.1:${port}`;
  return { appId, appSecret, clientId, bridgeUrl };
}

function fingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 12);
}

interface TokenFacts {
  fingerprint: string;
  expiresAt: Date | null;
  clientId: string | null;
}

/** Decode a JWT's payload. Never prints the token itself. */
function tokenFacts(token: string): TokenFacts {
  const facts: TokenFacts = { fingerprint: fingerprint(token), expiresAt: null, clientId: null };
  const parts = token.split('.');
  if (parts.length !== 3) return facts;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as { exp?: number; dhanClientId?: string };
    if (typeof claims.exp === 'number') facts.expiresAt = new Date(claims.exp * 1000);
    facts.clientId = claims.dhanClientId ?? null;
  } catch {
    // Opaque or unparseable: fingerprint only.
  }
  return facts;
}

function ist(d: Date): string {
  return `${d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`;
}

function describe(facts: TokenFacts): string {
  if (!facts.expiresAt) return `token ${facts.fingerprint} (no stated expiry)`;
  const mins = Math.floor((facts.expiresAt.getTime() - Date.now()) / 60_000);
  const life = mins > 0 ? `valid for ${Math.floor(mins / 60)}h ${mins % 60}m` : `EXPIRED ${Math.floor(-mins / 60)}h ${-mins % 60}m ago`;
  return `token ${facts.fingerprint}, ${life} (expires ${ist(facts.expiresAt)})`;
}

async function authPost<T>(path: string, appId: string, appSecret: string): Promise<T> {
  const res = await fetch(`${DHAN_AUTH}${path}`, {
    method: 'POST',
    headers: { app_id: appId, app_secret: appSecret, 'Content-Type': 'application/json' },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Dhan responded ${res.status}: ${redact(text).slice(0, 300)}`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Dhan returned non-JSON: ${redact(text).slice(0, 300)}`);
  }
}

/** Remove anything shaped like a JWT from text that is about to be printed. */
function redact(text: string): string {
  return text.replace(/[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<redacted-token>');
}

/**
 * Install `token` as DHAN_ACCESS_TOKEN in the root .env, atomically.
 *
 * Written to a temp file and renamed over the original, so the bridge (which
 * re-reads the file every 30 s) can never read a half-written file. Rewrites
 * the existing line in place rather than appending a second one.
 */
function installToken(token: string): void {
  if (!existsSync(ROOT_ENV)) throw new Error(`No .env at ${ROOT_ENV} — copy .env.example first.`);
  const original = readFileSync(ROOT_ENV, 'utf8');
  const line = `DHAN_ACCESS_TOKEN=${token}`;
  const pattern = /^DHAN_ACCESS_TOKEN=.*$/m;
  const updated = pattern.test(original) ? original.replace(pattern, () => line) : `${original.replace(/\s*$/, '')}\n${line}\n`;
  const tmp = `${ROOT_ENV}.tmp-${process.pid}`;
  writeFileSync(tmp, updated, 'utf8');
  renameSync(tmp, ROOT_ENV);
}

function refuseUnusable(token: string): TokenFacts {
  if (token.split('.').length !== 3) throw new Error('That does not look like a Dhan access token (expected a three-part JWT).');
  const facts = tokenFacts(token);
  if (facts.expiresAt && facts.expiresAt.getTime() <= Date.now()) {
    throw new Error(`Refusing to install an already-expired token — ${describe(facts)}`);
  }
  return facts;
}

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return new Promise((done) =>
    rl.question(question, (answer) => {
      rl.close();
      done(answer.trim());
    }),
  );
}

// ---------------------------------------------------------------- verification

interface BridgeHealth {
  status?: string;
  reason?: string | null;
  marketOpen?: boolean;
  feedStatus?: string;
  feedReason?: string | null;
  lastTickAgeMs?: number | null;
  ticksLastMinute?: number;
  credential?: { healthy?: boolean; source?: string; lastFault?: string | null; fingerprint?: string | null; tokenExpiresAt?: string | null };
}

async function bridgeHealth(bridgeUrl: string): Promise<BridgeHealth | null> {
  try {
    const res = await fetch(`${bridgeUrl}/health`, { headers: { 'x-startova-caller': 'dhan-cli' }, signal: AbortSignal.timeout(4_000) });
    if (!res.ok) return null;
    return (await res.json()) as BridgeHealth;
  } catch {
    return null;
  }
}

/** Ask Dhan itself whether the token is accepted, and what plan it carries. Read-only. */
async function dhanProfile(token: string, clientId: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(`${DHAN_API}/profile`, {
      headers: { 'access-token': token, 'client-id': clientId, Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, detail: `Dhan refused the token (HTTP ${res.status}): ${String(body.errorMessage ?? body.errorCode ?? '')}` };
    return { ok: true, detail: `Dhan accepts the token; token validity ${String(body.tokenValidity ?? '?')}, Data API ${String(body.dataPlan ?? '?')}` };
  } catch (err) {
    return { ok: false, detail: `Dhan /profile check failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * Prove the installed token is in use end to end: Dhan accepts it, the bridge
 * holds THIS token (by fingerprint), and the feed is connected — and, while the
 * market is open, ticking. Never reports success it did not observe.
 */
async function verify(opts: { waitMs: number }): Promise<boolean> {
  const { clientId, bridgeUrl } = loadCredentials();
  const token = readEnv(ROOT_ENV).DHAN_ACCESS_TOKEN ?? '';
  if (!token) {
    console.error(`FAIL  no DHAN_ACCESS_TOKEN in ${ROOT_ENV}`);
    return false;
  }
  const facts = tokenFacts(token);
  console.log(`installed: ${describe(facts)}`);

  let ok = true;
  const profile = await dhanProfile(token, clientId);
  console.log(`${profile.ok ? 'ok  ' : 'FAIL'}  ${profile.detail}`);
  ok &&= profile.ok;

  const deadline = Date.now() + opts.waitMs;
  let health: BridgeHealth | null = null;
  let switched = false;
  let flowing = false;
  process.stdout.write('…     waiting for the live-feed bridge to pick the token up');
  for (;;) {
    health = await bridgeHealth(bridgeUrl);
    switched = health?.credential?.fingerprint === facts.fingerprint && health.credential.healthy === true;
    const connected = health?.feedStatus === 'connected';
    const ticking = !health?.marketOpen || ((health.lastTickAgeMs ?? Infinity) < 60_000 && (health.ticksLastMinute ?? 0) > 0);
    flowing = switched && connected && ticking;
    if (flowing || Date.now() >= deadline) break;
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 5_000));
  }
  process.stdout.write('\n');

  if (!health) {
    console.log(`FAIL  the bridge at ${bridgeUrl} did not answer — is the stack running? (npm run prod:status)`);
    return false;
  }
  if (!switched) {
    const held = health.credential?.fingerprint ?? 'none';
    const viaDb = health.credential?.source === 'db';
    console.log(
      `FAIL  the bridge still holds token ${held}, not ${facts.fingerprint}` +
        (viaDb ? ' — it is using a stored broker credential (BrokerCredential.isFeedDefault), which takes precedence over .env.' : '.'),
    );
    return false;
  }
  console.log(`ok    bridge holds token ${facts.fingerprint} (source ${health.credential?.source ?? '?'})`);
  if (health.feedStatus !== 'connected') {
    console.log(`FAIL  feed is ${health.feedStatus}${health.feedReason ? `: ${health.feedReason}` : ''}`);
    return false;
  }
  if (health.marketOpen) {
    console.log(
      flowing
        ? `ok    feed connected and ticking (${health.ticksLastMinute} ticks in the last minute)`
        : `FAIL  feed connected but not ticking (last tick ${health.lastTickAgeMs ?? 'never'} ms ago)`,
    );
    ok &&= flowing;
  } else {
    console.log('ok    feed connected (market closed, so no ticks are expected yet)');
  }
  return ok;
}

// ---------------------------------------------------------------- commands

async function main() {
  const [command, argument] = process.argv.slice(2);
  const { appId, appSecret, clientId, bridgeUrl } = loadCredentials();

  if (command === 'status') {
    const token = readEnv(ROOT_ENV).DHAN_ACCESS_TOKEN;
    console.log(token ? `.env       ${describe(tokenFacts(token))}` : '.env       no DHAN_ACCESS_TOKEN');
    const health = await bridgeHealth(bridgeUrl);
    if (!health) console.log(`bridge     not answering at ${bridgeUrl}`);
    else {
      const c = health.credential ?? {};
      console.log(
        `bridge     holds ${c.fingerprint ?? 'no token'} (${c.healthy ? 'healthy' : 'NOT healthy'}${c.lastFault ? `: ${c.lastFault}` : ''}), feed ${health.feedStatus}`,
      );
    }
    console.log(`credentials: app_id ${appId ? 'set' : 'MISSING'}, app_secret ${appSecret ? 'set' : 'MISSING'}, client_id ${clientId ? 'set' : 'MISSING'}`);
    return;
  }

  if (command === 'verify') {
    process.exit((await verify({ waitMs: 5_000 })) ? 0 : 1);
  }

  if (command === 'set') {
    const token = (argument ?? '').trim() || (await ask('Paste the Dhan access token (from web.dhan.co → Profile → Access DhanHQ APIs): '));
    if (argument) console.warn('note: a token passed on the command line is kept in your shell history; prefer the prompt.');
    const facts = refuseUnusable(token);
    installToken(token);
    console.log(`installed ${describe(facts)} in ${ROOT_ENV}`);
    process.exit((await verify({ waitMs: 120_000 })) ? 0 : 1);
  }

  if (!appId || !appSecret || !clientId) {
    console.error('DHAN_APP_ID / DHAN_APP_SECRET (or DHAN_API_KEY / DHAN_API_SECRET) and DHAN_CLIENT_ID must be set in the root .env.');
    process.exit(1);
  }

  const startConsent = async (): Promise<string> => {
    const body = await authPost<{ consentAppId?: string; consentAppStatus?: string }>(
      `/app/generate-consent?client_id=${encodeURIComponent(clientId)}`,
      appId,
      appSecret,
    );
    if (!body.consentAppId) throw new Error(`Dhan did not return a consentAppId (status ${body.consentAppStatus ?? 'unknown'}).`);
    return `${DHAN_AUTH}/login/consentApp-login?consentAppId=${body.consentAppId}`;
  };

  const exchange = async (pasted: string): Promise<string> => {
    // Accept the whole redirect URL as well as a bare id: copying the address
    // bar is what a person actually does.
    let tokenId = pasted.trim();
    if (tokenId.includes('tokenId=')) tokenId = decodeURIComponent(tokenId.split('tokenId=')[1].split('&')[0]);
    if (!tokenId) throw new Error('No tokenId found in what was pasted.');
    const body = await authPost<{ accessToken?: string }>(`/app/consumeApp-consent?tokenId=${encodeURIComponent(tokenId)}`, appId, appSecret);
    if (!body.accessToken) throw new Error('Dhan did not return an access token for that tokenId (it may have been used already).');
    return body.accessToken;
  };

  if (command === 'login') {
    const url = await startConsent();
    console.log('\n1. Log in to Dhan in your browser:\n');
    console.log(`   ${url}\n`);
    console.log('2. After the login, Dhan redirects to a page whose address contains ?tokenId=…');
    const pasted = await ask('3. Paste that whole address here and press Enter: ');
    const token = await exchange(pasted);
    const facts = refuseUnusable(token);
    installToken(token);
    console.log(`\ninstalled ${describe(facts)} in ${ROOT_ENV}\n`);
    process.exit((await verify({ waitMs: 120_000 })) ? 0 : 1);
  }

  if (command === 'consent') {
    const url = await startConsent();
    console.log(`Open and log in:\n  ${url}\nThen run:  npm run dhan:token -- "<redirect-url>"`);
    console.log('(or use `npm run dhan:login`, which does both steps and verifies the feed)');
    return;
  }

  if (command === 'exchange') {
    if (!argument) {
      console.error('Usage: npm run dhan:token -- "<tokenId-or-redirect-url>"');
      process.exit(1);
    }
    const token = await exchange(argument);
    const facts = refuseUnusable(token);
    installToken(token);
    console.log(`installed ${describe(facts)} in ${ROOT_ENV}`);
    process.exit((await verify({ waitMs: 120_000 })) ? 0 : 1);
  }

  console.log('Usage:');
  console.log('  npm run dhan:login     daily: log in to Dhan, install the token, verify the feed');
  console.log('  npm run dhan:status    show the installed token and what the bridge holds');
  console.log('  npm run dhan:verify    check Dhan accepts the token and the feed is flowing');
  console.log('  npm run dhan:set       install a token copied from web.dhan.co (prompted)');
}

main().catch((err) => {
  console.error(redact(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
