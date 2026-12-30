import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicLlmProvider } from './anthropic';

/** What goes over the wire. The answer is not looked at: no model is imitated here. */
async function bodyFor(model: string): Promise<Record<string, unknown>> {
  const send = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"error":"not asked"}', { status: 401 }));
  vi.stubGlobal('fetch', send);
  const provider = new AnthropicLlmProvider({ apiKey: 'not-a-key', models: { fast: model, balanced: model, deep: model } } as never);
  await expect(provider.complete({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 1200, temperature: 0.3 })).rejects.toThrow('401');
  return JSON.parse(String(send.mock.calls[0]![1].body)) as Record<string, unknown>;
}

describe('a request to Claude', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['claude-sonnet-5', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-4-8', 'claude-opus-5-6'])('%s gets no temperature, and room to think', async (model) => {
    const body = await bodyFor(model);
    expect(body).not.toHaveProperty('temperature');
    expect(body.max_tokens).toBe(4200);
  });

  it.each(['claude-haiku-4-5-20251001', 'claude-sonnet-4-6'])('%s is asked as before', async (model) => {
    expect(await bodyFor(model)).toMatchObject({ temperature: 0.3, max_tokens: 1200 });
  });
});
