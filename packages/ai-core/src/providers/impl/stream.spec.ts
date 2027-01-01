import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectStream } from '../sse';
import { AnthropicLlmProvider } from './anthropic';
import { OpenAiCompatibleLlmProvider } from './openai-compatible';
import { OpenAiResponsesProvider } from './openai-responses';

function sseBody(frames: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
}

describe('provider streaming (mocked, no paid calls)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('Anthropic yields text deltas and a finished response', async () => {
    const send = vi.fn(async () => new Response(sseBody([
      'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-5","usage":{"input_tokens":9}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"NIFTY "}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"is flat."}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', send);

    const provider = new AnthropicLlmProvider({ apiKey: 'not-a-key' });
    const events = [];
    for await (const event of provider.stream({ messages: [{ role: 'user', content: 'NIFTY?' }] })) events.push(event);

    expect(JSON.parse(String((send.mock.calls[0] as unknown as [string, RequestInit])[1].body)).stream).toBe(true);
    expect(events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('')).toBe('NIFTY is flat.');
    const done = events.find((e) => e.type === 'done');
    expect(done).toMatchObject({ type: 'done', response: { text: 'NIFTY is flat.', servedBy: { provider: 'anthropic', model: 'claude-sonnet-5' } } });
  });

  it('OpenAI-compatible yields chat deltas and ignores [DONE]', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sseBody([
      'data: {"model":"gpt-4o","choices":[{"delta":{"content":"Range"},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{"content":" bound."},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ]), { status: 200 })));

    const provider = new OpenAiCompatibleLlmProvider({
      name: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'not-a-key',
      models: { fast: 'gpt-4o-mini', balanced: 'gpt-4o', deep: 'o3' },
    });
    const response = await collectStream(provider.stream({ messages: [{ role: 'user', content: 'hi' }] }));
    expect(response).toMatchObject({ text: 'Range bound.', stopReason: 'end', servedBy: { provider: 'openai', model: 'gpt-4o' } });
  });

  it('xAI Responses streaming reads output_text deltas', async () => {
    const send = vi.fn(async (url: string) => {
      expect(url).toBe('https://api.x.ai/v1/responses');
      return new Response(sseBody([
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Cited "}\n\n',
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"answer."}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","model":"grok-4.7","output":[{"type":"message","content":[{"type":"output_text","text":"Cited answer."}]}],"usage":{"input_tokens":5,"output_tokens":2}}}\n\n',
      ]), { status: 200 });
    });
    vi.stubGlobal('fetch', send);

    const provider = new OpenAiResponsesProvider({ name: 'xai', baseUrl: 'https://api.x.ai/v1', apiKey: 'not-a-key', model: 'grok-4.7' });
    const deltas: string[] = [];
    let text = '';
    for await (const event of provider.stream({ messages: [{ role: 'user', content: 'what is FVG?' }], model: 'grok-4.7' })) {
      if (event.type === 'delta') deltas.push(event.text);
      else text = event.response.text;
    }
    expect(deltas.join('')).toBe('Cited answer.');
    expect(text).toBe('Cited answer.');
    expect(JSON.parse(String((send.mock.calls[0] as unknown as [string, RequestInit])[1].body)).stream).toBe(true);
  });
});
