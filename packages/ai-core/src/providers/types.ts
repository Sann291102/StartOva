/**
 * Provider-agnostic request/response shapes.
 * No provider names appear anywhere in these types — providers are selected
 * by configuration through the ProviderManager, never hardcoded (locked decision Q5).
 */

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** present when role === 'tool' */
  toolCallId?: string;
  /** present when the assistant requested tool calls */
  toolCalls?: ToolCall[];
  /** the turn as its provider wrote it; given back unchanged, and only to that provider */
  carry?: ProviderCarry;
}

/**
 * One assistant turn in the provider's own form, sealed thinking included. The
 * thinking models expect it back between two tool steps. Nothing else may read it:
 * it is never shown, stored or given to another provider.
 */
export interface ProviderCarry {
  provider: string;
  content: unknown[];
}

export interface ToolCall {
  id: string;
  name: string;
  /** JSON-encoded arguments */
  arguments: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the tool input */
  inputSchema: Record<string, unknown>;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  /** logical model tier, mapped per-provider by configuration */
  tier?: 'fast' | 'balanced' | 'deep';
  /** explicit provider-specific model id override (config-driven only) */
  model?: string;
  maxTokens?: number;
  temperature?: number;
  /** nucleus sampling; providers that don't support it ignore the field */
  topP?: number;
  tools?: ToolSpec[];
  /** force JSON output when supported */
  jsonMode?: boolean;
  /**
   * A JSON Schema the answer must match. Preferred over `jsonMode` when the
   * provider can enforce a schema; callers that need a stable object shape
   * (Research AI) send this rather than hoping the prompt is obeyed.
   */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  stopSequences?: string[];
}

/** One event from `LlmProvider.stream`. Deltas are answer text only — never reasoning. */
export type LlmStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; response: CompletionResponse };

export interface TokenUsage {
  /** everything that was read, the part from the cheaper memory included */
  inputTokens: number;
  outputTokens: number;
  /** the part of `inputTokens` that came from the provider's memory */
  cachedInputTokens?: number;
}

export interface CompletionResponse {
  text: string;
  toolCalls: ToolCall[];
  stopReason: 'end' | 'max_tokens' | 'tool_use' | 'stop_sequence' | 'refusal' | 'other';
  usage: TokenUsage;
  /** see `ProviderCarry` */
  carry?: ProviderCarry;
  /**
   * Chain-of-thought emitted by reasoning models, separated from `text` so
   * consumers never render it. Kept for the audit trail only — Sentinel
   * surfaces `text`, never this (observation-only contract).
   */
  reasoning?: string;
  /** which provider/model actually served the request (for audit logging) */
  servedBy: { provider: string; model: string };
}

export interface EmbeddingRequest {
  texts: string[];
  /** 'document' at ingest time, 'query' at search time (providers may optimize) */
  inputType?: 'document' | 'query';
}

export interface EmbeddingResponse {
  embeddings: number[][];
  dimensions: number;
  usage?: { totalTokens: number };
  servedBy: { provider: string; model: string };
}

export interface ResearchQuery {
  query: string;
  maxResults?: number;
  /** restrict to recent content, in days */
  recencyDays?: number;
  /** optional domain allow-list */
  includeDomains?: string[];
}

export interface ResearchResult {
  title: string;
  url: string;
  snippet: string;
  /** full extracted content when the provider supports it */
  content?: string;
  publishedAt?: Date;
  score?: number;
  servedBy: { provider: string };
}
