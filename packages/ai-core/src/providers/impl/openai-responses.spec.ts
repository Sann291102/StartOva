import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, CompletionRequest } from '../types';
import { ModelCallError } from '../model-call-error';
import { OpenAiResponsesProvider, readResponse } from './openai-responses';

const provider = (name = 'xai', baseUrl = 'https://api.grok.com/v1/') => new OpenAiResponsesProvider({ name, baseUrl, apiKey: 'not-a-key', model: 'grok-4.7' });
const tool = { name: 'get_quote', description: 'The last price', inputSchema: { type: 'object', properties: { symbol: { type: 'string' } } } };

/** What goes over the wire. The server says no, so no model is imitated here. */
async function sent(request: CompletionRequest, p = provider()) {
  const send = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"error":{"message":"no"}}', { status: 401 }));
  vi.stubGlobal('fetch', send);
  await expect(p.complete(request)).rejects.toBeInstanceOf(ModelCallError);
  const [url, init] = send.mock.calls[0]!;
  return { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> };
}

describe('a request in the Responses form (OpenAI and Grok)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps nothing with the company, asks for the sealed thinking, and sends no temperature', async () => {
    const { url, headers, body } = await sent({ messages: [{ role: 'system', content: 'You are Tara.' }, { role: 'user', content: 'hi' }], maxTokens: 1200, temperature: 0.3 });
    expect(url).toBe('https://api.grok.com/v1/responses');
    expect(headers.authorization).toBe('Bearer not-a-key');
    expect(body).toMatchObject({ model: 'grok-4.7', store: false, include: ['reasoning.encrypted_content'], instructions: 'You are Tara.', input: [{ role: 'user', content: 'hi' }] });
    expect(body).not.toHaveProperty('temperature');
    expect(body.max_output_tokens).toBe(4200);
  });

  it('names a tool without the older wrapper, and not as strict', async () => {
    const { body } = await sent({ messages: [{ role: 'user', content: 'hi' }], tools: [tool] });
    expect(body.tools).toEqual([{ type: 'function', name: 'get_quote', description: 'The last price', parameters: tool.inputSchema, strict: false }]);
  });

  it('gives its own output back unchanged, and then the results', async () => {
    const own = [{ type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'sealed' }, { type: 'function_call', id: 'fc_1', call_id: 'c1', name: 'get_quote', arguments: '{"symbol":"NIFTY"}' }];
    const messages: ChatMessage[] = [
      { role: 'user', content: 'NIFTY?' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'get_quote', arguments: '{"symbol":"NIFTY"}' }], carry: { provider: 'xai', content: own } },
      { role: 'tool', toolCallId: 'c1', content: '{"ltp":1}' },
    ];
    expect((await sent({ messages })).body.input).toEqual([{ role: 'user', content: 'NIFTY?' }, ...own, { type: 'function_call_output', call_id: 'c1', output: '{"ltp":1}' }]);
  });

  it('never gives one company what another one wrote: the call is told in plain form', async () => {
    const messages: ChatMessage[] = [
      { role: 'assistant', content: 'Looking.', toolCalls: [{ id: 'c1', name: 'get_quote', arguments: '{}' }], carry: { provider: 'anthropic', content: [{ type: 'thinking', signature: 's' }] } },
      { role: 'tool', toolCallId: 'c1', content: 'x' },
    ];
    expect((await sent({ messages })).body.input).toEqual([{ role: 'assistant', content: 'Looking.' }, { type: 'function_call', call_id: 'c1', name: 'get_quote', arguments: '{}' }, { type: 'function_call_output', call_id: 'c1', output: 'x' }]);
  });
});

describe('a request that never left', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('does not repeat what the error says, because it can hold the key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Headers.append: "Bearer sk-secret" is an invalid header value.'); }));
    const err = (await provider().complete({ messages: [{ role: 'user', content: 'hi' }] }).catch((e: unknown) => e)) as ModelCallError;
    expect(err.failure).toBe('down');
    expect(err.message).toBe('xai completion failed: fetch failed');
  });
});

/** The shapes are those of the companies' own pages, read on 1 January 2027. */
describe('reading an answer', () => {
  const usage = { input_tokens: 900, input_tokens_details: { cached_tokens: 600 }, output_tokens: 80, output_tokens_details: { reasoning_tokens: 30 } };

  it('takes the words, and leaves the thinking out of them', () => {
    const output = [{ type: 'reasoning', id: 'rs', summary: [{ type: 'summary_text', text: 'hidden' }] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'NIFTY is flat.' }] }];
    const r = readResponse({ status: 'completed', model: 'grok-4.7', output, usage }, 'xai', 'grok-4.7');
    expect(r).toMatchObject({ text: 'NIFTY is flat.', toolCalls: [], stopReason: 'end', usage: { inputTokens: 900, cachedInputTokens: 600, outputTokens: 80 }, servedBy: { provider: 'xai', model: 'grok-4.7' }, carry: { provider: 'xai', content: output } });
  });

  it('takes a tool call by its call_id, not by its id', () => {
    const r = readResponse({ status: 'completed', output: [{ type: 'function_call', id: 'fc_9', call_id: 'c9', name: 'get_quote', arguments: '{"symbol":"TCS"}' }], usage }, 'openai', 'gpt-6.2-sol');
    expect(r.toolCalls).toEqual([{ id: 'c9', name: 'get_quote', arguments: '{"symbol":"TCS"}' }]);
    expect(r.stopReason).toBe('tool_use');
  });

  it('never runs a tool call of an answer that was cut off', () => {
    const r = readResponse({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'function_call', call_id: 'c', name: 'get_quote', arguments: '{"sym' }] }, 'openai', 'm');
    expect(r.stopReason).toBe('max_tokens');
    expect(r.toolCalls).toEqual([]);
  });

  it('says so when the model declined', () => {
    const r = readResponse({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'I cannot help with that.' }] }] }, 'openai', 'm');
    expect(r).toMatchObject({ stopReason: 'refusal', text: '' });
  });
});
