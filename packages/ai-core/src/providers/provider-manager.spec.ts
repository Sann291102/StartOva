import { describe, expect, it, vi } from 'vitest';
import { loadProvidersConfigFromEnv } from './factory';
import { ProviderManager, ProviderNotAvailableError } from './provider-manager';
import type { LlmProvider } from './interfaces';
import type { CompletionRequest, CompletionResponse } from './types';

function makeProvider(
  name: string,
  impl: (req: CompletionRequest) => Promise<CompletionResponse>,
): LlmProvider {
  return {
    name,
    models: { fast: `${name}-fast`, balanced: `${name}-bal`, deep: `${name}-deep` },
    complete: vi.fn(impl),
    stream: async function* () {
      yield { type: 'done' as const };
    },
  };
}

const okResp = (text: string, provider: string): CompletionResponse => ({
  text,
  toolCalls: [],
  usage: { inputTokens: 1, outputTokens: 1 },
  stopReason: 'end',
  servedBy: { provider, model: `${provider}-bal`, latencyMs: 1 },
});

describe('ProviderManager.completeWithFallback', () => {
  it('throws ProviderNotAvailableError when no LLM is registered', async () => {
    const pm = new ProviderManager({ llm: ['anthropic'], embedding: [], research: [] }, false);
    await expect(
      pm.completeWithFallback({ messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toBeInstanceOf(ProviderNotAvailableError);
  });

  it('retries a retryable 429 error on the same provider before succeeding', async () => {
    let calls = 0;
    const primary = makeProvider('primary', async () => {
      calls++;
      if (calls === 1) throw new Error('HTTP 429 rate limit exceeded');
      return okResp('recovered', 'primary');
    });
    const pm = new ProviderManager({ llm: ['primary'], embedding: [], research: [] }, false);
    pm.registerLlm(primary);

    const res = await pm.completeWithFallback(
      { messages: [{ role: 'user', content: 'hi' }] },
      { maxRetriesPerProvider: 1, baseBackoffMs: 1 },
    );
    expect(res.text).toBe('recovered');
    expect(calls).toBe(2);
  });

  it('fails over immediately to the next provider on non-retryable 401', async () => {
    const primary = makeProvider('primary', async () => {
      throw new Error('HTTP 401 unauthorized');
    });
    const backup = makeProvider('backup', async () => okResp('from-backup', 'backup'));
    const pm = new ProviderManager({ llm: ['primary', 'backup'], embedding: [], research: [] }, false);
    pm.registerLlm(primary);
    pm.registerLlm(backup);

    const res = await pm.completeWithFallback(
      { messages: [{ role: 'user', content: 'hi' }] },
      { maxRetriesPerProvider: 2, baseBackoffMs: 1 },
    );
    expect(res.text).toBe('from-backup');
    expect(primary.complete).toHaveBeenCalledTimes(1);
    expect(backup.complete).toHaveBeenCalledTimes(1);
  });

  it('throws combined errors when every provider fails', async () => {
    const a = makeProvider('a', async () => {
      throw new Error('timeout');
    });
    const b = makeProvider('b', async () => {
      throw new Error('503 unavailable');
    });
    const pm = new ProviderManager({ llm: ['a', 'b'], embedding: [], research: [] }, false);
    pm.registerLlm(a);
    pm.registerLlm(b);

    await expect(
      pm.completeWithFallback(
        { messages: [{ role: 'user', content: 'hi' }] },
        { maxRetriesPerProvider: 0, baseBackoffMs: 1 },
      ),
    ).rejects.toThrow(/a\[#1\]: timeout.*b\[#1\]: 503 unavailable/);
  });
});

describe('loadProvidersConfigFromEnv', () => {
  it('does not register nvidia-nim when API key is blank even if base URL is set', () => {
    const cfg = loadProvidersConfigFromEnv({
      NVIDIA_NIM_API_KEY: '   ',
      NVIDIA_NIM_BASE_URL: 'https://example.invalid/v1',
    });
    expect(cfg.nvidiaNim).toBeUndefined();
  });

  it('applies per-tier model overrides for anthropic, openai, and ollama', () => {
    const cfg = loadProvidersConfigFromEnv({
      ANTHROPIC_API_KEY: 'k-anth',
      ANTHROPIC_MODEL_FAST: 'custom-haiku',
      OPENAI_API_KEY: 'k-openai',
      OPENAI_MODEL_BALANCED: 'custom-gpt',
      OLLAMA_BASE_URL: 'http://localhost:11434/v1',
      OLLAMA_MODEL_DEEP: 'custom-llama',
    });
    expect(cfg.anthropic?.models?.fast).toBe('custom-haiku');
    expect(cfg.openai?.models?.balanced).toBe('custom-gpt');
    expect(cfg.ollama?.models?.deep).toBe('custom-llama');
  });

  it('registers xai from XAI_API_KEY and leaves the default LLM order unchanged', () => {
    const cfg = loadProvidersConfigFromEnv({
      XAI_API_KEY: 'k-xai',
      XAI_MODEL_FAST: 'grok-fast',
    });
    expect(cfg.xai).toMatchObject({ apiKey: 'k-xai', models: { fast: 'grok-fast', balanced: 'grok-4.7', deep: 'grok-4.7' } });
    expect(cfg.selection.llm[0]).not.toBe('xai');
    expect(cfg.selection.llm).toEqual(['anthropic', 'nvidia-nim', 'openai', 'ollama']);
  });

  it('does not register xai when the key is blank', () => {
    expect(loadProvidersConfigFromEnv({ XAI_API_KEY: '   ' }).xai).toBeUndefined();
  });
});

describe('ProviderManager.streamWithFallback', () => {
  it('streams from the first provider and fails over when stream throws before any token', async () => {
    const primary: LlmProvider = {
      name: 'primary',
      complete: vi.fn(),
      healthCheck: async () => true,
      async *stream() {
        throw new Error('HTTP 401 unauthorized');
      },
    };
    const backup: LlmProvider = {
      name: 'backup',
      complete: vi.fn(),
      healthCheck: async () => true,
      async *stream() {
        yield { type: 'delta' as const, text: 'from-backup' };
        yield { type: 'done' as const, response: okResp('from-backup', 'backup') };
      },
    };
    const pm = new ProviderManager({ llm: ['primary', 'backup'], embedding: [], research: [] }, false);
    pm.registerLlm(primary);
    pm.registerLlm(backup);

    const events = [];
    for await (const event of pm.streamWithFallback({ messages: [{ role: 'user', content: 'hi' }] }, { maxRetriesPerProvider: 0 })) {
      events.push(event);
    }
    expect(events).toEqual([
      { type: 'delta', text: 'from-backup' },
      { type: 'done', response: okResp('from-backup', 'backup') },
    ]);
  });

  it('falls back to complete() when a provider has no stream()', async () => {
    const only = makeProvider('only', async () => okResp('whole-answer', 'only'));
    delete (only as { stream?: unknown }).stream;
    const pm = new ProviderManager({ llm: ['only'], embedding: [], research: [] }, false);
    pm.registerLlm(only);
    const events = [];
    for await (const event of pm.streamWithFallback({ messages: [{ role: 'user', content: 'hi' }] })) events.push(event);
    expect(events[0]).toEqual({ type: 'delta', text: 'whole-answer' });
    expect(only.complete).toHaveBeenCalledTimes(1);
  });
});
