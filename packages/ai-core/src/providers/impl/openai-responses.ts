import type { LlmProvider } from '../interfaces';
import { modelCallError, unreachable } from '../model-call-error';
import type { ChatMessage, CompletionRequest, CompletionResponse, ToolCall } from '../types';

/**
 * OpenAI and Grok in the "Responses" form.
 *
 * The older chat form (`openai-compatible.ts`) stays for NVIDIA NIM and Ollama. The
 * newer OpenAI models take tools only here, and xAI calls the older one legacy.
 *   openai: https://api.openai.com/v1
 *   xai:    https://api.grok.com/v1
 */
export interface OpenAiResponsesConfig {
  name: string;
  baseUrl: string;
  apiKey: string;
  /** Used when the request names none. */
  model: string;
  timeoutMs?: number;
}

/** OpenAI counts the thinking in the limit, and the caller asks for the length of the answer. */
const THINKING_ROOM = 3_000;
const DEFAULT_TIMEOUT_MS = 30_000;

interface OutputItem {
  type?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: Array<{ type?: string; text?: string }>;
}
export interface ResponsesAnswer {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  model?: string;
  output?: unknown[];
  usage?: { input_tokens?: number; input_tokens_details?: { cached_tokens?: number }; output_tokens?: number };
}

export class OpenAiResponsesProvider implements LlmProvider {
  readonly name: string;
  private readonly baseUrl: string;

  constructor(private readonly config: OpenAiResponsesConfig) {
    this.name = config.name;
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const model = request.model ?? this.config.model;
    const instructions = request.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const body = {
      model,
      input: request.messages.flatMap((m) => this.item(m)),
      ...(instructions ? { instructions } : {}),
      max_output_tokens: (request.maxTokens ?? 1024) + THINKING_ROOM,
      // The company keeps nothing (Grok would for 30 days), so the sealed thinking has to come along.
      store: false,
      include: ['reasoning.encrypted_content'],
      // No temperature and no stop words: the thinking models refuse or ignore them.
      ...(request.jsonMode ? { text: { format: { type: 'json_object' } } } : {}),
      ...(request.tools?.length ? { tools: request.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema, strict: false })) } : {}),
    };

    const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.config.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (['TimeoutError', 'AbortError'].includes((err as Error)?.name)) throw new Error(`${this.name} completion timed out after ${timeoutMs}ms (model ${model})`);
      throw unreachable(this.name, err);
    }
    if (!res.ok) throw modelCallError(this.name, res.status, await res.text());
    return readResponse((await res.json()) as ResponsesAnswer, this.name, model);
  }

  async healthCheck(): Promise<boolean> {
    try {
      return (await fetch(`${this.baseUrl}/models`, { headers: { authorization: `Bearer ${this.config.apiKey}` }, signal: AbortSignal.timeout(5_000) })).ok;
    } catch {
      return false;
    }
  }

  private item(m: ChatMessage): unknown[] {
    if (m.role === 'system') return [];
    if (m.role === 'tool') return [{ type: 'function_call_output', call_id: m.toolCallId, output: m.content }];
    if (m.role === 'assistant' && m.carry?.provider === this.name) return m.carry.content;
    return [
      ...(m.content ? [{ role: m.role, content: m.content }] : []),
      ...(m.toolCalls ?? []).map((c) => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: c.arguments })),
    ];
  }
}

/** An answer in our words. What the model thought is carried, never put into the text. */
export function readResponse(data: ResponsesAnswer, provider: string, model: string): CompletionResponse {
  const output = Array.isArray(data.output) ? data.output : [];
  const items = output as OutputItem[];
  const parts = items.filter((i) => i.type === 'message').flatMap((i) => i.content ?? []);
  const cutOff = data.status === 'incomplete';
  // Half a call has half its arguments, so a cut-off answer runs none.
  const toolCalls: ToolCall[] = cutOff ? [] : items.filter((i) => i.type === 'function_call' && i.call_id && i.name).map((i) => ({ id: i.call_id!, name: i.name!, arguments: i.arguments ?? '{}' }));
  const text = parts.filter((p) => p.type === 'output_text').map((p) => p.text ?? '').join('');
  return {
    text,
    toolCalls,
    stopReason: cutOff ? (data.incomplete_details?.reason === 'content_filter' ? 'refusal' : 'max_tokens') : toolCalls.length ? 'tool_use' : !text && parts.some((p) => p.type === 'refusal') ? 'refusal' : 'end',
    usage: { inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0, cachedInputTokens: data.usage?.input_tokens_details?.cached_tokens ?? 0 },
    carry: { provider, content: output },
    servedBy: { provider, model: data.model ?? model },
  };
}
