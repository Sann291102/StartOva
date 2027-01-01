import {
  CompletionRequest,
  CompletionResponse,
  EmbeddingRequest,
  EmbeddingResponse,
  LlmStreamEvent,
  ResearchQuery,
  ResearchResult,
} from './types';

/**
 * The three provider capabilities of the AI Provider Layer.
 * Initial roster (config-driven, all swappable — locked decision Q5):
 *   LLM:        anthropic (primary), nvidia-nim, openai, ollama
 *   Embeddings: voyage (primary), nvidia-nim, openai
 *   Research:   tavily (primary), brave, anthropic-web-search, firecrawl
 */

export interface LlmProvider {
  readonly name: string;
  complete(request: CompletionRequest): Promise<CompletionResponse>;
  /**
   * Token stream of the same request `complete` would answer. Optional so a
   * stub or a provider that cannot stream still satisfies the interface;
   * callers that want tokens fall back to `complete` when this is absent.
   */
  stream?(request: CompletionRequest): AsyncIterable<LlmStreamEvent>;
  /** cheap connectivity/credential check for health endpoints */
  healthCheck(): Promise<boolean>;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  /**
   * The model id behind `name`, when the provider knows it. Vectors from two
   * models are not comparable even at the same dimension, so stores tag rows
   * with provider AND model and only search within one model.
   */
  readonly model?: string;
  embed(request: EmbeddingRequest): Promise<EmbeddingResponse>;
  healthCheck(): Promise<boolean>;
}

export interface ResearchProvider {
  readonly name: string;
  search(query: ResearchQuery): Promise<ResearchResult[]>;
  healthCheck(): Promise<boolean>;
}
