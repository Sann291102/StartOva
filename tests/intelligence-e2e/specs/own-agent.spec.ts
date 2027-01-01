import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { API, accessToken, newPerson, passDisciplineGate, registerAndVerify } from './helpers';

/**
 * A person's own AI program, from "let me in" to "disconnected", against a RUNNING
 * isolated stack. This file plays the program as the protocol describes it; the sign-in,
 * the page and the tools are the real ones. NIFTY daily prices have to be stored, and
 * the analysis service has to run, for the backtest.
 *
 * E2E_PG_CONTAINER and E2E_PG_DB name the throwaway database, where an admin is made.
 */
const sql = (q: string) => execFileSync('docker', ['exec', process.env.E2E_PG_CONTAINER ?? '', 'psql', '-U', 'startova', '-d', process.env.E2E_PG_DB ?? 'startova', '-c', q]);

/** A program waiting for its answer on this computer, as Claude Code does. */
async function program() {
  let got: (u: URL) => void = () => undefined;
  const answer = new Promise<URL>((r) => { got = r; });
  const server = createServer((req, res) => { got(new URL(req.url!, 'http://localhost')); res.end('You can close this page.'); });
  await new Promise<void>((r) => server.listen(0, 'localhost', r));
  const word = randomBytes(32).toString('base64url'), back = `http://localhost:${(server.address() as { port: number }).port}/callback`;
  const card = await (await fetch(`${API}/.well-known/oauth-authorization-server`)).json();
  const ask = new URL(card.authorization_endpoint);
  for (const [k, v] of Object.entries({ client_id: 'startova-agent', redirect_uri: back, response_type: 'code', code_challenge: createHash('sha256').update(word).digest('base64url'), code_challenge_method: 'S256', resource: `${API}/mcp`, scope: 'startova:research', state: 'st 1' })) ask.searchParams.set(k, v);
  const keys = async (code: string) => (await fetch(card.token_endpoint, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'startova-agent', code, code_verifier: word, redirect_uri: back, resource: `${API}/mcp` }) })).json();
  return { ask, answer, keys, card, close: () => server.close() };
}
async function use(key: string, method: string, params: object = {}) {
  const res = await fetch(`${API}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${key}`, 'mcp-protocol-version': '2025-11-25' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const text = await res.text(), line = text.split('\n').find((l) => l.startsWith('data:') && l.includes('jsonrpc'));
  return { status: res.status, body: res.ok ? JSON.parse(line ? line.slice(5) : text) : null };
}

test('an admin lets a program in, it tests a strategy, and Disconnect ends it', async ({ page }) => {
  const person = newPerson('own-agent'), p = await program();
  await registerAndVerify(page, person);
  sql(`UPDATE "User" SET "isAdmin" = true WHERE email = '${person.email}'`);
  await page.goto(p.ask.toString());
  await expect(page.getByTestId('agent-allow')).toContainText(person.email);
  await page.screenshot({ path: 'test-results/own-agent-allow.png' });
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  const back = await p.answer;
  expect(back.searchParams.get('state')).toBe('st 1');
  expect(back.searchParams.get('iss')).toBe(p.card.issuer);
  const keys = await p.keys(back.searchParams.get('code')!);
  expect(keys.token_type).toBe('Bearer');

  // Its key opens the agent door and no other, and a StartOva sign-in does not open the agent door.
  for (const path of ['/auth/me', '/ai/usage', '/agents/connections', '/backtests']) expect((await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${keys.access_token}` } })).status, path).toBe(401);
  await page.goto('/dashboard');
  expect((await use(await accessToken(page), 'tools/list')).status).toBe(401);

  const choices = JSON.parse((await use(keys.access_token, 'tools/call', { name: 'backtest_choices', arguments: { symbol: 'NIFTY' } })).body.result.content[0].text);
  const daily = choices.strategies.find((s: { id: string; name: string; only?: string }) => !s.only && /ema/i.test(s.name)) ?? choices.strategies.find((s: { only?: string }) => !s.only);
  const run = JSON.parse((await use(keys.access_token, 'tools/call', { name: 'run_backtest', arguments: { strategyId: daily.id, symbol: 'NIFTY', timeframe: '1d', from: '2023-01-01', to: '2026-12-30' } })).body.result.content[0].text);
  console.log('RESULT', JSON.stringify(run));
  expect(run.status).toBe('COMPLETED');
  expect(run.barsRead).toBeGreaterThan(500);

  // The window shows it, and ends it.
  sql(`INSERT INTO "EntitlementOverride" (id, "userId", capability, granted, reason, "grantedBy") SELECT gen_random_uuid(), id, c, true, 'test', 'test' FROM "User", unnest(ARRAY['sentinel','intelligence_addon','advanced_market_intelligence']) c WHERE email = '${person.email}'`);
  await page.goto('/intelligence?view=agents');
  await passDisciplineGate(page);
  const button = page.getByTestId('own-agents');
  await expect(button).toHaveAttribute('data-connected', '1');
  await button.click();
  await expect(page.getByTestId('own-agent')).toContainText('Last active');
  await expect(page.getByTestId('own-agents-command')).toContainText('claude mcp add');
  await page.screenshot({ path: 'test-results/own-agent-window.png' });
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByTestId('own-agent')).toHaveCount(0);
  expect((await use(keys.access_token, 'tools/list')).status).toBe(401);
  p.close();
});

test('a customer is told no, and a program that wants its answer elsewhere gets nothing', async ({ page }) => {
  const p = await program();
  await registerAndVerify(page, newPerson('own-agent-no'));
  await page.goto(p.ask.toString());
  await expect(page.getByTestId('agent-problem')).toContainText('not open to this account');
  p.ask.searchParams.set('redirect_uri', 'https://evil.example/callback');
  await page.goto(p.ask.toString());
  await expect(page.getByTestId('agent-problem')).toContainText('not go to your own computer');
  await expect(page).toHaveURL(/connect-agent/);
  p.close();
});

test('signed out, the question survives the sign-in', async ({ page }) => {
  const p = await program();
  await page.goto(p.ask.toString());
  await expect(page).toHaveURL(/\/login/);
  const next = new URLSearchParams(new URL(page.url()).search).get('next')!;
  expect(new URL(next, 'http://x').searchParams.get('redirect_uri')).toBe(p.ask.searchParams.get('redirect_uri'));
  p.close();
});
