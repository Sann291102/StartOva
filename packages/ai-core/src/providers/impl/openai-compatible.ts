import { EmbeddingProvider, LlmProvider } from '../interfaces';
import { readSseFrames } from '../sse';
import { CompletionRequest, CompletionResponse, EmbeddingRequest, EmbeddingResponse, LlmStreamEvent, ToolCall } from '../types';

/**
 * One adapter, three providers: OpenAI, NVIDIA NIM and Ollama all speak the
 * OpenAI-compatible chat/completions + embeddings API. Which one this instance
 * talks to is purely a matter of `name` + `baseUrl` + `models` config:
 *   openai:     https://api.openai.com/v1
 *   nvidia-nim: https://integrate.api.nvidia.com/v1 (hosted) or a self-hosted
 *               NIM endpoint (e.g. http://nim.internal/v1) — including a
 *               distilled student model produced by the NeMo Data Flywheel
 *   ollama:     http://localhost:11434/v1
 */
export interface OpenAiCompatibleConfig {
  name: string;
  baseUrl: string;
  apiKey?: string;
  models: { fast: string; balanced: string; deep: string };
  /**
   * Vendor-specific fields merged into the request body verbatim — the escape
   * hatch for params outside the OpenAI schema. Config-supplied only, so no
   * provider name ever leaks into consumer code (locked decision Q5).
   * NIM reasoning models use it for `chat_template_kwargs.enable_thinking`.
   * Never overrides a field the request itself set.
   */
  extraBody?: Record<string, unknown>;
  /** applied when the request doesn't specify topP */
  defaultTopP?: number;
  /** abort a hung/queued call instead of blocking a worker forever */
  timeoutMs?: number;
  /**
   * How `request.jsonMode` is expressed on the wire. OpenAI accepts a bare
   * `{type:'json_object'}`; the vLLM build behind NVIDIA NIM rejects it with a
   * 400 unless a schema comes with it, so those endpoints use 'omit' and lean
   * on the prompt instead. Defaults to 'json_object'.
   */
  jsonModeStrategy?: 'json_object' | 'omit';
}

/**
 * Reasoning models return their chain-of-thought either in a sibling field
 * (`reasoning` on NIM/vLLM, `reasoning_content` on others) or inline in a
 * <think> block. Split it off so callers get a clean answer in `text` and the
 * trace stays available for audit only.
 */
const REASONING_TAGS = ['think', 'thinking', 'reasoning'] as const;

/** Linear scan: a regex over model text can stall on a crafted `<think>` run. */
function stripReasoningBlocks(content: string): { text: string; inline: string[] } {
  const inline: string[] = [];
  let text = '';
  let i = 0;
  const lower = content.toLowerCase();
  while (i < content.length) {
    let opened: { tag: string; at: number; openLen: number } | null = null;
    for (const tag of REASONING_TAGS) {
      const open = `<${tag}>`;
      const at = lower.indexOf(open, i);
      if (at !== -1 && (!opened || at < opened.at)) opened = { tag, at, openLen: open.length };
    }
    if (!opened) {
      text += content.slice(i);
      break;
    }
    text += content.slice(i, opened.at);
    const close = `</${opened.tag}>`;
    const closeAt = lower.indexOf(close, opened.at + opened.openLen);
    if (closeAt === -1) {
      // Unterminated tag: max_tokens cut the trace off mid-stream.
      inline.push(content.slice(opened.at + opened.openLen).trim());
      break;
    }
    inline.push(content.slice(opened.at + opened.openLen, closeAt).trim());
    i = closeAt + close.length;
  }
  return { text: text.trim(), inline };
}

function splitReasoning(
  content: string,
  message: { reasoning?: string | null; reasoning_content?: string | null },
): { text: string; reasoning?: string } {
  const sibling = message.reasoning ?? message.reasoning_content ?? undefined;
  const { text: stripped, inline } = stripReasoningBlocks(content);

  const reasoning = [sibling?.trim(), ...inline].filter(Boolean).join('\n\n') || undefined;
  // Reasoning is NEVER promoted into `text`, even when the model burned its
  // whole max_tokens budget thinking and left no answer. An empty string is a
  // failure the caller can detect; leaked chain-of-thought rendered as a
  // Sentinel observation is not (observation-only contract, ARCHITECTURE.md).
  return { text: stripped, reasoning };
}

export class OpenAiCompatibleLlmProvider implements LlmProvider {
  readonly name: string;
  private baseUrl: string;

