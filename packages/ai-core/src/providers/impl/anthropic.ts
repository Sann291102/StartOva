import { LlmProvider } from '../interfaces';
import { modelCallError, unreachable } from '../model-call-error';
import { readSseFrames } from '../sse';
import { ChatMessage, CompletionRequest, CompletionResponse, LlmStreamEvent, ToolCall } from '../types';

export interface AnthropicConfig {
  apiKey: string;
  baseUrl?: string;
  /** logical tier -> model id, e.g. { fast: 'claude-haiku-4-5-20251001', balanced: 'claude-sonnet-5', deep: 'claude-opus-4-8' } */
  models?: { fast: string; balanced: string; deep: string };
  version?: string;
  /**
   * Ceiling on one completion. Defaults to `DEFAULT_TIMEOUT_MS`.
   *
   * ── WHY A DEFAULT AND NOT AN OPTION ───────────────────────────────────────
   *
   * There was no timeout here at all, and this is the FIRST provider in
   * `AI_LLM_ORDER`, so it is the one actually selected in production.
   *
   * A missing timeout is not "slower in the worst case" — it defeats the
   * fallback that exists to make this provider optional. Every caller in Sentinel
   * wraps its LLM use in `try/catch` and composes a deterministic draft when the
   * model fails (see `SentinelOrchestratorService.polish`). That safety net
   * catches ERRORS. A hung socket is not an error: it never settles, so the
   * catch never runs, and `/observe` waits behind it indefinitely. The one
   * failure mode the fallback was built for was the one it could not handle.
   *
   * Measured 2026-08-17: `/sentinel/observe` p50 2,178 ms, p95 7,703 ms, max
   * **54,984 ms** — a single observation held for 55 seconds. Nothing in the
   * chain enforced a ceiling: neither this provider, nor the api→sentinel hop,
   * nor the browser→api hop. Under concurrency that is how a slow provider
   * becomes an outage, because each hung request holds a worker and a socket at
   * every tier at once.
   *
   * The default is deliberately generous against observed latency but far below
   * any caller's patience, so the deterministic draft is reached while the user
   * is still waiting rather than after they have given up.
   */
  timeoutMs?: number;
}

const DEFAULT_MODELS = {
  fast: 'claude-haiku-4-5-20251001',
  balanced: 'claude-sonnet-5',
  deep: 'claude-opus-4-8',
};

/** See `AnthropicConfig.timeoutMs` for why this is not optional in practice. */
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * The Claude models that still take a temperature. From Sonnet 5 on a request with one is
 * refused with a 400, so it is left out for every model that is not named here.
 */
const TAKES_TEMPERATURE = /^claude-(?:3|haiku-4|sonnet-4)/;
/**
 * Thinking counts as output on the newer models, and the caller asks for the length of the
 * answer. Without this room the thinking uses it up and no answer comes.
 */
const THINKING_ROOM = 3_000;

/** Anthropic Messages API adapter (primary LLM provider per config, never hardcoded). */
export class AnthropicLlmProvider implements LlmProvider {
  readonly name = 'anthropic';
  private baseUrl: string;
  private models: { fast: string; balanced: string; deep: string };

  constructor(private config: AnthropicConfig) {
    this.baseUrl = (config.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '');
    this.models = config.models ?? DEFAULT_MODELS;
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const { model, body, timeoutMs } = this.prepare(request, false);
    const res = await this.post(body, timeoutMs, model);
    if (!res.ok) {
      throw modelCallError(this.name, res.status, await res.text());
    }
    return readAnthropicMessage((await res.json()) as AnthropicMessage, this.name, model, request.jsonSchema?.name);
  }

