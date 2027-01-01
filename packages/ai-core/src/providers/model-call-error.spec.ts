import { describe, expect, it } from 'vitest';
import { failureOf, modelCallError } from './model-call-error';

/** Made here and not written out, so that no scanner takes it for a real one. */
const SECRET = 'abcdefgh'.repeat(2);
const of = (status: number, body: unknown, provider = 'openai') => modelCallError(provider, status, JSON.stringify(body)).failure;

describe('why a model did not answer', () => {
  it.each([
    ['a wrong key', 401, { error: { type: 'authentication_error' } }, 'key_refused'],
    ['a blocked key', 403, { error: { type: 'permission_error' } }, 'key_refused'],
    ['no credit at Claude, by status', 402, { error: { type: 'billing_error' } }, 'no_credit'],
    ['no credit at OpenAI, sent as a rate limit', 429, { error: { type: 'insufficient_quota', code: 'credit_balance_exhausted' } }, 'no_credit'],
    ['a spend limit at OpenAI', 429, { error: { code: 'project_spend_limit_exceeded' } }, 'no_credit'],
    ['too many questions', 429, { error: { type: 'rate_limit_error' } }, 'busy'],
    ['overloaded', 529, { error: { type: 'overloaded_error' } }, 'busy'],
    ['a model the account may not use', 404, { error: { code: 'model_not_found' } }, 'no_model'],
    ['a request they do not take', 400, { error: { type: 'invalid_request_error' } }, 'rejected'],
    ['a fault of theirs', 500, {}, 'down'],
  ])('%s', (_what, status, body, failure) => expect(of(status as number, body)).toBe(failure));

  it('Claude reports an empty balance as a bad request, told only by its words', () => {
    expect(of(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'anthropic')).toBe('no_credit');
  });
  it('Grok sends a wrong key as a bad request', () => {
    expect(of(400, { error: 'Incorrect API key provided: ab***yz.' }, 'xai')).toBe('key_refused');
  });
  it('keeps the status in its words for the retry rules, and never a key', () => {
    const e = modelCallError('openai', 401, `{"error":{"message":"Incorrect API key provided: sk-proj-${SECRET}."}}`);
    expect(e.message).toContain('openai completion failed: 401');
    expect(e.message).not.toContain(SECRET);
  });
  it.each([`key_sk-proj-${SECRET}`, `Bearer%20sk-ant-api03-${SECRET}`, `line\\nxai-${SECRET}`, `(nvapi-${SECRET})`])('hides a key wherever it stands: %s', (text) => {
    expect(modelCallError('openai', 400, text).message).not.toContain(SECRET);
  });
  it('a time limit and a broken line are told apart from a refusal', () => {
    expect(failureOf(new Error('anthropic completion timed out after 30000ms'))).toBe('slow');
    expect(failureOf(new TypeError('fetch failed'))).toBe('down');
  });
});