  constructor(private config: OpenAiCompatibleConfig) {
    this.name = config.name;
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const { model, body } = this.prepare(request, false);
    const res = await this.post(body, model);
    if (!res.ok) {
      throw new Error(`${this.name} completion failed: ${res.status} ${await res.text()}`);
    }
    return readChatCompletion((await res.json()) as ChatCompletionBody, this.name, model);
  }

  async *stream(request: CompletionRequest): AsyncIterable<LlmStreamEvent> {
    const { model, body } = this.prepare(request, true);
    const res = await this.post(body, model);
    if (!res.ok) {
      throw new Error(`${this.name} completion failed: ${res.status} ${await res.text()}`);
    }
    yield* streamChatCompletion(res, this.name, model);
  }

  private prepare(request: CompletionRequest, stream: boolean): { model: string; body: Record<string, unknown> } {
    const model = request.model ?? this.config.models[request.tier ?? 'balanced'];
    const messages = request.messages.map((m) => {
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
      if (m.role === 'assistant' && m.toolCalls?.length) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.arguments },
          })),
        };
      }
      return { role: m.role, content: m.content };
    });

    const topP = request.topP ?? this.config.defaultTopP;
    const jsonStrategy = this.config.jsonModeStrategy ?? 'json_object';
    const responseFormat = request.jsonSchema
      ? { type: 'json_schema', json_schema: { name: request.jsonSchema.name, strict: true, schema: request.jsonSchema.schema } }
      : request.jsonMode && jsonStrategy === 'json_object'
        ? { type: 'json_object' }
        : undefined;
    const body: Record<string, unknown> = {
      // extraBody first so explicit request fields always win
      ...this.config.extraBody,
      model,
      messages,
      ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(topP !== undefined ? { top_p: topP } : {}),
      ...(request.stopSequences ? { stop: request.stopSequences } : {}),
      ...(responseFormat ? { response_format: responseFormat } : {}),
      ...(request.tools?.length
        ? {
            tools: request.tools.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: t.inputSchema },
            })),
          }
        : {}),
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    };
    return { model, body };
  }

  private async post(body: Record<string, unknown>, model: string): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        ...(this.config.timeoutMs ? { signal: AbortSignal.timeout(this.config.timeoutMs) } : {}),
      });
    } catch (err) {
      if ((err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError') {
        throw new Error(
          `${this.name} completion timed out after ${this.config.timeoutMs}ms (model ${model}). ` +
            `Some hosted models queue for minutes on the free tier — raise the timeout or pick a faster model.`,
        );
      }
      throw err;
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/models`, {
        headers: this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {},
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

interface ChatCompletionBody {
  choices: {
    message?: {
      content: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      tool_calls?: { id: string; function: { name: string; arguments: string } }[];
    };
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason: string | null;
  }[];
  usage?: { prompt_tokens: number; completion_tokens: number };
  model?: string;
}

export function readChatCompletion(data: ChatCompletionBody, provider: string, model: string): CompletionResponse {
  const choice = data.choices[0];
  const message = choice?.message ?? { content: '' };
  const toolCalls: ToolCall[] = (message.tool_calls ?? []).map((tc) => ({
    id: tc.id,
    name: tc.function.name,
    arguments: tc.function.arguments,
  }));
  const stopMap: Record<string, CompletionResponse['stopReason']> = {
    stop: 'end',
    length: 'max_tokens',
    tool_calls: 'tool_use',
  };
  const { text, reasoning } = splitReasoning(message.content ?? '', message);
  return {
    text,
    toolCalls,
    stopReason: stopMap[choice?.finish_reason ?? ''] ?? 'other',
    usage: {
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    },
    ...(reasoning ? { reasoning } : {}),
    servedBy: { provider, model: data.model ?? model },
  };
}

async function* streamChatCompletion(res: Response, provider: string, model: string): AsyncIterable<LlmStreamEvent> {
  let text = '';
  let reasoning = '';
  const tools = new Map<number, { id: string; name: string; arguments: string }>();
  let finish = '';
  let usage = { prompt_tokens: 0, completion_tokens: 0 };
  let servedModel = model;

  for await (const frame of readSseFrames(res.body)) {
    if (!frame.data || frame.data === '[DONE]') continue;
    let data: ChatCompletionBody;
    try {
      data = JSON.parse(frame.data) as ChatCompletionBody;
    } catch {
      continue;
    }
    if (data.model) servedModel = data.model;
    if (data.usage) usage = data.usage;
    const choice = data.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) finish = choice.finish_reason;
    const delta = choice.delta ?? {};
    if (delta.reasoning || delta.reasoning_content) reasoning += delta.reasoning ?? delta.reasoning_content ?? '';
    if (delta.content) {
      text += delta.content;
      yield { type: 'delta', text: delta.content };
    }
    for (const call of delta.tool_calls ?? []) {
      const index = call.index ?? 0;
      const current = tools.get(index) ?? { id: call.id ?? `call-${index}`, name: '', arguments: '' };
      if (call.id) current.id = call.id;
      if (call.function?.name) current.name = call.function.name;
      if (call.function?.arguments) current.arguments += call.function.arguments;
      tools.set(index, current);
    }
  }

  const toolCalls: ToolCall[] = [...tools.values()].filter((t) => t.name).map((t) => ({ id: t.id, name: t.name, arguments: t.arguments || '{}' }));
  const split = splitReasoning(text, { reasoning });
  const stopMap: Record<string, CompletionResponse['stopReason']> = { stop: 'end', length: 'max_tokens', tool_calls: 'tool_use' };
  yield {
    type: 'done',
    response: {
      text: split.text,
      toolCalls,
      stopReason: toolCalls.length ? 'tool_use' : (stopMap[finish] ?? 'other'),
      usage: { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens },
      ...(split.reasoning ? { reasoning: split.reasoning } : {}),
      servedBy: { provider, model: servedModel },
    },
  };
}

export interface OpenAiCompatibleEmbeddingConfig {
  name: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
  dimensions: number;
  /**
   * Sent as `dimensions` on every request when set. Matryoshka models
   * (`nvidia/nemotron-3.5-embed-1b` returns 2048 by default) truncate to this
   * size; fixed-size models must leave it unset, as some reject the field.
   */
  requestDimensions?: number;
  /** Ceiling on one embedding call. Defaults to `DEFAULT_EMBEDDING_TIMEOUT_MS`. */
  timeoutMs?: number;
}

/**
 * Default ceiling for an embedding call.
 *
 * Shorter than the completion default: embedding a query is a small, fast
 * operation, and it sits on the `/observe` critical path through knowledge
 * retrieval. A retrieval that cannot answer in this long is better degraded to
 * the ILIKE fallback than waited on.
 */
const DEFAULT_EMBEDDING_TIMEOUT_MS = 15_000;

/** Embeddings via the OpenAI-compatible /embeddings endpoint (OpenAI, NVIDIA NIM). */
export class OpenAiCompatibleEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  readonly model: string;
  private baseUrl: string;

  constructor(private config: OpenAiCompatibleEmbeddingConfig) {
    this.name = config.name;
    this.dimensions = config.dimensions;
    this.model = config.model;
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
  }

  async embed(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const body: Record<string, unknown> = { model: this.config.model, input: request.texts };
    // NVIDIA NIM retrieval models require input_type ('query' | 'passage')
    if (this.name === 'nvidia-nim') {
      body.input_type = request.inputType === 'query' ? 'query' : 'passage';
    }
    if (this.config.requestDimensions) body.dimensions = this.config.requestDimensions;
    // Timeout mirrored from the completion path in this same file (see the
    // `chat/completions` call above). It was set there and not here, and the
    // asymmetry mattered: embeddings sit on `/observe` via
    // `buildWhy → learningReferences → retrieve → memory.search`, so a hung
    // embedding request hangs an observation exactly as a hung completion does —
    // and the ILIKE degrade path that exists to cover an embedding failure only
    // engages on a rejection.
    const timeoutMs = this.config.timeoutMs ?? DEFAULT_EMBEDDING_TIMEOUT_MS;
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if ((err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError') {
        throw new Error(`${this.name} embeddings timed out after ${timeoutMs}ms (model ${this.config.model})`);
      }
      throw err;
    }
    if (!res.ok) {
      throw new Error(`${this.name} embeddings failed: ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as {
      data: { embedding: number[] }[];
      usage?: { total_tokens: number };
      model?: string;
    };
    return {
      embeddings: data.data.map((d) => d.embedding),
      dimensions: data.data[0]?.embedding.length ?? this.dimensions,
      usage: data.usage ? { totalTokens: data.usage.total_tokens } : undefined,
      servedBy: { provider: this.name, model: data.model ?? this.config.model },
    };
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/models`, {
        headers: this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {},
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
