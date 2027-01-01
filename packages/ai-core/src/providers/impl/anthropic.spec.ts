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

  it('gets its own blocks back unchanged between two tool steps, the empty thinking too', async () => {
    const own = [{ type: 'thinking', thinking: '', signature: 'sealed' }, { type: 'tool_use', id: 't1', name: 'get_quote', input: { symbol: 'NIFTY' } }];
    const send = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}', { status: 401 }));
    vi.stubGlobal('fetch', send);
    await expect(new AnthropicLlmProvider({ apiKey: 'not-a-key' }).complete({ messages: [
      { role: 'user', content: 'NIFTY?' },
      { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'get_quote', arguments: '{"symbol":"NIFTY"}' }], carry: { provider: 'anthropic', content: own } },
      { role: 'tool', toolCallId: 't1', content: 'a' },
      { role: 'tool', toolCallId: 't2', content: 'b' },
    ] })).rejects.toThrow('401');
    const { messages } = JSON.parse(String(send.mock.calls[0]![1].body)) as { messages: unknown[] };
    expect(messages[1]).toEqual({ role: 'assistant', content: own });
    // All results of one step stand in one message: split over several, the model stops asking for several at once.
    expect(messages[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a' }, { type: 'tool_result', tool_use_id: 't2', content: 'b' }] });
  });
});
