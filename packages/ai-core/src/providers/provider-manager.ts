import { instrumentLlmProvider } from '../telemetry/instrument';
import { EmbeddingProvider, LlmProvider, ResearchProvider } from './interfaces';
import type { CompletionRequest, CompletionResponse, LlmStreamEvent } from './types';

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(429|500|502|503|504)\b|rate.?limit|timeout|timed out|ECONNRESET|ETIMEDOUT|fetch failed|AbortError/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * ProviderManager — the single place providers are registered and selected.
 *
 * Rules (locked decision Q5):
 * - Consumers (Brain, Research Engine, Sentinel, StartOva AI) NEVER import a
 *   concrete provider. They ask the manager for the active capability.
 * - Primary/fallback order comes from configuration, never code.
 * - Adding a provider = implement the interface + register it; zero changes
 *   anywhere else.
 */

export interface ProviderSelection {
  /** ordered preference, e.g. ['anthropic', 'nvidia-nim', 'openai', 'ollama'] */
  llm: string[];
  /** e.g. ['voyage', 'nvidia-nim', 'openai'] */
  embedding: string[];
  /** e.g. ['tavily', 'brave', 'anthropic-web-search', 'firecrawl'] */
  research: string[];
}

export class ProviderNotAvailableError extends Error {
  constructor(capability: string, tried: string[]) {
    super(
      `No ${capability} provider available. Tried (in configured order): ${tried.join(', ') || '<none registered>'}`,
    );
    this.name = 'ProviderNotAvailableError';
  }
}

export class ProviderManager {
  private llms = new Map<string, LlmProvider>();
  private embedders = new Map<string, EmbeddingProvider>();
  private researchers = new Map<string, ResearchProvider>();

  constructor(
    private selection: ProviderSelection,
    /**
     * Telemetry wrapping on LLM registration. On by default, and this is the
     * single chokepoint that makes the admin portal's AI view trustworthy: a
     * provider that is reachable through the manager is, by construction,
     * instrumented. Wrapping at each call site instead would mean the portal
     * silently under-reports whenever someone adds a provider and forgets.
     *
     * Turn it off in tests that assert provider identity (`getLlm() === stub`),
     * where the wrapper's separate object would be the only thing failing.
     */
    private readonly instrument: boolean = true,
  ) {}

  registerLlm(provider: LlmProvider): void {
    this.llms.set(provider.name, this.instrument ? instrumentLlmProvider(provider) : provider);
  }

  registerEmbedding(provider: EmbeddingProvider): void {
    this.embedders.set(provider.name, provider);
  }

  registerResearch(provider: ResearchProvider): void {
    this.researchers.set(provider.name, provider);
  }

  /** Update preference order at runtime (e.g. config reload, admin override). */
  updateSelection(selection: Partial<ProviderSelection>): void {
    this.selection = { ...this.selection, ...selection };
  }

  getLlm(): LlmProvider {
    return this.pick('LLM', this.selection.llm, this.llms);
  }

  /** All registered LLM providers in configured preference order. */
  getAllLlms(): LlmProvider[] {
    return this.selection.llm
      .map((name) => this.llms.get(name))
      .filter((p): p is LlmProvider => Boolean(p));
  }

  /**
   * Execute an LLM completion with bounded retry (on 429/5xx/timeout/network)
   * and automatic failover across registered providers in configured order.
   */
  async completeWithFallback(
    request: CompletionRequest,
    opts: { maxRetriesPerProvider?: number; baseBackoffMs?: number } = {},
  ): Promise<CompletionResponse> {
    const candidates = this.getAllLlms();
    if (candidates.length === 0) {
      throw new ProviderNotAvailableError('LLM', this.selection.llm);
    }
    const maxRetries = opts.maxRetriesPerProvider ?? 1;
    const baseBackoffMs = opts.baseBackoffMs ?? 400;
    const errors: string[] = [];

    for (const provider of candidates) {
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          return await provider.complete(request);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${provider.name}[#${attempt + 1}]: ${msg}`);
          if (attempt < maxRetries && isRetryableError(err)) {
            const jitter = Math.floor(Math.random() * 150);
            await sleep(baseBackoffMs * Math.pow(2, attempt) + jitter);
            continue;
          }
          break;
        }
      }
    }
    throw new Error(`All configured LLM providers failed. ${errors.join(' | ')}`);
  }

  /**
   * Stream with the same failover as `completeWithFallback`. A provider that
   * cannot stream is asked with `complete` and its answer is yielded as one
   * delta, so callers can always consume tokens.
   *
   * Failover happens only before the first token. Once a provider has started
   * answering, a mid-stream failure is thrown rather than mixed with another
   * company's tokens.
   */
  async *streamWithFallback(
    request: CompletionRequest,
    opts: { maxRetriesPerProvider?: number; baseBackoffMs?: number } = {},
  ): AsyncIterable<LlmStreamEvent> {
    const candidates = this.getAllLlms();
    if (candidates.length === 0) {
      throw new ProviderNotAvailableError('LLM', this.selection.llm);
    }
    const maxRetries = opts.maxRetriesPerProvider ?? 1;
    const baseBackoffMs = opts.baseBackoffMs ?? 400;
    const errors: string[] = [];

    for (const provider of candidates) {
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        let started = false;
        try {
          const source = provider.stream
            ? provider.stream(request)
            : completeAsStream(provider, request);
          for await (const event of source) {
            started = true;
            yield event;
          }
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${provider.name}[#${attempt + 1}]: ${msg}`);
          if (started) throw err;
          if (attempt < maxRetries && isRetryableError(err)) {
            const jitter = Math.floor(Math.random() * 150);
            await sleep(baseBackoffMs * Math.pow(2, attempt) + jitter);
            continue;
          }
          break;
        }
      }
    }
    throw new Error(`All configured LLM providers failed. ${errors.join(' | ')}`);
  }

  getEmbedding(): EmbeddingProvider {
    return this.pick('embedding', this.selection.embedding, this.embedders);
  }

  getResearch(): ResearchProvider {
    return this.pick('research', this.selection.research, this.researchers);
  }

  /** All registered research providers in preference order (multi-source sweeps). */
  getAllResearch(): ResearchProvider[] {
    return this.selection.research
      .map((name) => this.researchers.get(name))
      .filter((p): p is ResearchProvider => Boolean(p));
  }

  private pick<T>(capability: string, order: string[], registry: Map<string, T>): T {
    for (const name of order) {
      const provider = registry.get(name);
      if (provider) return provider;
    }
    throw new ProviderNotAvailableError(capability, order);
  }
}

async function* completeAsStream(provider: LlmProvider, request: CompletionRequest): AsyncIterable<LlmStreamEvent> {
  const response = await provider.complete(request);
  if (response.text) yield { type: 'delta', text: response.text };
  yield { type: 'done', response };
}
