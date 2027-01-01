import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AGENT_CLIENT, AGENT_SCOPE, agentConnectOn, answerTo, challengeHeader, isOwnComputer, issuer, provesChallenge, readAsk } from './agent-grants';

const BASE = 'http://localhost:4101', word = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(word).digest('base64url');
const good = { client_id: AGENT_CLIENT.id, redirect_uri: 'http://localhost:53682/callback', response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', resource: `${BASE}/mcp`, scope: AGENT_SCOPE, state: 'abc' };

describe('where an answer may go', () => {
  it.each(['http://localhost:1/callback', 'http://127.0.0.1:53682/callback', 'http://[::1]:9/callback', 'http://localhost/callback'])('%s is this computer', (u) => expect(isOwnComputer(u)).toBe(true));
  it.each(['https://evil.example/callback', 'http://localhost.evil.example/callback', 'http://localhost@evil.example/callback', 'http://evil.example#localhost/callback', 'http://127.0.0.1.nip.io/callback', 'http://localhost:1/callback?x=1', 'http://localhost:1/other', 'javascript:alert(1)//callback', 'http://0.0.0.0/callback', '', 'callback'])('%s is not', (u) => expect(isOwnComputer(u)).toBe(false));
});

describe('what a program may ask', () => {
  it('the plain case', () => expect(readAsk(good, BASE)).toEqual({ ok: true, ask: { redirectUri: good.redirect_uri, challenge, state: 'abc' } }));
  it.each([
    ['an unknown program', { client_id: 'other' }], ['another address', { redirect_uri: 'https://evil.example/callback' }], ['a token at once', { response_type: 'token' }],
    ['no proof key', { code_challenge: undefined }], ['a plain proof key', { code_challenge_method: 'plain' }], ['another server', { resource: 'https://evil.example/mcp' }],
    ['more rights', { scope: `${AGENT_SCOPE} admin` }], ['a list in place of a word', { client_id: [AGENT_CLIENT.id] }], ['two servers', { resource: [`${BASE}/mcp`, 'x'] }], ['an endless state', { state: 'x'.repeat(1_001) }],
  ])('%s is refused', (_what, change) => expect(readAsk({ ...good, ...change }, BASE).ok).toBe(false));
  it('the answer carries the state back and says who sends it', () => {
    const url = new URL(answerTo({ redirectUri: good.redirect_uri, challenge, state: 'a b&code=x' }, BASE, { code: 'c1' }));
    expect(Object.fromEntries(url.searchParams)).toEqual({ code: 'c1', state: 'a b&code=x', iss: BASE });
  });
});

describe('the proof', () => {
  it('only the word behind the challenge', () => {
    expect(provesChallenge(word, challenge)).toBe(true);
    for (const wrong of [challenge, `${word}x`, '', undefined, [word], word.slice(0, 42)]) expect(provesChallenge(wrong, challenge)).toBe(false);
  });
});

describe('the switch', () => {
  it('is off in production until somebody sets it', () => {
    expect(agentConnectOn({ NODE_ENV: 'production' })).toBe(false);
    expect(agentConnectOn({ NODE_ENV: 'production', AGENT_CONNECT: 'on' })).toBe(true);
    expect(agentConnectOn({ NODE_ENV: 'development' })).toBe(true);
    expect(agentConnectOn({ NODE_ENV: 'development', AGENT_CONNECT: 'off' })).toBe(false);
  });
  it('the address comes from the settings', () => {
    expect(issuer({ API_PUBLIC_URL: 'https://api.example.com/' })).toBe('https://api.example.com');
    expect(issuer({ PORT: '4101' })).toBe('http://localhost:4101');
    expect(challengeHeader(BASE)).toBe(`Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp", scope="${AGENT_SCOPE}"`);
  });
});