  async *stream(request: CompletionRequest): AsyncIterable<LlmStreamEvent> {
    const { model, body, timeoutMs } = this.prepare(request, true);
    const res = await this.post(body, timeoutMs, model);
    if (!res.ok) {
      throw modelCallError(this.name, res.status, await res.text());
    }
    yield* streamAnthropic(res, this.name, model, request.jsonSchema?.name);
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/v1/models?limit=1`, {
        headers: { 'x-api-key': this.config.apiKey, 'anthropic-version': this.config.version ?? '2023-06-01' },
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private prepare(request: CompletionRequest, stream: boolean): { model: string; body: Record<string, unknown>; timeoutMs: number } {
    const model = request.model ?? this.models[request.tier ?? 'balanced'];
    const system = request.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');

    const schemaTool = request.jsonSchema
      ? [{ name: request.jsonSchema.name, description: 'Return the structured answer.', input_schema: request.jsonSchema.schema }]
      : [];
    const tools = [
      ...schemaTool,
      ...(request.tools ?? []).map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
      })),
    ];

    const body: Record<string, unknown> = {
      model,
      max_tokens: (request.maxTokens ?? 1024) + (TAKES_TEMPERATURE.test(model) ? 0 : THINKING_ROOM),
      messages: this.toAnthropicMessages(request.messages),
      ...(system ? { system } : {}),
      ...(request.temperature !== undefined && TAKES_TEMPERATURE.test(model) ? { temperature: request.temperature } : {}),
      ...(request.stopSequences ? { stop_sequences: request.stopSequences } : {}),
      ...(tools.length ? { tools } : {}),
      ...(request.jsonSchema && !request.tools?.length ? { tool_choice: { type: 'tool', name: request.jsonSchema.name } } : {}),
      ...(stream ? { stream: true } : {}),
    };
    return { model, body, timeoutMs: this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS };
  }

  private async post(body: Record<string, unknown>, timeoutMs: number, model: string): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.config.apiKey,
          'anthropic-version': this.config.version ?? '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // Converted to a thrown Error on purpose, matching the sibling
      // openai-compatible provider: callers fall back on a REJECTION, so a
      // timeout has to become one for the deterministic draft to be reached.
      if ((err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError') {
        throw new Error(`anthropic completion timed out after ${timeoutMs}ms (model ${model})`);
      }
      throw unreachable(this.name, err);
    }
  }

  /** Convert provider-agnostic messages into Anthropic's block format. */
  private toAnthropicMessages(messages: ChatMessage[]): unknown[] {
    const out: unknown[] = [];
    let results: unknown[] | null = null;
    for (const m of messages) {
      if (m.role === 'system') continue; // hoisted to top-level system param
      if (m.role === 'tool') {
        const result = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
        // All results of one step go in one message, or the model stops asking for several at once.
        if (results) results.push(result);
        else out.push({ role: 'user', content: (results = [result]) });
        continue;
      }
      results = null;
      if (m.role === 'assistant' && m.carry?.provider === this.name) {
        out.push({ role: 'assistant', content: m.carry.content });
      } else if (m.role === 'assistant' && m.toolCalls?.length) {
        const blocks: unknown[] = [];
        if (m.content) blocks.push({ type: 'text', text: m.content });
        for (const tc of m.toolCalls) {
          blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: JSON.parse(tc.arguments || '{}') });
        }
        out.push({ role: 'assistant', content: blocks });
      } else {
        out.push({ role: m.role, content: m.content });
      }
    }
    return out;
  }
}

type AnthropicBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: string; [k: string]: unknown };

interface AnthropicMessage {
  content: AnthropicBlock[];
  stop_reason: string;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
  model: string;
}

const STOP_MAP: Record<string, CompletionResponse['stopReason']> = {
  end_turn: 'end',
  max_tokens: 'max_tokens',
  tool_use: 'tool_use',
  stop_sequence: 'stop_sequence',
  refusal: 'refusal',
};

export function readAnthropicMessage(data: AnthropicMessage, provider: string, model: string, schemaName?: string): CompletionResponse {
  const content = Array.isArray(data.content) ? data.content : [];
  const textBlocks = content.filter((b): b is { type: 'text'; text: string } => b.type === 'text').map((b) => b.text);
  const toolCalls: ToolCall[] = content
    .filter((b): b is { type: 'tool_use'; id: string; name: string; input: unknown } => b.type === 'tool_use')
    .map((b) => ({ id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) }));
  const schemaCall = schemaName ? toolCalls.find((c) => c.name === schemaName) : undefined;
  const text = schemaCall ? schemaCall.arguments : textBlocks.join('');
  const visibleTools = schemaCall ? toolCalls.filter((c) => c.name !== schemaName) : toolCalls;
  const cached = data.usage?.cache_read_input_tokens ?? 0;
  return {
    text,
    toolCalls: visibleTools,
    stopReason: visibleTools.length ? 'tool_use' : (STOP_MAP[data.stop_reason] ?? 'other'),
    usage: {
      inputTokens: (data.usage?.input_tokens ?? 0) + cached + (data.usage?.cache_creation_input_tokens ?? 0),
      outputTokens: data.usage?.output_tokens ?? 0,
      cachedInputTokens: cached,
    },
    carry: { provider, content },
    servedBy: { provider, model: data.model ?? model },
  };
}

async function* streamAnthropic(res: Response, provider: string, model: string, schemaName?: string): AsyncIterable<LlmStreamEvent> {
  const blocks: AnthropicBlock[] = [];
  const jsonParts = new Map<number, string>();
  let stopReason = 'end_turn';
  let usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let servedModel = model;

  for await (const frame of readSseFrames(res.body)) {
    if (!frame.data || frame.data === '[DONE]') continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(frame.data) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = String(event.type ?? frame.event);
    if (type === 'message_start') {
      const message = event.message as { model?: string; usage?: typeof usage } | undefined;
      if (message?.model) servedModel = message.model;
      if (message?.usage) usage = { ...usage, ...message.usage };
    } else if (type === 'content_block_start') {
      const index = Number(event.index ?? blocks.length);
      const block = (event.content_block ?? { type: 'text', text: '' }) as AnthropicBlock;
      blocks[index] = block.type === 'tool_use' ? { ...block, input: {} } : block;
      if (block.type === 'tool_use') jsonParts.set(index, '');
    } else if (type === 'content_block_delta') {
      const index = Number(event.index ?? 0);
      const delta = event.delta as { type?: string; text?: string; partial_json?: string } | undefined;
      if (delta?.type === 'text_delta' && delta.text) {
        const current = blocks[index];
        if (current && current.type === 'text') current.text = `${(current as { text: string }).text ?? ''}${delta.text}`;
        else blocks[index] = { type: 'text', text: delta.text };
        if (!schemaName) yield { type: 'delta', text: delta.text };
      } else if (delta?.type === 'input_json_delta' && delta.partial_json) {
        jsonParts.set(index, `${jsonParts.get(index) ?? ''}${delta.partial_json}`);
      }
    } else if (type === 'content_block_stop') {
      const index = Number(event.index ?? 0);
      const raw = jsonParts.get(index);
      const block = blocks[index];
      if (raw !== undefined && block && block.type === 'tool_use') {
        try {
          (block as { input: unknown }).input = raw ? JSON.parse(raw) : {};
        } catch {
          (block as { input: unknown }).input = {};
        }
      }
    } else if (type === 'message_delta') {
      const delta = event.delta as { stop_reason?: string } | undefined;
      if (delta?.stop_reason) stopReason = delta.stop_reason;
      const u = event.usage as typeof usage | undefined;
      if (u) usage = { ...usage, ...u };
    }
  }

  const response = readAnthropicMessage({ content: blocks.filter(Boolean), stop_reason: stopReason, usage, model: servedModel }, provider, model, schemaName);
  if (schemaName && response.text) yield { type: 'delta', text: response.text };
  yield { type: 'done', response };
}
